import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { buildQuotaSnapshot, checkQuotaPlan, nextQuotaReset, quotaDay, remainingChapterPlan,
  type QuotaObservation } from '../src/services/freeQuota';
import { createFreeQuotaManager } from '../server/freeQuotaManager';
import { waitSecondsAbortable } from '../src/services/editorialApi';
import { getNextChapterAction } from '../src/utils/storage';
import type { BookState } from '../src/types/saga';

const now = Date.parse('2026-12-04T20:00:00Z');
const observation = (id: string, model = 'gemini-4-hydrogen', time = now - 120000): QuotaObservation => ({
  id, model, startedAt: new Date(time).toISOString(), estimatedInputTokens: 10000,
});

test('daily accounting resets at Pacific midnight, not Madrid midnight', () => {
  assert.equal(quotaDay(Date.parse('2026-12-04T07:51:43Z')), '2026-12-03');
  assert.equal(quotaDay(Date.parse('2026-12-04T08:04:18Z')), '2026-12-04');
  assert.equal(new Date(nextQuotaReset(now)).toISOString(), '2026-12-05T08:00:00.000Z');
  assert.equal(new Date(nextQuotaReset(Date.parse('2026-07-04T20:00:00Z'))).toISOString(), '2026-07-05T07:00:00.000Z');
});

test('validating chapters 1–6 opens existing drafts instead of spending writer or reviewer calls again', () => {
  const book = { chapters: Array.from({ length: 7 }, (_, i) => ({ number: i + 1,
    versions: i < 6 ? { ES: { text: `Texto ${i + 1}` } } : {} })) } as BookState;
  for (let chapter = 1; chapter < 6; chapter++) assert.equal(getNextChapterAction(book, chapter, true), 'open');
  assert.equal(getNextChapterAction(book, 6, false), 'open');
  assert.equal(getNextChapterAction(book, 6, true), 'generate');
  assert.equal(getNextChapterAction(book, 7, true), 'complete');
});

test('generation is blocked before spending writer quota when two reviews cannot fit', () => {
  const records = Array.from({ length: 499 }, (_, i) => observation(String(i), 'gemini-3.1-flash-lite'));
  const snapshot = buildQuotaSnapshot(records, now);
  assert.equal(checkQuotaPlan(snapshot, { 'gemini-4-hydrogen': 1, 'gemini-3.1-flash-lite': 2 }).allowed, false);
  assert.equal(checkQuotaPlan(snapshot, {}).allowed, true); // Local checks never need API quota.
});

test('call plans skip completed writers/reviewers, keep two reviews for literal edits and bound optional rounds', () => {
  const base = { round: 1, calls: [] };
  assert.deepEqual(remainingChapterPlan(base, 1), { 'gemini-4-hydrogen': 1, 'gemini-3.1-flash-lite': 2 });
  assert.deepEqual(remainingChapterPlan(base, 2), { 'gemini-4-hydrogen': 2, 'gemini-3.1-flash-lite': 4 });
  const literal = { mode: 'literal', round: 1, calls: [{ step: 'local-edit', round: 1 }],
    reviewerA: { score: 10, corrections: [] } };
  assert.deepEqual(remainingChapterPlan(literal, 2), { 'gemini-4-hydrogen': 0, 'gemini-3.1-flash-lite': 1 });
  assert.deepEqual(remainingChapterPlan({ ...literal, reviewerA: { score: 1, corrections: [] } }, 1),
    { 'gemini-4-hydrogen': 0, 'gemini-3.1-flash-lite': 2 });
});

