import type { BookState, GlobalContinuityCheckpoint, GlobalContinuityReport, SagaState } from '../types/saga';
import { composeCumulativeEditorNotes } from '../utils/storage';
import { isAlreadyAppliedLiteralFeedback } from './literalEdits';

export const MAX_GLOBAL_LEDGER_CHARS = 10000;
export const MAX_GLOBAL_BATCH_CHARS = 120000;
export const MAX_GLOBAL_BATCH_CHAPTERS = 6;
export const MAX_GLOBAL_PROMPT_CHARS = 220000;

export function globalContinuityInput(state: SagaState) {
  const book = state.books[state.activeBook];
  const chapterNotes: Record<number, string> = {};
  for (const chapter of book.chapters) {
    chapterNotes[chapter.number] = [...new Set([
      ...(state.feedbackHistory || []).filter(f => f.scope === 'chapter' && f.bookNumber === book.bookNumber &&
        f.chapterNumber === chapter.number && f.activeInSaga !== false).map(f => f.text.trim()),
      chapter.chapterFeedback?.trim() || '',
    ].filter(text => Boolean(text) && !isAlreadyAppliedLiteralFeedback(text, chapter.versions.ES?.text || '')))].join('\n\n');
  }
  return {
    book, chapterNotes,
    canon: {
      bible: state.bible,
      bookNumber: book.bookNumber, bookTitle: book.title,
      chronicles: Object.values(state.chronicles).filter(c => c && c.fromBook < book.bookNumber),
      editorNotes: composeCumulativeEditorNotes(state.editorNotes, state.feedbackHistory),
      sharedCharacters: state.sharedUniverseSeeds.map(s => ({ name: s.name, role: s.roleInDailyLife,
        appearances: s.appearances, easterEggs: s.easterEggs })),
      outline: book.chapters.map(c => ({ number: c.number, title: c.title, pov: c.pov,
        timePlane: c.timePlane, synopsis: c.synopsis, microStory: c.microStory,
        foreshadowingSeed: c.foreshadowingSeed, parallelCharacterNote: c.parallelCharacterNote })),
    },
  };
}
export type GlobalContinuityInput = ReturnType<typeof globalContinuityInput>;
async function digest(value: unknown): Promise<string> {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join('');
}

export async function planGlobalContinuity(input: GlobalContinuityInput, through: number) {
  if (!Number.isInteger(through) || through < 1 || through > input.book.chapters.length) throw new Error('Rango de capítulos inválido.');
  const selected = [] as Array<{ number: number; text: string; feedback: string }>;
  for (let number = 1; number <= through; number++) {
    const text = input.book.chapters.find(c => c.number === number)?.versions.ES?.text;
    if (!text?.trim()) throw new Error(`Falta el texto del capítulo ${number}. La revisión global no ha gastado llamadas.`);
    if (text.length > 40000) throw new Error(`El capítulo ${number} supera el tamaño admitido para la revisión global.`);
    selected.push({ number, text, feedback: input.chapterNotes[number] || '' });
  }
  const contextKey = await digest({ version: 1, canon: input.canon });
  const hashes = await Promise.all(selected.map(async chapter => [chapter.number, await digest(chapter)] as const));
  const chapterHashes = Object.fromEntries(hashes);
  const validCheckpoints = (input.book.globalContinuityCheckpoints || []).filter(cp =>
    cp && cp.contextKey === contextKey && Number.isInteger(cp.through) && cp.through <= through && cp.through > 0 &&
    cp.report && typeof cp.report.ledger === 'string' && cp.report.ledger.trim() && cp.report.ledger.length <= MAX_GLOBAL_LEDGER_CHARS &&
    cp.chapterHashes && Array.isArray(cp.report.issues) &&
    Array.from({ length: cp.through }, (_, i) => i + 1).every(n => chapterHashes[n] === cp.chapterHashes[n]))
    .sort((a, b) => a.through - b.through);
  const previous = validCheckpoints.at(-1);
  const cached = previous?.through === through ? previous : undefined;
  const batches: typeof selected[] = [];
  let batch: typeof selected = [], chars = 0;
  for (const chapter of selected.filter(c => c.number > (previous?.through || 0))) {
    const size = JSON.stringify(chapter).length;
    if (batch.length && (batch.length === MAX_GLOBAL_BATCH_CHAPTERS || chars + size > MAX_GLOBAL_BATCH_CHARS)) {
      batches.push(batch); batch = []; chars = 0;
    }
    batch.push(chapter); chars += size;
  }
  if (batch.length) batches.push(batch);
  return { contextKey, chapterHashes, validCheckpoints, previous, cached, batches, through };
}
export type GlobalContinuityPlan = Awaited<ReturnType<typeof planGlobalContinuity>>;

export function normalizeGlobalReport(raw: unknown): GlobalContinuityReport {
  if (!raw || typeof raw !== 'object') throw new Error('Informe global vacío.');
  const value = raw as Record<string, unknown>;
  if (!Number.isInteger(value.score) || Number(value.score) < 1 || Number(value.score) > 10 ||
      typeof value.diagnosis !== 'string' || !value.diagnosis.trim() ||
      typeof value.ledger !== 'string' || !value.ledger.trim() || value.ledger.length > MAX_GLOBAL_LEDGER_CHARS ||
      !Array.isArray(value.issues) || value.issues.some(issue => !issue || !Array.isArray(issue.chapters) ||
        issue.chapters.some((n: unknown) => !Number.isInteger(n) || Number(n) < 1) ||
        typeof issue.category !== 'string' || typeof issue.message !== 'string' || !issue.message.trim() ||
        typeof issue.correction !== 'string' || !issue.correction.trim())) {
    throw new Error('Informe global incompleto. No se guarda como revisión válida.');
  }
  const issues = value.issues as GlobalContinuityReport['issues'];
  const score = issues.length && value.score === 10 ? 9 : Number(value.score);
  if (score < 10 && !issues.length) throw new Error('Una nota inferior a 10 requiere incidencias concretas.');
  return { score, passed: score === 10 && !issues.length, diagnosis: value.diagnosis,
    issues, ledger: value.ledger, auditedAt: new Date().toISOString() };
}

