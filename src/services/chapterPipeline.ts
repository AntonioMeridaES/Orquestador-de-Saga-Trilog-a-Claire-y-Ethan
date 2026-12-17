import type { AuditReport, BookState, ChapterProductionRun, TokenUsageStats } from '../types/saga';
import { verifyLiteralChange } from './literalEdits';

export const MAX_CHAPTER_ROUNDS = 2;

export function isCertified(report?: AuditReport): boolean {
  return Boolean(report?.passed && report.score === 10 && report.corrections.length === 0);
}

/** Fixed-size context. Actual manuscript summaries take priority over planned events. */
export function buildChapterContext(book: BookState, chapterNumber: number, globalMemory?: { through: number; ledger: string }): string {
  const current = book.chapters.find(c => c.number === chapterNumber);
  const words = new Set((current?.synopsis.toLowerCase().match(/[\p{L}]{6,}/gu) || [])
    .filter(w => !['claire', 'ethan', 'cuando', 'mientras', 'después', 'durante', 'capítulo', 'recuerda', 'porque', 'aunque'].includes(w)));
  const related = book.chapters.filter(c => c.number !== chapterNumber).map(c => ({ c,
    score: [...words].filter(w => c.synopsis.toLowerCase().includes(w)).length,
  })).filter(x => x.score >= 2).sort((a, b) => b.score - a.score || a.c.number - b.c.number).slice(0, 3);
  const contract = [
    'CONTRATO DEL CAPÍTULO: las fechas deben corresponder al acontecimiento específico, no a cualquier etapa de la Biblia. Si las fuentes discrepan, señalarlo; no resolverlo inventando.',
    current ? `PLAN ESPECÍFICO PRIORITARIO Cap. ${chapterNumber} (${current.timePlane}): ${current.synopsis}\nMicrohistoria: ${current.microStory}\nSemilla: ${current.foreshadowingSeed}` : '',
    ...related.map(({ c }) => `REFERENCIA RELACIONADA DE ESCALETA Cap. ${c.number} (plan, no hecho ocurrido ni permiso para adelantar escenas): ${c.synopsis}`),
  ].filter(Boolean).join('\n').slice(0, 4000);
  return `${contract}\n\n${buildContextFragments(book, chapterNumber, globalMemory).slice(0, 15990 - contract.length)}`;
}

function buildContextFragments(book: BookState, chapterNumber: number, globalMemory?: { through: number; ledger: string }): string {
  const prior = book.chapters.filter(c => c.number < chapterNumber).sort((a, b) => a.number - b.number);
  const prev = prior.find(c => c.number === chapterNumber - 1);
  const current = book.chapters.find(c => c.number === chapterNumber);
  if (globalMemory && globalMemory.through < chapterNumber && globalMemory.ledger.length <= 10000) {
    const pending = prior.filter(c => c.number > globalMemory.through).map(c =>
      `Cap. ${c.number}: ${c.versions.ES?.continuitySummary || `PLAN NO VERIFICADO: ${c.synopsis}`}`).join('\n').slice(-1200);
    const style = [...prior].reverse().find(c => c.humanValidated && c.pov === current?.pov && c.versions.ES?.text);
    const future = book.chapters.filter(c => c.number > chapterNumber && c.number <= chapterNumber + 2)
      .map(c => `Cap. ${c.number}: ${c.synopsis.slice(0, 200)} | Reservado: ${c.foreshadowingSeed.slice(0, 120)}`).join('\n');
    return [
      `MEMORIA FACTUAL GLOBAL REVISADA HASTA EL CAPÍTULO ${globalMemory.through}:\n${globalMemory.ledger}`,
      pending ? `RESÚMENES RECIENTES AÚN SIN AUDITORÍA GLOBAL (extracto):\n${pending}` : '',
      `CIERRE REAL ANTERIOR (fragmento):\n${prev?.versions.ES?.text.slice(-1500) || ''}`,
      `MUESTRA DE VOZ APROBADA:\n${style?.versions.ES?.text.slice(0, 400) || ''}`,
      `PLAN ACTUAL (no son hechos ya ocurridos):\n${current?.synopsis.slice(0, 300) || ''}\n${current?.microStory.slice(0, 200) || ''}\n${current?.foreshadowingSeed.slice(0, 200) || ''}`,
      `ESCENAS FUTURAS RESERVADAS (no adelantarlas):\n${future}`,
    ].filter(Boolean).join('\n\n');
  }
  const memory = prior.map(c => {
    const summary = c.versions.ES?.continuitySummary;
    return `Cap. ${c.number} [${c.pov}]: ${summary
      ? `HECHOS DEL MANUSCRITO: ${summary.slice(0, 900)}`
      : `PLAN NO VERIFICADO (no asumir que ocurrió): ${c.synopsis.slice(0, 300)}`}`;
  }).join('\n').slice(-5000);
  const style = [...prior].reverse().find(c => c.humanValidated && c.pov === current?.pov && c.versions.ES?.text);
  const future = book.chapters.filter(c => c.number > chapterNumber && c.number <= chapterNumber + 4)
    .map(c => `Cap. ${c.number}: ${c.synopsis.slice(0, 350)} | Revelación reservada: ${c.foreshadowingSeed.slice(0, 180)}`)
    .join('\n');
  return [
    'MEMORIA DEL LIBRO: distinguir hechos del manuscrito de planes; no inventar comprobaciones.', memory,
    current ? `PLAN DEL CAPÍTULO ACTUAL (subordinado al canon y feedback):\n${current.synopsis.slice(0, 500)}\nMicrohistoria: ${current.microStory.slice(0, 300)}\nSemilla: ${current.foreshadowingSeed.slice(0, 300)}` : '',
    prev?.versions.ES?.text ? `CIERRE REAL DEL CAPÍTULO ANTERIOR (fragmento):\n${prev.versions.ES.text.slice(-4500)}` : '',
    style ? `MUESTRA DE VOZ APROBADA (solo referencia de estilo, no copiar):\n${style.versions.ES!.text.slice(0, 1200)}` : '',
    `ESCENAS FUTURAS RESERVADAS (no adelantarlas):\n${future}`,
  ].filter(Boolean).join('\n\n');
}

