import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildChapterContext, isCertified, runChapterPipeline } from '../src/services/chapterPipeline';
import { normalizeManuscriptReview } from '../src/services/manuscriptReview';
import { editorialApi } from '../src/services/editorialApi';
import { calculateUsageCostEur } from '../src/utils/costEstimator';
import type { AuditReport, ChapterProductionRun, SagaState, TokenUsageStats } from '../src/types/saga';

const usage: TokenUsageStats = {
  model: 'gemini-3.1-flash-lite', thinkingLevel: 'low', promptTokens: 1000,
  outputTokens: 100, thoughtsTokens: 50, cachedTokens: 200, totalTokens: 1150,
};
const verdict = (passed = true): AuditReport => ({ score: passed ? 10 : 8, passed,
  diagnosis: passed ? 'Sin incidencias pendientes.' : 'Hay una contradicción.',
  corrections: passed ? [] : ['Corregir la hora de salida.'], auditedAt: '2026-12-04T12:00:00Z' });
const initial = (): ChapterProductionRun => ({ id: 'test', contextKey: 'same-context',
  startedAt: '2026-12-04T12:00:00Z', status: 'running', round: 1, text: '', calls: [] });

test('one clean round: writer + two independent reviewers; every usage and draft checkpoint survives', async () => {
  const steps: string[] = [];
  let saved: ChapterProductionRun | undefined;
  const run = await runChapterPipeline(initial(), {
    save: r => { saved = r; },
    write: async () => { steps.push('write'); return { text: 'Manuscrito completo', usage }; },
    review: async reviewer => {
      assert.equal(saved?.text, 'Manuscrito completo');
      if (reviewer === '2B') assert.equal(saved?.reviewerA?.score, 10);
      steps.push(reviewer); return { report: verdict(), usage, continuitySummary: 'Termina en casa.' };
    },
  });
  assert.deepEqual(steps, ['write', '2A', '2B']);
  assert.equal(run.status, 'certified');
  assert.equal(run.calls.reduce((sum, c) => sum + c.usage!.totalTokens, 0), 3450);
});

test('both reviewers feed one correction; second failed round stays pending after six calls', async () => {
  const corrections: string[] = [];
  const run = await runChapterPipeline(initial(), {
    save: () => {},
    write: async (_text, notes) => { corrections.push(notes); return { text: 'Borrador', usage }; },
    review: async reviewer => ({ report: { ...verdict(false), corrections: [reviewer === '2A' ? 'La hora no coincide.' : 'Diálogo repetido.'] }, usage }),
  });
  assert.equal(run.calls.length, 6);
  assert.equal(run.status, 'pending');
  assert.equal(corrections.length, 2);
  assert.match(corrections[1], /La hora no coincide/);
  assert.match(corrections[1], /Diálogo repetido/);
});

test('measurement mode stops at three calls; enabling a second round reuses the first verdicts', async () => {
  const first = await runChapterPipeline(initial(), {
    maxRounds: 1, save: () => {}, write: async () => ({ text: 'Primera versión', usage }),
    review: async () => ({ report: verdict(false), usage }),
  });
  assert.equal(first.status, 'pending');
  assert.equal(first.calls.length, 3);
  const steps: string[] = [];
  const second = await runChapterPipeline(first, {
    maxRounds: 2, save: () => {},
    write: async (text, corrections, round) => {
      assert.equal(text, 'Primera versión'); assert.match(corrections, /hora de salida/); assert.equal(round, 2);
      steps.push('write'); return { text: 'Versión corregida', usage };
    },
    review: async r => { steps.push(r); return { report: verdict(), usage }; },
  });
  assert.equal(second.status, 'certified');
  assert.deepEqual(steps, ['write', '2A', '2B']);
  assert.equal(second.calls.length, 6);
});

test('truncated output is saved and measured, without spending reviewer calls', async () => {
  const run = await runChapterPipeline(initial(), {
    save: () => {}, write: async () => ({ text: 'Fragmento incompleto', incomplete: true, usage }),
    review: async () => { assert.fail('No auditar un fragmento truncado'); },
  });
  assert.equal(run.status, 'pending');
  assert.equal(run.text, 'Fragmento incompleto');
  assert.equal(run.calls.length, 1);
  assert.match(run.error!, /truncó/);
});

