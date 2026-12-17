import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { formatEur } from '../utils/costEstimator';

interface CostOkBadgeProps {
  estimatedEur: number;
  remainingEur: number;
  apiKeyReady?: boolean;
  /** Visual variant matching the parent button background */
  tone?: 'onGold' | 'onDark' | 'onGreen';
}

export const CostOkBadge: React.FC<CostOkBadgeProps> = ({
  estimatedEur,
  remainingEur,
  apiKeyReady = true,
  tone = 'onDark',
}) => {
  return null;
  const hasEnoughCredit = apiKeyReady && remainingEur >= estimatedEur;
  const priceText = formatEur(estimatedEur, { approx: true });

  if (!apiKeyReady) {
    return (
      <span
        title="No se detectó GEMINI_API_KEY activa en el servidor"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums bg-[#3A141C] text-[#FDA4AF] border border-[#7F1D32]"
      >
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>{priceText} · Sin clave</span>
      </span>
    );
  }

  if (hasEnoughCredit) {
    const cls =
      tone === 'onGold'
        ? 'bg-[#081F15] text-[#4ADE80] border border-[#155E3D]'
        : tone === 'onGreen'
          ? 'bg-[#062417] text-[#86EFAC] border border-[#14532D]'
          : 'bg-[#0E241A] text-[#34D399] border border-[#1F563D]';

    return (
      <span
        title={`Coste estimado: ${priceText} · Saldo disponible: ${formatEur(remainingEur)} (crédito suficiente)`}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums shrink-0 ${cls}`}
      >
        <span>{priceText}</span>
        <CheckCircle2 className="w-3 h-3 text-[#34D399] shrink-0" aria-hidden="true" />
        <span>OK</span>
      </span>
    );
  }

  const warnCls =
    tone === 'onGold' || tone === 'onGreen'
      ? 'bg-[#3B1318] text-[#FCA5A5] border border-[#881337]'
      : 'bg-[#2C1317] text-[#FDA4AF] border border-[#7F1D32]';

  return (
    <span
      title={`Coste estimado: ${priceText} · Saldo restante: ${formatEur(remainingEur)} (insuficiente según tu tope configurado)`}
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums shrink-0 ${warnCls}`}
    >
      <span>{priceText}</span>
      <AlertTriangle className="w-3 h-3 text-[#FB7185] shrink-0" aria-hidden="true" />
      <span>Saldo bajo</span>
    </span>
  );
};
