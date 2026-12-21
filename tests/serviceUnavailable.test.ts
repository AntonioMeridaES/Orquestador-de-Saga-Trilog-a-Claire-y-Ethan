import assert from 'node:assert/strict';
import test from 'node:test';
import { formatProviderFailure } from '../server/apiErrors';
import { isProviderUnavailable } from '../src/services/apiRetryPolicy';
import { ApiRequestError, editorialApi, setRateLimitListener } from '../src/services/editorialApi';
import { runChapterPipeline } from '../src/services/chapterPipeline';
import type { ChapterProductionRun } from '../src/types/saga';

const request = { bible: 'Canon', chronicles: [], bookNumber: 1 as const, bookTitle: 'Libro', chapterNumber: 7,
  chapterTitle: 'Prueba', pov: 'Claire' as const, reviewer: '2A' as const, chapterText: 'Texto guardado',
  continuityContext: '', editorNotes: '', chapterFeedback: '' };
function fastClock() {
  const originalNow = Date.now, originalTimeout = globalThis.setTimeout;
  let time = 0;
  Date.now = () => time;
  globalThis.setTimeout = ((callback: () => void, ms: number) => {
    queueMicrotask(() => { time += ms; callback(); }); return 0;
  }) as unknown as typeof setTimeout;
  return { elapsed: () => time, restore: () => { Date.now = originalNow; globalThis.setTimeout = originalTimeout; } };
}
const overload = () => new Response(JSON.stringify({ error: 'Saturado', retryable503: true,
  rawApiError: '503 UNAVAILABLE', model: 'gemini-3.1-flash-lite', retryAfterSeconds: 30 }), { status: 503 });

test('writer keeps the identical operation for three paced retries and stops after four attempts', async () => {
  const params = { bible: 'Canon', chronicles: [], sharedUniverseSeeds: [], bookNumber: 1 as const,
    bookTitle: 'Libro', priorChaptersSummary: '', chapter: { number: 10, title: 'Prueba',
      pov: 'Ethan' as const, targetWords: 2500, timePlane: 'Presente' } };
  for (const succeeds of [true, false]) {
    const oldFetch = globalThis.fetch, clock = fastClock();
    const bodies: string[] = [], waits: number[] = [];
    setRateLimitListener(event => { if (event && event.remainingSeconds === event.totalWaitSeconds) waits.push(event.totalWaitSeconds); });
    globalThis.fetch = async (_url, init) => {
      bodies.push(String(init?.body));
      return succeeds && bodies.length === 4 ? new Response(JSON.stringify({ text: 'Guardado' })) :
        new Response(JSON.stringify({ retryable503: true, model: 'gemini-4-hydrogen', rawApiError: '503 UNAVAILABLE' }), { status: 503 });
    };
    try {
      if (succeeds) assert.equal((await editorialApi.writeChapterEs(params)).text, 'Guardado');
      else await assert.rejects(editorialApi.writeChapterEs(params), /3 reintentos con el mismo modelo/);
      assert.equal(bodies.length, 4); assert.equal(new Set(bodies).size, 1);
      assert.deepEqual(waits, [30, 60, 120]); assert.equal(clock.elapsed(), 210000);
    } finally { globalThis.fetch = oldFetch; setRateLimitListener(null); clock.restore(); }
  }
});

test('provider overload preserves status/model, is retryable, and is distinct from credentials and daily quota', () => {
  const formatted = formatProviderFailure('status=503 | {"status":"UNAVAILABLE"}', 'gemini-4-hydrogen');
  assert.equal(formatted.status, 503);
  assert.equal(formatted.model, 'gemini-4-hydrogen');
  assert.equal(formatted.retryable503, true);
  assert.equal(formatted.retryAfterSeconds, 30);
  assert.equal(formatProviderFailure('403 PERMISSION_DENIED').status, 403);
  assert.equal(formatProviderFailure('429 RESOURCE_EXHAUSTED RequestsPerDay').quotaScope, 'RPD (Límite diario)');
  assert.equal(isProviderUnavailable(503, { error: 'Falta GEMINI_API_KEY.' }), false);
  assert.equal(isProviderUnavailable(500, { rawApiError: '503 UNAVAILABLE' }), true); // old server compatibility
  assert.equal(isProviderUnavailable(503, { retryable503: false, error: 'UNAVAILABLE' }), false);
});

