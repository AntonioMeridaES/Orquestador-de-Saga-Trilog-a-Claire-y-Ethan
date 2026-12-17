import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialSagaState } from '../src/data/defaultBible';
import { buildChapterContext } from '../src/services/chapterPipeline';
import { dailyChapterCapacity, globalBatchRequest, globalContinuityInput, normalizeGlobalReport,
  planGlobalContinuity, runGlobalContinuity, validateGlobalBatch, MAX_GLOBAL_PROMPT_CHARS } from '../src/services/globalContinuity';
import type { GlobalContinuityCheckpoint, GlobalContinuityReport } from '../src/types/saga';

function fixture(produced = 6, total = 9) {
  const state = createInitialSagaState();
  state.bible = 'Canon: Claire y Ethan en Boston. No adelantar la revelación del capítulo 9.';
  state.books[1].chapters = Array.from({ length: total }, (_, i) => ({
    number: i + 1, title: `Capítulo ${i + 1}`, pov: i % 2 ? 'Ethan' : 'Claire', targetWords: 2500,
    timePlane: 'Octubre de 2024', synopsis: `Plan ${i + 1}`, microStory: 'Vida cotidiana',
    foreshadowingSeed: `Semilla reservada ${i + 1}`, humanValidated: i < produced,
    versions: i < produced ? { ES: { text: `Texto completo ${i + 1}.\n—Hola —dijo Claire.`, wordCount: 9, updatedAt: '2026-12-04T10:00:00Z' } } : {},
  }));
  return state;
}
const report = (): GlobalContinuityReport => ({ score: 10, passed: true, diagnosis: 'Conexiones coherentes.',
  issues: [], ledger: 'Hechos: Claire sigue en Boston. El secreto del capítulo 9 sigue sin revelarse.', auditedAt: '2026-12-04T10:00:00Z' });

test('initial 1–6 review reads all six complete manuscripts, future outline and canon in one call', async () => {
  const state = fixture();
  const input = globalContinuityInput(state);
  const plan = await planGlobalContinuity(input, 6);
  assert.equal(plan.batches.length, 1);
  const request = globalBatchRequest(input, plan.batches[0]);
  validateGlobalBatch(request);
  assert.equal(request.chapters.length, 6);
  assert.equal(request.chapters[5].text, state.books[1].chapters[5].versions.ES!.text);
  assert.equal(request.canon.outline.length, 9);
  assert.equal(request.canon.outline[8].foreshadowingSeed, 'Semilla reservada 9');
});

test('unchanged global reports are cached with zero new calls; export timestamps do not invalidate them', async () => {
  const state = fixture();
  await runGlobalContinuity(globalContinuityInput(state), await planGlobalContinuity(globalContinuityInput(state), 6), {
    review: async () => ({ report: report() }), save: cps => { state.books[1].globalContinuityCheckpoints = cps; },
  });
  state.books[1].chapters[0].versions.ES!.updatedAt = '2026-12-05T10:00:00Z';
  const plan = await planGlobalContinuity(globalContinuityInput(state), 6);
  assert.ok(plan.cached);
  const result = await runGlobalContinuity(globalContinuityInput(state), plan, {
    review: async () => { assert.fail('No repetir una revisión de contenido idéntico'); },
    save: () => { assert.fail('No modificar un informe ya vigente'); },
  });
  assert.equal(result.calls, 0);
});

test('new chapters reuse memory and read only their full text, preserving unresolved issues', async () => {
  const state = fixture();
  const pending = { ...report(), score: 8, passed: false,
    issues: [{ chapters: [5], category: 'cronología', message: 'Comprobar el día.', correction: 'Contrastar la fecha.' }] };
  await runGlobalContinuity(globalContinuityInput(state), await planGlobalContinuity(globalContinuityInput(state), 6), {
    review: async () => ({ report: pending }), save: cps => { state.books[1].globalContinuityCheckpoints = cps; },
  });
  state.books[1].chapters[6].versions.ES = { text: 'Nuevo capítulo 7.', wordCount: 3, updatedAt: 'now' };
  const input = globalContinuityInput(state);
  const plan = await planGlobalContinuity(input, 7);
  assert.equal(plan.previous?.through, 6);
  const request = globalBatchRequest(input, plan.batches[0], plan.previous);
  assert.deepEqual(request.chapters.map(c => c.number), [7]);
  assert.equal(request.previousLedger, pending.ledger);
  assert.deepEqual(request.previousIssues, pending.issues);
  assert.ok(request.boundaryText.includes('Texto completo 6'));
});

