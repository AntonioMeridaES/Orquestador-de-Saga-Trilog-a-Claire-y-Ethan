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
      className="glass-card w-full xl:w-[360px] shrink-0 rounded-[24px] border border-white/80 flex flex-col xl:h-[calc(100vh-160px)] xl:sticky xl:top-5 overflow-hidden"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200/70 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#0f172a]">
            Registro de Agentes
          </h2>
          <p className="text-xs font-mono text-[#64748b] mt-0.5 tabular-nums">
            Orquestador local · {visibleLogs.length} eventos
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterBookOnly((v) => !v)}
            className={`px-2.5 py-1 text-[11px] font-semibold rounded-full border transition-colors whitespace-nowrap cursor-pointer ${
              filterBookOnly
                ? 'bg-[#0ea5e9] border-[#0ea5e9] text-white'
                : 'bg-white/75 border-white/80 text-[#475569] hover:text-[#0f172a]'
            }`}
          >
            Libro {activeBook}
          </button>
          <button
            type="button"
            onClick={onClearLogs}
            disabled={logs.length === 0 || isBusy}
            title="Limpiar registro"
            className="p-1.5 text-[#64748b] hover:text-[#0f172a] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {usageTotals.calls > 0 && (
        <div className="px-5 py-3 border-b border-slate-200/70 bg-white/45 text-[11px] text-[#475569] space-y-1">
          <p className="font-medium text-[#0f172a]">
            {usageTotals.calls} llamadas medidas · {formatCompactTokens(usageTotals.totalTokens)} tokens
          </p>
          <p>
            Entrada {formatCompactTokens(usageTotals.promptTokens)} · Salida {formatCompactTokens(usageTotals.outputTokens)} · Razonamiento {formatCompactTokens(usageTotals.thoughtsTokens)}
          </p>
          <p>
            Caché {formatCompactTokens(usageTotals.cachedTokens)} · Equivalencia de pago {formatEur(usageTotals.costEur, { approx: true })}
          </p>
        </div>
      )}

      {/* Live active execution banner (ONLY shown while actually executing) */}
      {isBusy && activeOperationLabel && (
        <div className="px-5 py-3.5 bg-[#0ea5e9]/10 border-b border-[#0ea5e9]/25 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Loader2 className="w-4 h-4 text-[#0ea5e9] animate-spin shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#0f172a] leading-snug">
                {activeOperationLabel}
              </p>
              <p className="text-[11px] font-mono text-[#475569] mt-1">
                Prefijo Biblia + Crónicas en cabecera (caché implícita)
              </p>
            </div>
          </div>
          {onStopOperation && (
            <button
              type="button"
              onClick={onStopOperation}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#ef4444] hover:bg-[#dc2626] rounded-full transition-colors shrink-0 cursor-pointer"
            >
              <Square className="w-3 h-3" aria-hidden="true" />
              <span>Detener</span>
            </button>
          )}
        </div>
      )}

      {/* Log Stream */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200/60">
        {visibleLogs.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-sm font-medium text-[#475569]">Sin ejecuciones registradas aún.</p>
            <p className="text-xs text-[#64748b] mt-1.5 leading-relaxed">
              Aquí aparecerá en vivo cada agente, su thinkingLevel, las iteraciones del doble filtro 2A/2B y las notas del Crítico QA.
            </p>
          </div>
        ) : (
          visibleLogs.map((entry) => {
            const isExpanded = expandedId === entry.id;
            const statusColor =
              entry.status === 'success'
                ? 'text-[#047857]'
                : entry.status === 'warning'
                  ? 'text-[#b45309]'
                  : entry.status === 'error'
                    ? 'text-[#b91c1c]'
                    : 'text-[#0284c7]';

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
              <div key={entry.id} className="px-5 py-3.5 hover:bg-white/55 transition-colors">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#64748b]">
                  <span className="truncate">
                    {timeShort} · L{entry.bookNumber} · {THINKING_LABEL[entry.thinkingLevel] || entry.thinkingLevel}
                  </span>
                  <span className={`font-semibold shrink-0 ${statusColor}`}>
                    {entry.scoreLabel || statusWord}
                  </span>
                </div>

                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <p className="text-xs font-semibold text-[#0f172a]">
                    {entry.agentName}
                    {entry.iteration ? (
                      <span className="font-mono font-normal text-[#64748b] ml-1.5 tabular-nums">
                        Iter. {entry.iteration}
                      </span>
                    ) : null}
                  </p>
                </div>

                <p className="text-xs text-[#475569] mt-1 leading-relaxed">{entry.message}</p>

                {entry.detail && (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-[#0ea5e9] hover:text-[#0284c7] transition-colors cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>{isExpanded ? 'Ocultar diagnóstico' : 'Ver diagnóstico'}</span>
                    </button>
                    {isExpanded && (
                      <pre className="mt-2 p-2.5 rounded-[14px] bg-white/80 border border-slate-200/80 text-[11px] font-mono text-[#0f172a] whitespace-pre-wrap leading-relaxed overflow-x-auto">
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