export interface PipelineDependencies {
  write(text: string, corrections: string, round: number): Promise<{ text: string; incomplete?: boolean; usage?: TokenUsageStats }>;
  review(reviewer: '2A' | '2B', text: string, round: number): Promise<{
    report: AuditReport; continuitySummary?: string; usage?: TokenUsageStats;
  }>;
  /** Must persist each successful call BEFORE the next call can start. */
  save(run: ChapterProductionRun): void | Promise<void>;
  signal?: AbortSignal;
  maxRounds?: 1 | 2;
  beforeCall?: (step: 'write' | '2A' | '2B') => Promise<void>;
}

/** Resumes completed steps for the exact same context and manuscript. Never loops indefinitely. */
export async function runChapterPipeline(
  initial: ChapterProductionRun,
  deps: PipelineDependencies,
): Promise<ChapterProductionRun> {
  let run: ChapterProductionRun = structuredClone(initial);
  // Retry only unusable verdicts on an explicit continuation, retaining valid independent work.
  if (run.status === 'pending') {
    if (run.reviewerA && run.reviewerA.score < 10 && !run.reviewerA.corrections.length) run.reviewerA = undefined;
    if (run.reviewerB && run.reviewerB.score < 10 && !run.reviewerB.corrections.length) run.reviewerB = undefined;
  }
  const maxRounds = run.mode === 'literal' ? 1 : deps.maxRounds ?? MAX_CHAPTER_ROUNDS;
  const persist = () => deps.save(structuredClone(run));
  const checkAbort = () => deps.signal?.throwIfAborted();
  if (run.mode === 'literal') {
    const proof = verifyLiteralChange(run.previousVersion?.text || '', run.text, run.literalEdits || []);
    run.literalCheck = { applied: proof.applied, alreadyApplied: proof.alreadyApplied, verified: true };
    if (!run.calls.some(c => c.step === 'local-edit')) throw new Error('Falta el registro de la corrección literal.');
  }
  try {
    run.status = 'running';
    run.error = undefined;
    await persist();
    while (run.round <= maxRounds) {
      checkAbort();
      if (!run.calls.some(c => (c.step === 'write' || c.step === 'local-edit') && c.round === run.round)) {
        const corrections = [
          ...(run.reviewerA?.corrections || []).map(c => `Continuidad: ${c}`),
          ...(run.reviewerB?.corrections || []).map(c => `Literatura: ${c}`),
        ].filter((c, i, all) => all.indexOf(c) === i).join('\n');
        await deps.beforeCall?.('write');
        checkAbort();
        const result = await deps.write(run.text, corrections, run.round);
        // Record usage even when a provider returns an unusable draft.
        run.calls.push({ step: 'write', round: run.round, usage: result.usage });
        if (!result.text.trim()) {
          // A paid empty response must not be retried automatically on resume.
          run.status = 'pending';
          run.error = 'El escritor devolvió texto vacío. Se requiere una nueva ejecución.';
          await persist();
          return run;
        }
        run.text = result.text;
        run.reviewerA = undefined;
        run.reviewerB = undefined;
        run.continuitySummary = undefined;
        if (result.incomplete) {
          run.status = 'pending';
          run.error = 'El proveedor truncó el borrador. Se conserva el fragmento y su consumo, sin certificar ni gastar revisiones.';
          await persist();
          return run;
        }
        await persist();
      }
      for (const reviewer of ['2A', '2B'] as const) {
        checkAbort();
        if (reviewer === '2A' ? run.reviewerA : run.reviewerB) continue;
        await deps.beforeCall?.(reviewer);
        checkAbort();
        const result = await deps.review(reviewer, run.text, run.round);
        run.calls.push({ step: reviewer, round: run.round, usage: result.usage });
        if (reviewer === '2A') {
          run.reviewerA = result.report;
          run.continuitySummary = result.continuitySummary;
        } else run.reviewerB = result.report;
        await persist();
      }
      if (isCertified(run.reviewerA) && isCertified(run.reviewerB)) {
        run.status = 'certified';
        await persist();
        return run;
      }
      // An invalid/incomplete review is not actionable feedback for a paid rewrite.
      if ([run.reviewerA, run.reviewerB].some(r => r && r.score < 10 && r.corrections.length === 0)) {
        run.status = 'pending';
        await persist();
        return run;
      }
      if (run.round === maxRounds ||
          !(run.reviewerA?.corrections.length || run.reviewerB?.corrections.length)) {
        run.status = 'pending';
        await persist();
        return run;
      }
      run.round += 1;
      await persist();
    }
    return run;
  } catch (error) {
    run.status = 'interrupted';
    run.error = error instanceof Error ? error.message : String(error);
    await persist();
    throw error;
  }
}
