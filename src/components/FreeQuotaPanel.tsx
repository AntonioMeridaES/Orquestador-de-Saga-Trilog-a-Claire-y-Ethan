import { useCallback, useEffect, useState } from 'react';
import { checkQuotaPlan, type FreeQuotaSnapshot } from '../services/freeQuota';
import { dailyChapterCapacity } from '../services/globalContinuity';
import { estimateActionCostEur, formatEur } from '../utils/costEstimator';
import { apiFetch } from '../services/remoteAuth';

export function FreeQuotaPanel({
  isBusy,
  quota: externalQuota,
  onRefresh,
}: {
  isBusy: boolean;
  quota?: FreeQuotaSnapshot | null;
  onRefresh?: () => void;
}) {
  const [localQuota, setLocalQuota] = useState<FreeQuotaSnapshot | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    if (onRefresh) {
      onRefresh();
      return;
    }
    try {
      const response = await apiFetch('/api/quota', { cache: 'no-store' });
      if (!response.ok) throw new Error('No se puede consultar el registro local de cuota.');
      setLocalQuota(await response.json()); setError('');
    } catch { setError('Cuota sin actualizar. La aplicación comprobará el registro antes de generar.'); }
  }, [onRefresh]);
  useEffect(() => {
    if (externalQuota !== undefined) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 10000);
    return () => clearInterval(timer);
  }, [refresh, isBusy, externalQuota]);
  const quota = externalQuota !== undefined ? externalQuota : localQuota;
  const complete = quota && checkQuotaPlan(quota, { 'gemini-4-hydrogen': 1, 'gemini-3.1-flash-lite': 2 });
  const review = quota && checkQuotaPlan(quota, { 'gemini-3.1-flash-lite': 2 });
  const roundCostEur = estimateActionCostEur('phase2-draft-chapter');
  const reviewCostEur = estimateActionCostEur('phase2-critic-qa') * 2;
  const feedbackCostEur = estimateActionCostEur('phase2-regenerate-feedback');
  const usingPaidFallback = Boolean(quota?.fallbackConfigured && quota?.fallbackActive);
  const reset = quota ? new Date(quota.resetsAt).toLocaleString('es-ES', {
    timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }) : '';
  return (
    <section
      aria-label="Cuota gratuita de Gemini"
      className="glass-card mb-6 rounded-[24px] border border-white/80 p-5 text-xs text-[#475569] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold text-[#0f172a]">Cuota gratuita y respaldo de pago</h2>
          {quota && (
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                usingPaidFallback
                  ? 'bg-[#ef4444]/15 text-[#b91c1c] border-[#ef4444]/40'
                  : 'bg-[#10b981]/15 text-[#047857] border-[#10b981]/35'
              }`}
            >
              {usingPaidFallback
                ? 'Modo actual: CLAVE DE PAGO DE RESPALDO activa'
                : 'Modo actual: Cuota gratuita (0,00 €)'}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="text-[#0ea5e9] hover:text-[#0284c7] font-semibold underline cursor-pointer"
        >
          Actualizar
        </button>
      </div>
      <p className="text-[#64748b]">
        Consumo registrado por esta aplicación; Google puede contabilizar uso adicional del mismo proyecto.
        {quota?.fallbackConfigured && (
          <> Se prioriza siempre la clave gratuita; si se agota, pasa automáticamente a la clave de pago de respaldo y vuelve a la gratuita tras el reinicio diario ({reset}, hora de Madrid).</>
        )}
      </p>
      <div className="rounded-[14px] border border-white/80 bg-white/65 px-3.5 py-2.5 text-[11px] text-[#475569] flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5">
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {quota && (
            <>
              <span>
                <strong className="text-[#0f172a]">Hydrogen hoy:</strong>{' '}
                <span className={quota.models[0].remainingToday > 0 ? 'text-[#047857] font-semibold' : 'text-[#b91c1c] font-semibold'}>
                  {quota.models[0].dailyBlocked ? '0' : quota.models[0].remainingToday} disp.
                </span>{' '}
                ({quota.models[0].requestsToday}/{quota.models[0].rpd})
              </span>
              <span>
                <strong className="text-[#0f172a]">Flash-Lite hoy:</strong>{' '}
                <span className={quota.models[1].remainingToday > 0 ? 'text-[#047857] font-semibold' : 'text-[#b91c1c] font-semibold'}>
                  {quota.models[1].dailyBlocked ? '0' : quota.models[1].remainingToday} disp.
                </span>{' '}
                ({quota.models[1].requestsToday}/{quota.models[1].rpd})
              </span>
            </>
          )}
          <span>
            <strong className="text-[#0f172a]">Coste por ronda:</strong>{' '}
            {complete?.allowed ? '0,00 € (gratuita)' : `~${formatEur(roundCostEur)} (pago)`}
          </span>
        </div>
        {reset && <span className="text-[#64748b] font-mono text-[10px]">Reinicio: {reset}</span>}
      </div>
      {error && <p role="status" className="text-[#b91c1c] font-medium">{error}</p>}
      {quota ? (
        <details className="text-[#475569]">
          <summary className="cursor-pointer font-semibold text-[#0ea5e9] text-[11px] select-none">
            Ver detalle de cuota, límites y costes de referencia
          </summary>
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px]">
              <span>
                <strong className="text-[#0f172a]">1 redacción + 2A/2B:</strong> ref. pago ~{formatEur(roundCostEur)}
              </span>
              <span>
                <strong className="text-[#0f172a]">Revisión 2A+2B sin reescribir:</strong>{' '}
                {review?.allowed ? '0,00 € (gratuita)' : `~${formatEur(reviewCostEur)} (pago)`} · ref. ~{formatEur(reviewCostEur)}
              </span>
              <span>
                <strong className="text-[#0f172a]">Regenerar con feedback + 2A/2B:</strong> ref. ~{formatEur(feedbackCostEur)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left tabular-nums">
                <thead><tr className="text-[#64748b]">
                  <th className="pb-2 pr-3">Modelo y función</th><th className="pb-2 pr-3">Peticiones hoy</th>
                  <th className="pb-2 pr-3">Disponibles (local)</th><th className="pb-2 pr-3">Último minuto / límite</th><th className="pb-2">Tokens medidos hoy</th>
                </tr></thead>
                <tbody>{quota.models.map(model => <tr key={model.model} className="border-t border-slate-200/70">
                  <td className="py-2 pr-3"><span className="text-[#0f172a] font-semibold">{model.label}</span><br />{model.role}</td>
                  <td className="py-2 pr-3">{model.requestsToday} / {model.rpd}{model.failedToday > 0 ? ` (${model.failedToday} con error)` : ''}</td>
                  <td className="py-2 pr-3">{model.dailyBlocked ? 'Agotada según Google' : model.remainingToday}</td>
                  <td className="py-2 pr-3">{model.requestsLastMinute} / {model.rpm} peticiones<br />{model.inputTokensLastMinute.toLocaleString('es-ES')} / {model.tpm.toLocaleString('es-ES')} entrada</td>
                  <td className="py-2">{model.totalTokensToday.toLocaleString('es-ES')}</td>
                </tr>)}</tbody>
              </table>
            </div>
            <p>Cuota local para generar un capítulo + dos revisores: <strong className={complete?.allowed ? 'text-[#047857]' : 'text-[#b91c1c]'}>{complete?.allowed ? 'disponible' : 'insuficiente'}</strong>.
              {' '}Para corregir literalmente o revisar sin escribir: <strong className={review?.allowed ? 'text-[#047857]' : 'text-[#b91c1c]'}>{review?.allowed ? 'disponible' : 'insuficiente'}</strong>.</p>
            <p>Reinicio diario: {reset}, hora de Madrid. Día de cuota de Google: {quota.day} (Pacífico).</p>
            <details className="text-[#475569]"><summary className="cursor-pointer font-medium text-[#0ea5e9]">Capítulos posibles según frecuencia de revisión global</summary>
              <table className="w-full text-left mt-2 tabular-nums">
                <thead><tr className="text-[#64748b]"><th>Revisión global</th><th>Máximo de capítulos</th><th>Escrituras</th><th>2A/2B</th><th>Globales</th></tr></thead>
                <tbody>{([1, 2, 3] as const).map(every => {
                  const capacity = dailyChapterCapacity(quota.models[0].remainingToday, quota.models[1].remainingToday, every);
                  return <tr key={every}><td className="py-1">Cada {every} capítulo(s)</td><td>{capacity.chapters}</td>
                    <td>{capacity.writerRequests}</td><td>{capacity.chapterReviewRequests}</td><td>{capacity.globalReviewRequests}</td></tr>;
                })}</tbody>
              </table>
              <p className="mt-2 text-[#64748b]">Techo teórico con la cuota local restante: una escritura y dos revisiones individuales por capítulo, sin reescrituras, errores ni otras tareas. No incluye una revisión inicial pendiente de capítulos antiguos. La calidad y el tiempo de lectura pueden reducir la producción real.</p>
            </details>
            <details className="text-[#64748b]"><summary className="cursor-pointer font-medium">Límites y alcance del contador</summary>
              <p className="mt-2">{quota.source}. Las peticiones se cuentan por modelo; 250.000 es el límite de tokens de entrada por minuto, no por día. Pausas mínimas: Hydrogen 13 s y Flash-Lite 5 s; se ampliarán si hace falta por tokens.</p>
              <p className="mt-2">Solo se registra el consumo de esta aplicación. Otras aplicaciones del mismo proyecto también pueden consumir cuota. Los intentos fallidos se descuentan por precaución; los errores antiguos sin medición no se pueden reconstruir. La disponibilidad de Google no está garantizada por este contador.</p>
              <a href="https://aistudio.google.com/rate-limit" target="_blank" rel="noreferrer" className="inline-block mt-2 text-[#0ea5e9] underline">Consultar los límites actuales en AI Studio</a>
            </details>
          </div>
        </details>
      ) : !error && <p>Consultando el registro local, sin llamadas a Gemini…</p>}
    </section>
  );
}
