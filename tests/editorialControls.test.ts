import assert from 'node:assert/strict';
import test from 'node:test';
import { localEditorialIssues, validateEditorialChecks, enforceEditorialChecks, hasCurrentEditorialChecks, evidenceIndex, isUnusableReview } from '../src/services/editorialControls';
import { composeCumulativeEditorNotes } from '../src/utils/storage';
import { buildChapterContext } from '../src/services/chapterPipeline';
import { readFileSync } from 'node:fs';
import type { SagaState, EditorFeedbackRecord } from '../src/types/saga';
import { isAlreadyAppliedLiteralFeedback } from '../src/services/literalEdits';

const rules = 'NOMBRES: nombre de pila. Mark Miller fue presentado en octubre de 2007.';
const source = 'La presentación fue en octubre de 2007. Ethan tenía veintidós años. Usa nombre de pila.';
const manuscript = 'Octubre de 2007. Ethan tenía veintidós años. —Ethan, te presento a Mark Miller.';
const checks = () => ['chronology', 'knowledge', 'outline'].map(category => ({ category, status: 'verified',
  manuscriptEvidence: 'Octubre de 2007.', sourceEvidence: 'La presentación fue en octubre de 2007.',
  explanation: 'El recuerdo corresponde al encuentro establecido para este capítulo.' }));
const report = { score: 10, passed: true, diagnosis: 'Evaluación completa.', corrections: [], auditedAt: '2026-12-05' };

test('known chapter-8 failures block locally; corrected passage and formal first introduction pass', () => {
  const issues = localEditorialIssues(1, 8, 'Ethan Reed salió.\n\nOctubre de 2005. Ethan tenía veinte años. —Ethan, te presento a Mark Miller.', rules);
  assert.equal(issues.length, 2);
  assert.equal(localEditorialIssues(1, 8, manuscript, rules).length, 0);
  assert.equal(localEditorialIssues(1, 8, 'En el correo oficial figuraba Ethan Reed.', rules).length, 0);
  assert.equal(localEditorialIssues(1, 8, 'Octubre de 2005. Estudiaban juntos.\n\n***\n\n' + manuscript, rules).length, 0);
  assert.equal(localEditorialIssues(1, 6, 'Ethan Reed salió.', rules).length, 0);
});

test('generic 10, missing categories and invented quotations cannot document a review', () => {
  assert.throws(() => validateEditorialChecks(undefined, '2A', manuscript, source), /Falta/);
  assert.throws(() => validateEditorialChecks(checks().slice(1), '2A', manuscript, source), /chronology/);
  const invented = checks(); invented[0].manuscriptEvidence = 'Una frase que nunca existió.';
  assert.throws(() => validateEditorialChecks(invented, '2A', manuscript, source), /pasaje real/);
  const fakeSource = checks(); fakeSource[0].sourceEvidence = 'Una referencia que nunca se proporcionó.';
  assert.throws(() => validateEditorialChecks(fakeSource, '2A', manuscript, source), /referencia suministrada/);
  const ignored = checks(); ignored[0].status = 'not_applicable';
  assert.throws(() => validateEditorialChecks(ignored, '2A', manuscript, source), /omitir/);
});

test('numbered original fragments resolve deterministically without transcription or invented citations', () => {
  const indexed = checks().map(c => ({ ...c, manuscriptEvidence: 'M1', sourceEvidence: '[S1]' }));
  const resolved = validateEditorialChecks(indexed, '2A', manuscript, source);
  assert.equal(resolved[0].manuscriptEvidence, manuscript);
  assert.equal(resolved[0].sourceEvidence, source);
  assert.equal(evidenceIndex(manuscript, 'M').rendered, `[M1] ${manuscript}`);
  indexed[0].manuscriptEvidence = 'M9999';
  assert.throws(() => validateEditorialChecks(indexed, '2A', manuscript, source), /pasaje real/);
});

test('multiple evidence IDs are accepted only when every referenced fragment exists', () => {
  const raw = checks().map(c => ({ ...c, manuscriptEvidence: 'M1, M2', sourceEvidence: 'S1; S2' }));
  const accepted = validateEditorialChecks(raw, '2A', manuscript + '\nOtro fragmento real.', source + '\nOtra referencia real.');
  assert.match(accepted[0].manuscriptEvidence, /Otro fragmento real/);
  raw[0].manuscriptEvidence = 'M1, M99999';
  assert.throws(() => validateEditorialChecks(raw, '2A', manuscript, source), /pasaje real/);
});

