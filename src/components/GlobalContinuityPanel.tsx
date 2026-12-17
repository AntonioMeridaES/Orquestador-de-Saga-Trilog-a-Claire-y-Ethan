import { useEffect, useState } from 'react';
import type { SagaState } from '../types/saga';
import { globalContinuityInput, planGlobalContinuity, type GlobalContinuityPlan } from '../services/globalContinuity';
import type { DocumentAudit } from '../services/documentAudit';
import { DocumentAuditResult } from './DocumentAuditResult';

export function GlobalContinuityPanel({ state, isBusy, onReview, onAuditDocuments, documentAudit }: {
  state: SagaState; isBusy: boolean; onReview: (through: number) => void;
  onAuditDocuments: (through: number) => void; documentAudit: DocumentAudit | null;
}) {
  const book = state.books[state.activeBook];
  const through = Math.max(0, ...book.chapters.filter(c => c.versions.ES?.text?.trim()).map(c => c.number));
  const [preview, setPreview] = useState<GlobalContinuityPlan | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setPreview(null); setError('');
    if (!through) return;
    void planGlobalContinuity(globalContinuityInput(state), through).then(plan => {
      if (active) setPreview(plan);
    }).catch(error => { if (active) setError(error instanceof Error ? error.message : 'No se puede preparar la revisión global.'); });
    return () => { active = false; };
  }, [book, state.bible, state.editorNotes, state.feedbackHistory, state.chronicles, state.sharedUniverseSeeds, through]);
  const report = preview?.cached?.report || preview?.previous?.report;
  return (
    <section id="revision-documentos" aria-label="Continuidad global del libro" className="mb-6 p-4 border border-[#605035] rounded-md bg-[#191710] text-xs text-[#CBC6BA] space-y-3">
      <h2 className="text-base font-semibold text-[#F4F1EA]">Coherencia global del libro y la escaleta</h2>
      <p>Auditor de Flash-Lite para cronología, nombres, parentescos, lo que sabe cada personaje, enlaces entre escenas y avance del argumento. Usa la biblia, la escaleta completa y las directrices guardadas. Se mantiene la revisión individual 2A/2B de cada capítulo.</p>
      <p>Primero se leen completos los Word y PDF de la carpeta de capítulos. Deben existir ambos formatos y coincidir con el manuscrito actual. La IA recibe una sola copia del texto verificado, para no pagar dos veces por el mismo contenido.</p>
      {!through && <p>Primero redacta un capítulo para revisar el conjunto.</p>}
      {error && <p className="text-[#F4B4BE]">{error}</p>}
      {preview && <p>{preview.cached
        ? `El informe cubre los capítulos 1–${through} actuales. Consultarlo otra vez no consume tokens.`
        : `Último punto revisado que sigue vigente: capítulo ${preview.previous?.through || 0}. Se leerán completos los capítulos ${1 + (preview.previous?.through || 0)}–${through} y se reutilizará la memoria anterior. Peticiones previstas: ${preview.batches.length} de Flash-Lite.`}</p>}
      <button type="button" disabled={isBusy || !through} onClick={() => onAuditDocuments(through)}
        className="px-4 py-2 mr-3 rounded border border-[#D4A359] disabled:opacity-40 cursor-pointer">
        Comprobar Word y PDF · 0 tokens
      </button>
      <button type="button" disabled={isBusy || !preview || Boolean(error)} onClick={() => onReview(through)}
        className="px-4 py-2 rounded bg-[#D4A359] text-[#11100D] font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">
        {preview?.cached ? 'Comprobar archivos y consultar informe guardado' : `Revisar Word/PDF + coherencia global 1–${through} · IA`}
      </button>
      <p className="text-[#AFA48E]">Solo se ejecuta al pulsar el botón. Recomendación: revisar cada dos capítulos y tras cambios importantes. Una revisión inicial o una modificación de capítulos antiguos puede requerir más de un lote. No reescribe los textos.</p>
      {documentAudit?.bookNumber === book.bookNumber && <DocumentAuditResult report={documentAudit} />}
      {report && <div className="border-t border-[#403726] pt-3 space-y-2">
        <p className={report.passed ? 'text-[#86EFAC]' : 'text-[#F4B4BE]'}>Informe hasta el capítulo {preview?.cached?.through || preview?.previous?.through}: {report.score}/10 · {report.passed ? 'Sin incidencias pendientes' : 'Pendiente de corrección o comprobación'}</p>
        <p>{report.diagnosis}</p>
        {report.issues.length > 0 && <ul className="list-disc pl-5 space-y-2">{report.issues.map((issue, i) => <li key={i}>
          <strong>{issue.chapters.length ? `Cap. ${issue.chapters.join(', ')}` : 'Canon o escaleta'}:</strong> {issue.message}<br />Propuesta: {issue.correction}
        </li>)}</ul>}
        <details><summary className="cursor-pointer text-[#D4A359]">Ver memoria factual del conjunto</summary>
          <pre className="whitespace-pre-wrap mt-2 text-[#BDB7AA]">{report.ledger}</pre>
        </details>
      </div>}
    </section>
  );
}