test('editing chapter 5 resumes from the checkpoint before it; changing canon invalidates every checkpoint', async () => {
  const state = fixture();
  for (const through of [3, 6]) {
    const input = globalContinuityInput(state);
    await runGlobalContinuity(input, await planGlobalContinuity(input, through), {
      review: async () => ({ report: report() }), save: cps => { state.books[1].globalContinuityCheckpoints = cps; },
    });
  }
  state.books[1].chapters[4].versions.ES!.text += ' Una corrección.';
  const changed = await planGlobalContinuity(globalContinuityInput(state), 6);
  assert.equal(changed.previous?.through, 3);
  assert.deepEqual(changed.batches.flat().map(c => c.number), [4, 5, 6]);
  state.books[1].chapters[8].synopsis += ' Un giro diferente.';
  assert.equal((await planGlobalContinuity(globalContinuityInput(state), 6)).previous, undefined);
});

test('missing chapters prevent any global request and malformed verdicts cannot get certified', async () => {
  const state = fixture();
  state.books[1].chapters[2].versions = {};
  await assert.rejects(planGlobalContinuity(globalContinuityInput(state), 6), /Falta el texto del capítulo 3/);
  assert.throws(() => normalizeGlobalReport({ score: 10, issues: [], diagnosis: 'Todo bien' }), /incompleto/);
  assert.equal(normalizeGlobalReport({ ...report(), issues: [{ chapters: [2], category: 'nombres', message: 'Nombre contradictorio.', correction: 'Corregir apellido.' }] }).passed, false);
});

test('quota interruption keeps the first global batch and resumes only the next one', async () => {
  const state = fixture(9);
  const texts = state.books[1].chapters.map(c => c.versions.ES?.text);
  const input = globalContinuityInput(state);
  let calls = 0;
  await assert.rejects(runGlobalContinuity(input, await planGlobalContinuity(input, 9), {
    review: async () => { if (++calls === 2) throw new Error('Cuota'); return { report: report() }; },
    save: cps => { state.books[1].globalContinuityCheckpoints = cps; },
  }), /Cuota/);
  assert.equal(state.books[1].globalContinuityCheckpoints?.at(-1)?.through, 6);
  const resumed = await planGlobalContinuity(globalContinuityInput(state), 9);
  assert.deepEqual(resumed.batches.flat().map(c => c.number), [7, 8, 9]);
  assert.deepEqual(state.books[1].chapters.map(c => c.versions.ES?.text), texts);
});

test('incomplete previous memory and excessive context are blocked before spending a request', async () => {
  const state = fixture();
  const input = globalContinuityInput(state);
  const plan = await planGlobalContinuity(input, 6);
  const request = globalBatchRequest(input, plan.batches[0]);
  assert.throws(() => validateGlobalBatch({ ...request, from: 2, through: 7 }), /incompletos/);
  assert.throws(() => validateGlobalBatch({ ...request,
    canon: { ...request.canon, bible: 'x'.repeat(MAX_GLOBAL_PROMPT_CHARS) } }), /contexto/);
});

test('approved memory can feed chapter context within its bound and cannot leak future chapter facts', () => {
  const state = fixture();
  const context = buildChapterContext(state.books[1], 6, { through: 3, ledger: 'L'.repeat(10000) });
  assert.ok(context.length <= 16000);
  assert.ok(context.includes('MEMORIA FACTUAL GLOBAL'));
  const future = buildChapterContext(state.books[1], 3, { through: 6, ledger: 'NO FILTRAR ESTE FUTURO' });
  assert.ok(!future.includes('NO FILTRAR ESTE FUTURO'));
});

test('daily capacity keeps both chapter reviewers and changes global frequency without changing writer cap', () => {
  assert.deepEqual([1, 2, 3].map(every => dailyChapterCapacity(20, 500, every as 1 | 2 | 3)), [
    { chapters: 20, writerRequests: 20, chapterReviewRequests: 40, globalReviewRequests: 20 },
    { chapters: 20, writerRequests: 20, chapterReviewRequests: 40, globalReviewRequests: 10 },
    { chapters: 20, writerRequests: 20, chapterReviewRequests: 40, globalReviewRequests: 7 },
  ]);
  assert.equal(dailyChapterCapacity(20, 500, 2, 2).chapters, 10);
  assert.equal(dailyChapterCapacity(16, 500, 2).chapters, 16);
});
