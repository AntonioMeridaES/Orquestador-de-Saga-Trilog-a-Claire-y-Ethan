import type { BudgetConfig, TokenUsageStats } from '../types/saga';

/**
 * Official-tier Gemini API pricing converted to EUR (1 USD ≈ 0.92 EUR).
 * Output rates apply to BOTH candidate output tokens and hidden thinking tokens.
 */
export interface ModelPricingEurPerMillion {
  inputEurPer1M: number;
  cachedInputEurPer1M: number;
  outputEurPer1M: number;
}

export const MODEL_PRICING_EUR: Record<string, ModelPricingEurPerMillion> = {
  // Gemini 4 Hydrogen (Flash): $1.50/1M in · $0.075/1M cached · $7.50/1M out+think
  'gemini-4-hydrogen': {
    inputEurPer1M: 1.38,
    cachedInputEurPer1M: 0.069,
    outputEurPer1M: 6.9,
  },
  // Gemini 3.1 Flash-Lite: ~$0.25/1M in · ~$0.025/1M cached · ~$1.50/1M out+think
  'gemini-3.1-flash-lite': {
    inputEurPer1M: 0.23,
    cachedInputEurPer1M: 0.023,
    outputEurPer1M: 1.38,
  },
};

export const DEFAULT_MONTHLY_BUDGET_EUR = 8.99;

export function getModelPricing(model?: string): ModelPricingEurPerMillion {
  if (model && MODEL_PRICING_EUR[model]) {
    return MODEL_PRICING_EUR[model];
  }
  if (model && model.toLowerCase().includes('lite')) {
    return MODEL_PRICING_EUR['gemini-3.1-flash-lite'];
  }
  return MODEL_PRICING_EUR['gemini-4-hydrogen'];
}

/**
 * Paid-rate equivalent from measured tokens, using a fixed EUR conversion.
 * This is not a bill: free-tier usage may have no monetary charge.
 */
export function calculateUsageCostEur(usage?: TokenUsageStats | null): number {
  if (!usage) return 0;
  const pricing = getModelPricing(usage.model);
  const cached = Math.max(0, usage.cachedTokens || 0);
  const uncachedInput = Math.max(0, (usage.promptTokens || 0) - cached);
  const totalOutAndThink = Math.max(0, (usage.outputTokens || 0) + (usage.thoughtsTokens || 0));

  const cost =
    (uncachedInput / 1_000_000) * pricing.inputEurPer1M +
    (cached / 1_000_000) * pricing.cachedInputEurPer1M +
    (totalOutAndThink / 1_000_000) * pricing.outputEurPer1M;

  return Math.max(0, cost);
}

export function estimateTokensFromChars(charCount: number): number {
  return Math.max(0, Math.ceil(charCount / 3.8));
}

export interface EffectiveBudgetSummary {
  limitEur: number;
  initialSpentEur: number;
  trackedSpentEur: number;
  totalSpentEur: number;
  remainingEur: number;
  percentUsed: number;
}

export function getEffectiveBudget(
  budget?: BudgetConfig,
  defaultLimitEur = DEFAULT_MONTHLY_BUDGET_EUR
): EffectiveBudgetSummary {
  const limitEur =
    budget && Number.isFinite(budget.limitEur) && budget.limitEur >= 0
      ? budget.limitEur
      : defaultLimitEur;
  const initialSpentEur =
    budget && Number.isFinite(budget.initialSpentEur) && budget.initialSpentEur >= 0
      ? budget.initialSpentEur
      : 0;
  const trackedSpentEur =
    budget && Number.isFinite(budget.trackedSpentEur) && budget.trackedSpentEur >= 0
      ? budget.trackedSpentEur
      : 0;
  const totalSpentEur = initialSpentEur + trackedSpentEur;
  const remainingEur = Math.max(0, limitEur - totalSpentEur);
  const percentUsed = limitEur > 0 ? Math.min(100, (totalSpentEur / limitEur) * 100) : 100;

  return {
    limitEur,
    initialSpentEur,
    trackedSpentEur,
    totalSpentEur,
    remainingEur,
    percentUsed,
  };
}

