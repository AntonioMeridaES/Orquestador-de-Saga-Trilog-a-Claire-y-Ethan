import { useCallback, useEffect, useState } from 'react';
import { checkQuotaPlan, type FreeQuotaSnapshot } from '../services/freeQuota';
import { dailyChapterCapacity } from '../services/globalContinuity';

export function FreeQuotaPanel({ isBusy }: { isBusy: boolean }) {
  const [quota, setQuota] = useState<FreeQuotaSnapshot | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/quota', { cache: 'no-store' });
      if (!response.ok) throw new Error('No se puede consultar el registro local de cuota.');
      setQuota(await response.json()); setError('');
    } catch { setError('Cuota sin actualizar. La aplicación comprobará el registro antes de generar.'); }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 10000);
    return () => clearInterval(timer);
  }, [refresh, isBusy]);
  const complete = quota && checkQuotaPlan(quota, { 'gemini-4-hydrogen': 1, 'gemini-3.1-flash-lite': 2 });
  const review = quota && checkQuotaPlan(quota, { 'gemini-3.1-flash-lite': 2 });
  const reset = quota ? new Date(quota.resetsAt).toLocaleString('es-ES', {
    timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }) : '';
  return (
    <section aria-label="Cuota gratuita de Gemini" className="mb-6 rounded-md border border-[#303642] bg-[#12151B] p-4 text-xs text-[#BFC5D0] space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-[#F4F1EA]">Cuota gratuita de Gemini</h2>
        <button type="button" onClick={() => void refresh()} className="text-[#D4A359] underline cursor-pointer">Actualizar</button>
      </div>
      <p className="text-[#8D96A5]">Consumo registrado por esta aplicación; Google puede contabilizar uso adicional del mismo proyecto.</p>
      {error && <p role="status" className="text-[#F4B4BE]">{error}</p>}
      {quota ? <>
        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <thead><tr className="text-[#8D96A5]">
              <th className="pb-2 pr-3">Modelo y función</th><th className="pb-2 pr-3">Peticiones hoy</th>
              <th className="pb-2 pr-3">Disponibles (local)</th><th className="pb-2 pr-3">Último minuto / límite</th><th className="pb-2">Tokens medidos hoy</th>
            </tr></thead>
            <tbody>{quota.models.map(model => <tr key={model.model} className="border-t border-[#262D38]">
              <td className="py-2 pr-3"><span className="text-[#F4F1EA]">{model.label}</span><br />{model.role}</td>
              <td className="py-2 pr-3">{model.requestsToday} / {model.rpd}{model.failedToday > 0 ? ` (${model.failedToday} con error)` : ''}</td>
              <td className="py-2 pr-3">{model.dailyBlocked ? 'Agotada según Google' : model.remainingToday}</td>
              <td className="py-2 pr-3">{model.requestsLastMinute} / {model.rpm} peticiones<br />{model.inputTokensLastMinute.toLocaleString('es-ES')} / {model.tpm.toLocaleString('es-ES')} entrada</td>
              <td className="py-2">{model.totalTokensToday.toLocaleString('es-ES')}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p>Cuota local para generar un capítulo + dos revisores: <strong className={complete?.allowed ? 'text-[#86EFAC]' : 'text-[#F4B4BE]'}>{complete?.allowed ? 'disponible' : 'insuficiente'}</strong>.
          {' '}Para corregir literalmente o revisar sin escribir: <strong className={review?.allowed ? 'text-[#86EFAC]' : 'text-[#F4B4BE]'}>{review?.allowed ? 'disponible' : 'insuficiente'}</strong>.</p>
        <p>Reinicio diario: {reset}, hora de Madrid. Día de cuota de Google: {quota.day} (Pacífico).</p>
        <details className="text-[#BFC5D0]"><summary className="cursor-pointer text-[#D4A359]">Capítulos posibles según frecuencia de revisión global</summary>
          <table className="w-full text-left mt-2 tabular-nums">
            <thead><tr className="text-[#8D96A5]"><th>Revisión global</th><th>Máximo de capítulos</th><th>Escrituras</th><th>2A/2B</th><th>Globales</th></tr></thead>
            <tbody>{([1, 2, 3] as const).map(every => {
              const capacity = dailyChapterCapacity(quota.models[0].remainingToday, quota.models[1].remainingToday, every);
              return <tr key={every}><td className="py-1">Cada {every} capítulo(s)</td><td>{capacity.chapters}</td>
                <td>{capacity.writerRequests}</td><td>{capacity.chapterReviewRequests}</td><td>{capacity.globalReviewRequests}</td></tr>;
            })}</tbody>
          </table>
          <p className="mt-2 text-[#8D96A5]">Techo teórico con la cuota local restante: una escritura y dos revisiones individuales por capítulo, sin reescrituras, errores ni otras tareas. No incluye una revisión inicial pendiente de capítulos antiguos. La calidad y el tiempo de lectura pueden reducir la producción real.</p>
        </details>
        <details className="text-[#8D96A5]"><summary className="cursor-pointer">Límites y alcance del contador</summary>
          <p className="mt-2">{quota.source}. Las peticiones se cuentan por modelo; 250.000 es el límite de tokens de entrada por minuto, no por día. Pausas mínimas: Hydrogen 13 s y Flash-Lite 5 s; se ampliarán si hace falta por tokens.</p>
          <p className="mt-2">Solo se registra el consumo de esta aplicación. Otras aplicaciones del mismo proyecto también pueden consumir cuota. Los intentos fallidos se descuentan por precaución; los errores antiguos sin medición no se pueden reconstruir. La disponibilidad de Google no está garantizada por este contador.</p>
          <a href="https://aistudio.google.com/rate-limit" target="_blank" rel="noreferrer" className="inline-block mt-2 text-[#D4A359] underline">Consultar los límites actuales en AI Studio</a>
        </details>
      </> : !error && <p>Consultando el registro local, sin llamadas a Gemini…</p>}
    </section>
  );
}