test('quota after reviewer A resumes only reviewer B without another writer or A call', async () => {
  let saved = initial();
  await assert.rejects(runChapterPipeline(saved, {
    save: r => { saved = r; }, write: async () => ({ text: 'Texto guardado', usage }),
    review: async r => { if (r === '2B') throw new Error('Cuota diaria'); return { report: verdict(), usage }; },
  }), /Cuota diaria/);
  assert.equal(saved.status, 'interrupted');
  const steps: string[] = [];
  const run = await runChapterPipeline(saved, {
    save: () => {}, write: async () => { assert.fail('No debe reescribir'); },
    review: async r => { steps.push(r); return { report: verdict(), usage }; },
  });
  assert.deepEqual(steps, ['2B']);
  assert.equal(run.calls.length, 3);
  assert.equal(run.status, 'certified');
});

test('cancellation after writing preserves the draft and prevents review calls', async () => {
  const controller = new AbortController();
  let saved = initial();
  await assert.rejects(runChapterPipeline(saved, {
    signal: controller.signal,
    save: r => { saved = r; if (r.text) controller.abort(); },
    write: async () => ({ text: 'No perder este borrador', usage }),
    review: async () => { assert.fail('No debe gastar otra llamada'); },
  }));
  assert.equal(saved.text, 'No perder este borrador');
  assert.equal(saved.calls.length, 1);
  assert.equal(saved.status, 'interrupted');
});

test('a malformed review cannot trigger a rewrite or a certificate', async () => {
  assert.throws(() => normalizeManuscriptReview({ score: 10 }), /incompleto/);
  assert.equal(isCertified(normalizeManuscriptReview({ score: 10, diagnosis: 'Hay fallo', corrections: ['Corregir apellido'] })), false);
  const run = await runChapterPipeline(initial(), {
    save: () => {}, write: async () => ({ text: 'Texto', usage }),
    review: async r => ({ report: r === '2A' ? { ...verdict(false), score: 1, corrections: [] } : verdict(false), usage }),
  });
  assert.equal(run.status, 'pending');
  assert.equal(run.calls.length, 3);
});

test('review-only mode does not rewrite, even when both reviewers request corrections', async () => {
  const run = await runChapterPipeline({ ...initial(), text: 'Texto previo', calls: [{ step: 'write', round: 1 }] }, {
    maxRounds: 1, save: () => {}, write: async () => { assert.fail('Solo auditar'); },
    review: async () => ({ report: verdict(false), usage }),
  });
  assert.equal(run.text, 'Texto previo');
  assert.equal(run.calls.filter(c => c.usage).length, 2);
});

test('bounded context distinguishes plans from actual facts and reserves future revelations', () => {
  const state = JSON.parse(readFileSync('data/orquestador_saga_claire_y_ethan_cloud.json', 'utf8')) as SagaState;
  // Keep the mixed verified/planned fixture explicit: completing real reviews must not break this test.
  delete state.books[1].chapters[0].versions.ES!.continuitySummary;
  state.books[1].chapters[1].versions.ES!.continuitySummary = 'Dato factual confirmado para esta prueba.';
  state.books[1].chapters[1].humanValidated = true;
  const context = buildChapterContext(state.books[1], 6);
  assert.ok(context.length <= 16000, `Context length ${context.length}`);
  assert.match(context, /PLAN NO VERIFICADO/);
  assert.match(context, /HECHOS DEL MANUSCRITO: Dato factual confirmado/);
  assert.match(context, /CIERRE REAL/);
  assert.match(context, /MUESTRA DE VOZ APROBADA/);
  assert.match(context, /ESCENAS FUTURAS RESERVADAS/);
  assert.ok(!context.includes(state.books[1].chapters[4].versions.ES!.text));
});

test('daily 429 stops after one HTTP call; no five-minute retry loop', async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => { requests++; return new Response(JSON.stringify({ error: '429 RequestsPerDay quota', quotaScope: 'RPD (Límite diario)' }), { status: 429 }); };
  try {
    await assert.rejects(editorialApi.reviewManuscript({ bible: '', chronicles: [], bookNumber: 1,
      bookTitle: '', chapterNumber: 6, chapterTitle: '', pov: 'Ethan', reviewer: '2A',
      chapterText: 'Texto', continuityContext: '', editorNotes: '', chapterFeedback: '' }), /Cuota diaria agotada/);
    assert.equal(requests, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('paid equivalent includes thinking and discounts only cached input', () => {
  const expected = (800 * 0.23 + 200 * 0.023 + 150 * 1.38) / 1e6;
  assert.ok(Math.abs(calculateUsageCostEur(usage) - expected) < 1e-12);
});