export function formatEur(amount: number, opts?: { approx?: boolean }): string {
  const safe = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const prefix = opts?.approx ? '~' : '';
  if (safe > 0 && safe < 0.01) {
    return `${prefix}${safe.toLocaleString('es-ES', {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    })} €`;
  }
  return `${prefix}${safe.toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
}

export type CostActionType =
  | 'phase1-full'
  | 'phase1-resume'
  | 'phase1-feedback'
  | 'phase1-transcreate-one'
  | 'phase1-transcreate-all5'
  | 'phase2-draft-chapter'
  | 'phase2-audit-outline'
  | 'phase2-regenerate-feedback'
  | 'phase2-transcreate-one'
  | 'phase2-transcreate-all5'
  | 'phase2-critic-qa'
  | 'export-transcreate-missing'
  | 'export-bridge-chronicle'
  | 'phase3-frontmatter';

export interface CostEstimateContext {
  bibleChars?: number;
  chroniclesChars?: number;
  targetChapters?: number;
  remainingMiniBookBatches?: number;
  totalMiniBookBatches?: number;
  missingChapterCount?: number;
}

function callCostEur(
  model: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite',
  inputTokens: number,
  outputAndThinkTokens: number,
  cachedRatio = 0
): number {
  const p = MODEL_PRICING_EUR[model];
  const cached = inputTokens * Math.max(0, Math.min(0.9, cachedRatio));
  const uncached = Math.max(0, inputTokens - cached);
  return (
    (uncached / 1_000_000) * p.inputEurPer1M +
    (cached / 1_000_000) * p.cachedInputEurPer1M +
    (outputAndThinkTokens / 1_000_000) * p.outputEurPer1M
  );
}

/**
 * Estimates realistic EUR cost BEFORE launching any editorial action in ultra-economic mode.
 */
export function estimateActionCostEur(
  action: CostActionType,
  ctx: CostEstimateContext = {}
): number {
  const basePrefixTokens = Math.max(
    1800,
    estimateTokensFromChars((ctx.bibleChars ?? 9000) + (ctx.chroniclesChars ?? 0)) + 700
  );
  const chapters = Math.max(1, ctx.targetChapters ?? 44);
  const totalBatches = Math.max(1, ctx.totalMiniBookBatches ?? Math.ceil(chapters / 4));

  // Reusable atomic estimates (current ultra-economic mode)
  const escaletaCall = callCostEur('gemini-4-hydrogen', basePrefixTokens + 1400, 17500, 0);
  const unifiedAuditEscaleta = callCostEur('gemini-3.1-flash-lite', basePrefixTokens + 9500, 1500, 0);
  const miniBookBatchCall = callCostEur('gemini-4-hydrogen', basePrefixTokens + 1500, 4100, 0.35);
  const unifiedAuditFinal = callCostEur('gemini-3.1-flash-lite', basePrefixTokens + 7500, 1500, 0);
  const transcreateMiniBatch = callCostEur('gemini-3.1-flash-lite', basePrefixTokens + 3400, 3200, 0.3);

  // No assumed cache hits. Allow for the bounded continuity context and full manuscript reviews.
  const singleChapterDraft = callCostEur('gemini-4-hydrogen', basePrefixTokens + 6000, 6000, 0);
  const singleChapterFeedback = callCostEur('gemini-4-hydrogen', basePrefixTokens + 11000, 6000, 0);
  const singleChapterOutline = callCostEur('gemini-4-hydrogen', basePrefixTokens + 1400, 2200, 0.2);
  const singleChapterAudit = callCostEur('gemini-3.1-flash-lite', basePrefixTokens + 2200, 1100, 0);
  const singleChapterTranscreate = callCostEur('gemini-3.1-flash-lite', basePrefixTokens + 3600, 3400, 0.2);
  const singleChapterQA = callCostEur('gemini-3.1-flash-lite', basePrefixTokens + 3800, 1100, 0);
  const manuscriptReview = callCostEur('gemini-3.1-flash-lite', basePrefixTokens + 11000, 2000, 0);

  switch (action) {
    case 'phase1-full':
    case 'phase1-feedback':
      return escaletaCall + unifiedAuditEscaleta + miniBookBatchCall * totalBatches + unifiedAuditFinal;

    case 'phase1-resume': {
      const rem = Math.max(0, ctx.remainingMiniBookBatches ?? 0);
      if (rem === 0) {
        return unifiedAuditFinal;
      }
      return miniBookBatchCall * rem + unifiedAuditFinal;
    }

    case 'phase1-transcreate-one':
      return transcreateMiniBatch * totalBatches;

    case 'phase1-transcreate-all5':
      return transcreateMiniBatch * totalBatches * 5;

    case 'phase2-draft-chapter':
      return singleChapterDraft + manuscriptReview * 2;

    case 'phase2-audit-outline':
      return singleChapterOutline + singleChapterAudit;

    case 'phase2-regenerate-feedback':
      return singleChapterFeedback + manuscriptReview * 2;

    case 'phase2-transcreate-one':
      return singleChapterTranscreate;

    case 'phase2-transcreate-all5':
      return singleChapterTranscreate * 5;

    case 'phase2-critic-qa':
      return singleChapterQA;

    case 'export-transcreate-missing': {
      const missing = Math.max(1, ctx.missingChapterCount ?? 1);
      return singleChapterTranscreate * missing;
    }

    case 'export-bridge-chronicle':
      return callCostEur('gemini-4-hydrogen', basePrefixTokens + 11000, 5500, 0);

    case 'phase3-frontmatter':
      return callCostEur('gemini-4-hydrogen', basePrefixTokens + 1600, 2200, 0);

    default:
      return singleChapterDraft;
  }
}
