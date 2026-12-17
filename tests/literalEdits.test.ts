import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLiteralReplacements, parseLiteralFeedback, verifyLiteralChange } from '../src/services/literalEdits';
import { runChapterPipeline } from '../src/services/chapterPipeline';
import type { AuditReport, ChapterProductionRun } from '../src/types/saga';

const edits = [{ from: 'hacía ya doce años', to: 'hacía ya diecinueve años' }];
const original = '# Capítulo 1\r\n\r\nNo se veían desde hacía doce años.\r\nLa sudadera era de la biblioteca, hacía ya doce años.\r\n—Vamos —dijo Claire.\r\n';
const corrected = original.replace(edits[0].from, edits[0].to);
const good = (): AuditReport => ({ score: 10, passed: true, diagnosis: 'Correcto.', corrections: [], auditedAt: '2026-12-04T10:00:00Z' });
const localRun = (): ChapterProductionRun => ({
  id: 'literal-test', contextKey: 'same-request', startedAt: '2026-12-04T10:00:00Z',
  status: 'running', round: 1, mode: 'literal', text: corrected, literalEdits: edits,
  previousVersion: { text: original, wordCount: 30, updatedAt: '2026-12-01T10:00:00Z' },
  calls: [{ step: 'local-edit', round: 1 }],
});

test('explicit feedback with preservation clauses changes one fragment, preserving all other bytes', () => {
  const parsed = parseLiteralFeedback('Mantén el capítulo 1 exactamente igual, palabra por palabra, salvo este cambio puntual:\nSustituye «hacía ya doce años» por «hacía ya diecinueve años».\nNo modifiques ninguna otra palabra, diálogo, escena, puntuación ni formato.');
  assert.deepEqual(parsed, edits);
  const result = applyLiteralReplacements(original, parsed!);
  assert.equal(result.text, corrected);
  assert.equal(result.applied, 1);
  assert.ok(result.text.includes('No se veían desde hacía doce años.'));
  assert.ok(result.text.endsWith('—Vamos —dijo Claire.\r\n'));
});

test('supports explicit straight/curly quotes and multiple commands without cascading replacements', () => {
  const parsed = parseLiteralFeedback('1. Cambia "A" por "B".\n2. Reemplaza “B” por “C”. Mantén el resto exactamente igual.');
  assert.equal(applyLiteralReplacements('A y B.', parsed!).text, 'B y C.');
  assert.deepEqual(parseLiteralFeedback('Por favor, cambia únicamente «A» por «B» y mantén todo lo demás igual.'), [{ from: 'A', to: 'B' }]);
});

test('mixed or incomplete instructions are rejected instead of partially applied or sent to the writer', () => {
  assert.throws(() => parseLiteralFeedback('Cambia «A» por «B» y reescribe todos los diálogos.'), /mezcla/);
  assert.throws(() => parseLiteralFeedback('Cambia «A» por'), /texto exacto/);
  assert.equal(parseLiteralFeedback('Mejora el ritmo de la conversación manteniendo la trama.'), null);
});

test('missing source, repeated source, contradictory commands and overlap reject the entire patch', () => {
  assert.throws(() => applyLiteralReplacements(original, [{ from: 'inexistente', to: 'otra frase' }]), /No se encuentra/);
  assert.throws(() => applyLiteralReplacements('doce y doce', [{ from: 'doce', to: 'diecinueve' }]), /varias veces/);
  assert.throws(() => applyLiteralReplacements('A B', [{ from: 'A', to: 'C' }, { from: 'A', to: 'D' }]), /contradictorias/);
  assert.throws(() => applyLiteralReplacements('abcdef', [{ from: 'abc', to: 'A' }, { from: 'bcd', to: 'B' }]), /solapan/);
  assert.throws(() => applyLiteralReplacements('Ya dice diecinueve.', [{ from: 'doce', to: 'diecinueve' }]), /No se encuentra/);
});

test('integrity check rejects an extra punctuation change as well as a narrative rewrite', () => {
  assert.equal(verifyLiteralChange(original, corrected, edits).verified, true);
  assert.throws(() => verifyLiteralChange(original, corrected.replace('—Vamos', '—Venga'), edits), /integridad/);
  assert.throws(() => verifyLiteralChange(original, corrected + '\n', edits), /integridad/);
});

test('local edits are checkpointed before both full reviews, with zero writer calls and only one pause', async () => {
  let saved: ChapterProductionRun | undefined;
  let apiCalls = 0;
  let pauses = 0;
  const run = await runChapterPipeline(localRun(), {
    maxRounds: 2,
    save: r => { saved = r; },
    beforeCall: async () => { if (apiCalls++) pauses++; },
    write: async () => { assert.fail('Una sustitución literal no debe invocar al escritor'); },
    review: async (_reviewer, text) => {
      assert.equal(text, corrected);
      assert.equal(saved?.text, corrected);
      assert.equal(saved?.literalCheck?.verified, true);
      return { report: good() };
    },
  });
  assert.equal(apiCalls, 2);
  assert.equal(pauses, 1);
  assert.equal(run.status, 'certified');
  assert.deepEqual(run.calls.map(c => c.step), ['local-edit', '2A', '2B']);
});

test('literal changes cannot become automatic full rewrites when a reviewer reports an issue', async () => {
  const run = await runChapterPipeline(localRun(), {
    maxRounds: 2, save: () => {},
    write: async () => { assert.fail('No reescribir automáticamente un cambio literal'); },
    review: async () => ({ report: { ...good(), score: 8, passed: false, corrections: ['Comprobar la fecha.'] } }),
  });
  assert.equal(run.status, 'pending');
  assert.equal(run.round, 1);
  assert.equal(run.text, corrected);
});

test('reviewer quota interruption resumes only the missing review without repeating the local change', async () => {
  let checkpoint = localRun();
  await assert.rejects(runChapterPipeline(checkpoint, {
    save: r => { checkpoint = r; }, write: async () => { assert.fail(); },
    review: async r => { if (r === '2B') throw new Error('Cuota'); return { report: good() }; },
  }), /Cuota/);
  const reviewed: string[] = [];
  const result = await runChapterPipeline(checkpoint, {
    save: () => {}, write: async () => { assert.fail(); },
    review: async r => { reviewed.push(r); return { report: good() }; },
  });
  assert.deepEqual(reviewed, ['2B']);
  assert.equal(result.text, corrected);
  assert.equal(result.status, 'certified');
});

test('tampered checkpoints never reach save or an API reviewer', async () => {
  await assert.rejects(runChapterPipeline({ ...localRun(), text: corrected + 'Texto ajeno.' }, {
    save: () => { assert.fail('No sobrescribir el capítulo con un estado no verificado'); },
    write: async () => { assert.fail(); }, review: async () => { assert.fail(); },
  }), /integridad/);
});