test('bounded evidence ranges resolve every actual fragment; reversed or nonexistent ranges fail', () => {
  const m = Array.from({ length: 10 }, (_, i) => `Fragmento real número ${i + 1}.`).join('\n');
  for (const id of ['M2-M10', '[M2–M10]', 'M2-4, M6']) {
    const raw = checks().map(c => ({ ...c, manuscriptEvidence: id, sourceEvidence: 'S1' }));
    const result = validateEditorialChecks(raw, '2A', m, source);
    assert.match(result[0].manuscriptEvidence, /Fragmento real número 2/);
  }
  for (const id of ['M10-M2', 'M1-M99999999', 'M1-S2', 'M0-M2']) {
    const raw = checks().map(c => ({ ...c, manuscriptEvidence: id }));
    assert.throws(() => validateEditorialChecks(raw, '2A', m, source), /pasaje real/);
  }
});

test('completed literal feedback is historical; unapplied and mixed editorial instructions remain active', () => {
  const feedback = 'Sustituye «Ethan Reed salió» por «Ethan salió».\nSustituye «Octubre de 2005» por «Octubre de 2007».\nMantén el resto exactamente igual.';
  assert.equal(isAlreadyAppliedLiteralFeedback(feedback, 'Ethan salió. Octubre de 2007.'), true);
  assert.equal(isAlreadyAppliedLiteralFeedback(feedback, 'Ethan salió. Octubre de 2005.'), false);
  assert.equal(isAlreadyAppliedLiteralFeedback(feedback + '\nRevisa también la relación con Hannah.', 'Ethan salió. Octubre de 2007.'), false);
  assert.equal(isAlreadyAppliedLiteralFeedback('Revisar la cronología en todos los capítulos.', manuscript), false);
});

test('formatting variations pass, but different years or paraphrases remain invalid', () => {
  const raw = checks().map(c => ({ ...c, manuscriptEvidence: 'Octubre de 2007. Ethan tenía veintidós años.',
    sourceEvidence: 'La presentación fue en octubre de 2007.' }));
  assert.equal(validateEditorialChecks(raw, '2A', 'Octubre de **2007**.\nEthan tenía veintidós años.', source).length, 3);
  raw[0].manuscriptEvidence = 'Octubre de 2005. Ethan tenía veinte años.';
  assert.throws(() => validateEditorialChecks(raw, '2A', manuscript, source), /pasaje real/);
  assert.equal(isUnusableReview({ ...report, score: 1, passed: false, diagnosis: 'Revisión no válida: falta una cita.' }), true);
  assert.equal(isUnusableReview({ ...report, score: 1, passed: false, diagnosis: 'Defectos graves de continuidad.' }), false);
});

test('verified checks retain grade; actual issues block; uncertainty never triggers speculative rewriting', () => {
  const valid = validateEditorialChecks(checks(), '2A', manuscript, source);
  const passed = enforceEditorialChecks(report, valid, []);
  assert.equal(passed.passed, true); assert.equal(hasCurrentEditorialChecks(passed), true);
  assert.equal(hasCurrentEditorialChecks(report), false);
  assert.equal(enforceEditorialChecks(report, valid, ['Contradicción concreta']).passed, false);
  const uncertain = valid.map(c => ({ ...c, status: 'uncertain' as const }));
  const pending = enforceEditorialChecks(report, uncertain, []);
  assert.equal(pending.passed, false); assert.deepEqual(pending.corrections, []);
  assert.match(pending.diagnosis, /no se reescribirá automáticamente/);
});

test('superseded naming exceptions are excluded without removing unrelated global rules', () => {
  const record = (id: string, text: string): EditorFeedbackRecord => ({ id, text, scope: 'global', bookNumber: 1, savedAt: '2026-12-05', activeInSaga: true });
  const notes = composeCumulativeEditorNotes('REGLA PERMANENTE — LIBRO 1, CAPÍTULOS 07–44\nNombre de pila.', [
    record('old', 'GESTIÓN DE NOMBRES DE PERSONAJES\nRepetir para enfatizar.'), record('style', 'Mantener los diálogos naturales.'),
  ]);
  assert.doesNotMatch(notes, /Repetir para enfatizar/); assert.match(notes, /diálogos naturales/);
});

test('chapter dossier keeps the specific event and related distant plans within the context budget', () => {
  const s = JSON.parse(readFileSync('data/orquestador_saga_claire_y_ethan_cloud.json', 'utf8')) as SagaState;
  const context = buildChapterContext(s.books[1], 8);
  assert.ok(context.length <= 16000);
  assert.ok(context.includes(s.books[1].chapters.find(c => c.number === 8)!.synopsis));
  assert.match(context, /diecisiete años/);
  assert.match(context, /PLAN ESPECÍFICO PRIORITARIO/);
});