test('503 retries exactly once after 30 seconds; successful retry uses the identical operation', async () => {
  const oldFetch = globalThis.fetch, clock = fastClock();
  const bodies: string[] = [], events: number[] = [];
  setRateLimitListener(event => { if (event) events.push(event.statusCode || 429); });
  globalThis.fetch = async (_url, init) => {
    bodies.push(String(init?.body));
    return bodies.length === 1 ? overload() : new Response(JSON.stringify({ report: { score: 10 } }), { status: 200 });
  };
  try {
    const result = await editorialApi.reviewManuscript(request);
    assert.equal(result.report.score, 10);
    assert.equal(bodies.length, 2); assert.equal(bodies[0], bodies[1]);
    assert.equal(clock.elapsed(), 30000); assert.ok(events.every(code => code === 503));
  } finally { globalThis.fetch = oldFetch; setRateLimitListener(null); clock.restore(); }
});

test('persistent 503 stops after four calls (3 retries: 30s, 60s, 120s) without changing models', async () => {
  const oldFetch = globalThis.fetch, clock = fastClock(); let calls = 0;
  globalThis.fetch = async () => { calls++; return overload(); };
  try {
    await assert.rejects(editorialApi.reviewManuscript(request), error => {
      assert.ok(error instanceof ApiRequestError); assert.equal(error.isUnavailable503, true);
      assert.match(error.message, /Reanudar/); return true;
    });
    assert.equal(calls, 4); assert.equal(clock.elapsed(), 210000);
  } finally { globalThis.fetch = oldFetch; clock.restore(); }
});

test('cancel during 503 countdown makes no second provider call; missing key is never retried', async () => {
  const oldFetch = globalThis.fetch, clock = fastClock(); const abort = new AbortController(); let calls = 0;
  setRateLimitListener(event => { if (event) abort.abort(); });
  globalThis.fetch = async () => { calls++; return overload(); };
  try {
    await assert.rejects(editorialApi.reviewManuscript(request, abort.signal), /cancelada|abort/i);
    assert.equal(calls, 1);
    setRateLimitListener(null); calls = 0;
    globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ error: 'Falta GEMINI_API_KEY.' }), { status: 503 }); };
    await assert.rejects(editorialApi.reviewManuscript(request), /GEMINI_API_KEY/);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = oldFetch; setRateLimitListener(null); clock.restore(); }
});

test('503 after reviewer A keeps the draft and A; resume calls only B', async () => {
  const report = { score: 10, passed: true, diagnosis: 'Correcto', corrections: [], auditedAt: new Date().toISOString() };
  let saved: ChapterProductionRun = { id: '503-resume', contextKey: 'same', startedAt: new Date().toISOString(),
    status: 'running', mode: 'generation', round: 1, text: '', calls: [] };
  await assert.rejects(runChapterPipeline(saved, { save: value => { saved = value; },
    write: async () => ({ text: 'Manuscrito completo guardado' }),
    review: async reviewer => { if (reviewer === '2B') throw new Error('503 UNAVAILABLE'); return { report }; },
  }), /503/);
  assert.equal(saved.text, 'Manuscrito completo guardado'); assert.equal(saved.reviewerA?.score, 10);
  const result = await runChapterPipeline(saved, { save: () => {},
    write: async () => { assert.fail('El escritor no debe repetirse'); },
    review: async reviewer => { assert.equal(reviewer, '2B'); return { report }; },
  });
  assert.equal(result.status, 'certified'); assert.equal(result.calls.length, 3);
});
