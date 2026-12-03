import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Square, Trash2 } from 'lucide-react';
import type { AgentLogEntry, BookNumber } from '../types/saga';
import {
  calculateUsageCostEur,
  formatEur,
  type EffectiveBudgetSummary,
} from '../utils/costEstimator';

interface AgentLogPanelProps {
  logs: AgentLogEntry[];
  activeBook: BookNumber;
  isBusy: boolean;
  activeOperationLabel: string | null;
  budgetSummary?: EffectiveBudgetSummary;
  onStopOperation?: () => void;
  onClearLogs: () => void;
}

const THINKING_LABEL: Record<string, string> = {
  minimal: 'thinking: minimal',
  low: 'thinking: low',
  medium: 'thinking: medium',
  high: 'thinking: high',
};

function formatCompactTokens(n: number): string {
  return n.toLocaleString('es-ES');
}

export const AgentLogPanel: React.FC<AgentLogPanelProps> = ({
  logs,
  activeBook,
  isBusy,
  activeOperationLabel,
  budgetSummary,
  onStopOperation,
  onClearLogs,
}) => {
  const [filterBookOnly, setFilterBookOnly] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const visibleLogs = filterBookOnly
    ? logs.filter((entry) => entry.bookNumber === activeBook)
    : logs;

  const usageTotals = visibleLogs.reduce(
    (acc, entry) => {
      if (!entry.usage) return acc;
      acc.calls += 1;
      acc.promptTokens += entry.usage.promptTokens || 0;
      acc.outputTokens += entry.usage.outputTokens || 0;
      acc.thoughtsTokens += entry.usage.thoughtsTokens || 0;
      acc.cachedTokens += entry.usage.cachedTokens || 0;
      acc.totalTokens += entry.usage.totalTokens || 0;
      acc.costEur += calculateUsageCostEur(entry.usage);
      return acc;
    },
    {
      calls: 0,
      promptTokens: 0,
      outputTokens: 0,
      thoughtsTokens: 0,
      cachedTokens: 0,
      totalTokens: 0,
      costEur: 0,
    }
  );

  return (
    <aside
      aria-label="Registro en vivo de agentes"
      className="w-full xl:w-[360px] shrink-0 border-t xl:border-t-0 xl:border-l border-[#22262E] bg-[#0E1013] flex flex-col xl:h-[calc(100vh-134px)] xl:sticky xl:top-0"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-[#22262E] flex items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-base font-semibold text-[#F5F2EB]">
            Registro de Agentes
          </h2>
          <p className="text-xs font-mono text-[#8A909C] mt-0.5 tabular-nums">
            Modo ahorro (Flash / Lite) · {visibleLogs.length} eventos
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterBookOnly((v) => !v)}
            className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
              filterBookOnly
                ? 'bg-[#1D2026] border-[#D4A359]/60 text-[#F5F2EB]'
                : 'border-[#272C36] text-[#9096A2] hover:text-[#DFDCD5]'
            }`}
          >
            Libro {activeBook}
          </button>
          <button
            type="button"
            onClick={onClearLogs}
            disabled={logs.length === 0 || isBusy}
            title="Limpiar registro"
            className="p-1.5 text-[#7E8490] hover:text-[#E5E2DB] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Real usageMetadata token & EUR summary bar */}
      {(usageTotals.calls > 0 || budgetSummary) && (
        <div className="px-5 py-2.5 border-b border-[#22262E] bg-[#111419] text-[11px] font-mono tabular-nums space-y-1">
          <div className="flex items-center justify-between text-[#D4A359]">
            <span>
              {usageTotals.calls > 0
                ? `Consumo real (${usageTotals.calls} ${usageTotals.calls === 1 ? 'llamada' : 'llamadas'})`
                : 'Control de saldo activo'}
            </span>
            <span className="font-semibold text-[#34D399]">
              {usageTotals.calls > 0
                ? `${formatEur(usageTotals.costEur)} · ${formatCompactTokens(usageTotals.totalTokens)} tok`
                : budgetSummary
                  ? `Quedan ${formatEur(budgetSummary.remainingEur)}`
                  : '0,00 €'}
            </span>
          </div>
          {usageTotals.calls > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[#8E94A0]">
              <span>in: {formatCompactTokens(usageTotals.promptTokens)}</span>
              <span>out: {formatCompactTokens(usageTotals.outputTokens)}</span>
              <span>think: {formatCompactTokens(usageTotals.thoughtsTokens)}</span>
              {usageTotals.cachedTokens > 0 && (
                <span className="text-[#34D399]">caché: {formatCompactTokens(usageTotals.cachedTokens)}</span>
              )}
            </div>
          )}
          {budgetSummary && (
            <div className="flex items-center justify-between text-[10px] text-[#7E8592] pt-0.5">
              <span>Acumulado: {formatEur(budgetSummary.totalSpentEur)} / {formatEur(budgetSummary.limitEur)}</span>
              <span className={budgetSummary.remainingEur > 0.1 ? 'text-[#34D399]' : 'text-[#F59E0B]'}>
                Saldo: {formatEur(budgetSummary.remainingEur)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Live active execution banner (ONLY shown while actually executing) */}
      {isBusy && activeOperationLabel && (
        <div className="px-5 py-3.5 bg-[#16191F] border-b border-[#D4A359]/30 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Loader2 className="w-4 h-4 text-[#D4A359] animate-spin shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#F4F1EA] leading-snug">
                {activeOperationLabel}
              </p>
              <p className="text-[11px] font-mono text-[#A6ACB8] mt-1">
                Prefijo Biblia + Crónicas en cabecera (caché implícita)
              </p>
            </div>
          </div>
          {onStopOperation && (
            <button
              type="button"
              onClick={onStopOperation}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#F4B4BE] border border-[#5B2732] bg-[#241317] hover:bg-[#31171D] rounded transition-colors shrink-0 cursor-pointer"
            >
              <Square className="w-3 h-3" aria-hidden="true" />
              <span>Detener</span>
            </button>
          )}
        </div>
      )}

      {/* Log Stream */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#1A1E25]">
        {visibleLogs.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-sm text-[#9A9FA9]">Sin ejecuciones registradas aún.</p>
            <p className="text-xs text-[#6F7580] mt-1.5 leading-relaxed">
              Aquí aparecerá en vivo cada agente, su thinkingLevel, las iteraciones del doble filtro 2A/2B y las notas del Crítico QA.
            </p>
          </div>
        ) : (
          visibleLogs.map((entry) => {
            const isExpanded = expandedId === entry.id;
            const statusColor =
              entry.status === 'success'
                ? 'text-[#34D399]'
                : entry.status === 'warning'
                  ? 'text-[#F59E0B]'
                  : entry.status === 'error'
                    ? 'text-[#F43F5E]'
                    : 'text-[#D4A359]';

            const statusWord =
              entry.status === 'success'
                ? 'Completado'
                : entry.status === 'warning'
                  ? 'Revisión'
                  : entry.status === 'error'
                    ? 'Error'
                    : 'Ejecutando';

            let timeShort = entry.timestamp.slice(11, 19);
            try {
              timeShort = new Date(entry.timestamp).toLocaleTimeString('es-ES', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
            } catch {
              // fallback to ISO time slice
            }

            return (
              <div key={entry.id} className="px-5 py-3.5 hover:bg-[#13161B]/70 transition-colors">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#848A96]">
                  <span className="truncate">
                    {timeShort} · L{entry.bookNumber} · {THINKING_LABEL[entry.thinkingLevel] || entry.thinkingLevel}
                  </span>
                  <span className={`font-medium shrink-0 ${statusColor}`}>
                    {entry.scoreLabel || statusWord}
                  </span>
                </div>

                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <p className="text-xs font-semibold text-[#EAE7E0]">
                    {entry.agentName}
                    {entry.iteration ? (
                      <span className="font-mono font-normal text-[#8E94A0] ml-1.5 tabular-nums">
                        Iter. {entry.iteration}
                      </span>
                    ) : null}
                  </p>
                </div>

                <p className="text-xs text-[#B6B9C0] mt-1 leading-relaxed">{entry.message}</p>

                {entry.usage && (
                  <p className="text-[10px] font-mono tabular-nums text-[#7C8391] mt-1.5 leading-snug">
                    <span className="text-[#34D399] font-semibold">
                      {formatEur(calculateUsageCostEur(entry.usage))}
                    </span>{' '}
                    · {entry.usage.model} · in {formatCompactTokens(entry.usage.promptTokens)} · out{' '}
                    {formatCompactTokens(entry.usage.outputTokens)} · think{' '}
                    {formatCompactTokens(entry.usage.thoughtsTokens)}
                    {entry.usage.cachedTokens > 0
                      ? ` · caché ${formatCompactTokens(entry.usage.cachedTokens)}`
                      : ''}
                  </p>
                )}

                {entry.detail && (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-[#969CA8] hover:text-[#D4A359] transition-colors cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>{isExpanded ? 'Ocultar diagnóstico' : 'Ver diagnóstico'}</span>
                    </button>
                    {isExpanded && (
                      <pre className="mt-2 p-2.5 rounded bg-[#0A0B0D] border border-[#22262E] text-[11px] font-mono text-[#C3C6CE] whitespace-pre-wrap leading-relaxed overflow-x-auto">
                        {entry.detail}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