export interface GlobalBatchRequest {
  documentSource?: { chapters: Array<{ number: number; text: string; title?: string; pov?: string }> };
  canon: GlobalContinuityInput['canon'];
  from: number;
  through: number;
  previousLedger: string;
  previousIssues: GlobalContinuityReport['issues'];
  boundaryText: string;
  chapters: Array<{ number: number; text: string; feedback: string }>;
}

export function globalBatchRequest(input: GlobalContinuityInput, batch: GlobalBatchRequest['chapters'], prior?: GlobalContinuityCheckpoint): GlobalBatchRequest {
  const from = batch[0].number;
  return { canon: input.canon, from, through: batch.at(-1)!.number, chapters: batch,
    previousLedger: prior?.report.ledger || '', previousIssues: prior?.report.issues || [],
    boundaryText: from > 1 ? input.book.chapters.find(c => c.number === from - 1)?.versions.ES?.text.slice(-3500) || '' : '' };
}

/** Fail-closed input check, also used by the HTTP boundary before any provider request. */
export function validateGlobalBatch(value: GlobalBatchRequest) {
  if (!value || !value.canon || typeof value.canon.bible !== 'string' || !Array.isArray(value.canon.outline) ||
      ![1, 2, 3].includes(value.canon.bookNumber) || !Array.isArray(value.chapters) || !value.chapters.length ||
      value.chapters.length > MAX_GLOBAL_BATCH_CHAPTERS || !Number.isInteger(value.from) || value.from < 1 ||
      value.through !== value.from + value.chapters.length - 1 || typeof value.previousLedger !== 'string' ||
      value.previousLedger.length > MAX_GLOBAL_LEDGER_CHARS || (value.from > 1 && !value.previousLedger.trim()) ||
      !Array.isArray(value.previousIssues) || typeof value.boundaryText !== 'string' || value.boundaryText.length > 3500 ||
      value.chapters.some((c, i) => c.number !== value.from + i || typeof c.text !== 'string' || !c.text.trim() ||
        c.text.length > 40000 || typeof c.feedback !== 'string')) throw new Error('Datos incompletos para la revisión global.');
  const { documentSource, ...promptData } = value;
  if (documentSource && (!Array.isArray(documentSource.chapters) || documentSource.chapters.length > 200 ||
      JSON.stringify(documentSource).length > 5_000_000)) throw new Error('Manuscritos de contraste de documentos inválidos.');
  if (JSON.stringify(promptData).length > MAX_GLOBAL_PROMPT_CHARS - 5000) throw new Error('El lote global supera el contexto permitido. No se ha llamado a Gemini.');
}

export async function runGlobalContinuity(input: GlobalContinuityInput, plan: GlobalContinuityPlan, deps: {
  signal?: AbortSignal;
  review(request: GlobalBatchRequest): Promise<{ report: GlobalContinuityReport; usage?: GlobalContinuityCheckpoint['usage'] }>;
  save(checkpoints: GlobalContinuityCheckpoint[]): Promise<void> | void;
}) {
  if (plan.cached) return { checkpoint: plan.cached, cached: true, calls: 0 };
  let prior = plan.previous;
  const checkpoints = [...plan.validCheckpoints];
  let calls = 0;
  for (const batch of plan.batches) {
    deps.signal?.throwIfAborted();
    const request = globalBatchRequest(input, batch, prior);
    validateGlobalBatch(request);
    const response = await deps.review(request);
    calls++;
    // Validate even mocked/provider-adapter output before reusing its factual memory.
    const report = normalizeGlobalReport(response.report);
    const through = request.through;
    const checkpoint: GlobalContinuityCheckpoint = { through, contextKey: plan.contextKey,
      chapterHashes: Object.fromEntries(Object.entries(plan.chapterHashes).filter(([number]) => Number(number) <= through)),
      report, usage: response.usage };
    checkpoints.push(checkpoint); prior = checkpoint;
    await deps.save(structuredClone(checkpoints));
  }
  return { checkpoint: prior!, cached: false, calls };
}

export function dailyChapterCapacity(writerRemaining: number, liteRemaining: number, every: 1 | 2 | 3, writesPerChapter = 1) {
  if (!Number.isFinite(writerRemaining) || !Number.isFinite(liteRemaining) || writerRemaining < 0 || liteRemaining < 0 ||
      ![1, 2, 3].includes(every) || !Number.isInteger(writesPerChapter) || writesPerChapter < 1) throw new Error('Cuota o frecuencia inválidas para la previsión.');
  let chapters = Math.floor(writerRemaining / writesPerChapter);
  while (chapters > 0 && chapters * writesPerChapter * 2 + Math.ceil(chapters / every) > liteRemaining) chapters--;
  return { chapters, writerRequests: chapters * writesPerChapter,
    chapterReviewRequests: chapters * writesPerChapter * 2, globalReviewRequests: Math.ceil(chapters / every) };
}