function tempRoot(t: TestContext) {
  const prefix = path.join(os.tmpdir(), 'claire-quota-');
  const root = fs.mkdtempSync(prefix);
  t.after(() => {
    assert.ok(path.resolve(root).startsWith(path.resolve(prefix)));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return root;
}

test('meter persists success and failure, deduplicates legacy measurement and survives restart', async t => {
  const root = tempRoot(t);
  let time = now;
  const runtime = { now: () => time, sleep: async (ms: number) => { time += ms; } };
  const meter = createFreeQuotaManager(root, runtime);
  const response = await meter.generate({ model: 'gemini-4-hydrogen', contents: 'test' }, async () => ({
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5, totalTokenCount: 125 },
  }));
  assert.equal(meter.wasTracked(response), true);
  fs.appendFileSync(path.join(root, 'data/gemini-usage.jsonl'), JSON.stringify({
    timestamp: new Date(time).toISOString(), model: 'gemini-4-hydrogen', totalTokens: 125, coveredByQuotaMeter: true,
  }) + '\n');
  await assert.rejects(meter.generate({ model: 'gemini-4-hydrogen', contents: 'test' }, async () => {
    throw new Error('503 high demand');
  }), /503/);
  const restarted = createFreeQuotaManager(root, runtime);
  const writer = restarted.snapshot().models[0];
  assert.equal(writer.requestsToday, 2);
  assert.equal(writer.failedToday, 1);
  assert.equal(writer.totalTokensToday, 125);
  assert.equal(writer.remainingToday, 18);
});

test('backend daily limit prevents the actual provider call and resets automatically the next day', async t => {
  const root = tempRoot(t);
  fs.mkdirSync(path.join(root, 'data'));
  fs.writeFileSync(path.join(root, 'data/gemini-usage.jsonl'), Array.from({ length: 20 }, () => JSON.stringify({
    timestamp: new Date(now - 120000).toISOString(), model: 'gemini-4-hydrogen', promptTokens: 10, totalTokens: 10,
  })).join('\n') + '\n');
  let time = now;
  const meter = createFreeQuotaManager(root, { now: () => time, sleep: async ms => { time += ms; } });
  await assert.rejects(meter.generate({ model: 'gemini-4-hydrogen', contents: 'test' }, async () => {
    assert.fail('No llamar al proveedor sin cuota diaria');
  }), /429 RPD/);
  time = nextQuotaReset(time);
  let called = false;
  await meter.generate({ model: 'gemini-4-hydrogen', contents: 'test' }, async () => {
    called = true; return { usageMetadata: {} };
  });
  assert.equal(called, true);
});

test('models have independent pacing and TPM overflow waits for the input window to expire', async t => {
  const root = tempRoot(t);
  let time = now;
  const waits: number[] = [];
  const meter = createFreeQuotaManager(root, { now: () => time, sleep: async ms => { waits.push(ms); time += ms; } });
  await meter.generate({ model: 'gemini-4-hydrogen', contents: 'a'.repeat(399800) }, async () => ({
    usageMetadata: { promptTokenCount: 200000, totalTokenCount: 200000 },
  }));
  await meter.generate({ model: 'gemini-3.1-flash-lite', contents: 'test' }, async () => ({ usageMetadata: {} }));
  assert.equal(time, now); // Lite is not forced to wait for the writer model.
  await meter.generate({ model: 'gemini-4-hydrogen', contents: 'a'.repeat(199800) }, async () => ({ usageMetadata: {} }));
  assert.deepEqual(waits, [61000]);
});

test('a provider daily 429 blocks that model for the rest of the Pacific day', async t => {
  const root = tempRoot(t);
  const meter = createFreeQuotaManager(root, { now: () => now });
  await assert.rejects(meter.generate({ model: 'gemini-3.1-flash-lite', contents: 'test' }, async () => {
    throw new Error('429 RESOURCE_EXHAUSTED RequestsPerDay');
  }), /429/);
  assert.equal(meter.snapshot().models[1].remainingToday, 0);
});

test('background timer delay uses elapsed time instead of adding sixty-five slow ticks', async () => {
  const originalNow = Date.now;
  const originalTimeout = globalThis.setTimeout;
  let time = 0, timers = 0;
  Date.now = () => time;
  globalThis.setTimeout = ((callback: () => void) => {
    timers++;
    queueMicrotask(() => { time += 130000; callback(); });
    return 0;
  }) as unknown as typeof setTimeout;
  try {
    await waitSecondsAbortable(65);
    assert.equal(timers, 1);
  } finally { Date.now = originalNow; globalThis.setTimeout = originalTimeout; }
});
