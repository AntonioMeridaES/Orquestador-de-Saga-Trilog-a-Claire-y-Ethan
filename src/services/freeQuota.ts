export const FREE_MODEL_LIMITS = {
  'gemini-4-hydrogen': { label: 'Gemini 4 Hydrogen', role: 'Escritura y cambios narrativos', rpm: 5, tpm: 250000, rpd: 20 },
  'gemini-3.1-flash-lite': { label: 'Gemini 3.1 Flash-Lite', role: 'Revisores 2A/2B y transcreaciones', rpm: 15, tpm: 250000, rpd: 500 },
} as const;
export type FreeModel = keyof typeof FREE_MODEL_LIMITS;
export const QUOTA_SOURCE = 'Límites de tu captura de AI Studio del 04/12/2026';
export const QUOTA_TIMEZONE = 'America/Los_Angeles';

export interface QuotaObservation {
  id: string;
  model: string;
  startedAt: string;
  estimatedInputTokens: number;
  promptTokens?: number;
  outputTokens?: number;
  thoughtsTokens?: number;
  totalTokens?: number;
  failed?: boolean;
  dailyBlocked?: boolean;
}
const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: QUOTA_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
export function quotaDay(time: number): string {
  const parts = formatter.formatToParts(time);
  const part = (key: string) => parts.find(p => p.type === key)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function nextQuotaReset(time: number): number {
  const today = quotaDay(time);
  let low = Math.floor(time), high = low + 27 * 3600000;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (quotaDay(mid) === today) low = mid; else high = mid;
  }
  return high;
}
export function modelPauseSeconds(model: FreeModel): number {
  return Math.ceil(60 / FREE_MODEL_LIMITS[model].rpm) + 1;
}
export function buildQuotaSnapshot(observations: QuotaObservation[], now = Date.now()) {
  const day = quotaDay(now);
  return {
    source: QUOTA_SOURCE, timezone: QUOTA_TIMEZONE, day, generatedAt: new Date(now).toISOString(),
    resetsAt: new Date(nextQuotaReset(now)).toISOString(), localOnly: true as const,
    models: (Object.keys(FREE_MODEL_LIMITS) as FreeModel[]).map(model => {
      const limits = FREE_MODEL_LIMITS[model];
      const all = observations.filter(o => o.model === model && Date.parse(o.startedAt) <= now);
      const today = all.filter(o => quotaDay(Date.parse(o.startedAt)) === day);
      const minute = all.filter(o => Date.parse(o.startedAt) > now - 60000);
      const latestStart = all.reduce((n, o) => Math.max(n, Date.parse(o.startedAt)), 0);
      const dailyBlocked = today.some(o => o.dailyBlocked);
      return {
        model, ...limits, requestsToday: today.length,
        remainingToday: dailyBlocked ? 0 : Math.max(0, limits.rpd - today.length), dailyBlocked,
        failedToday: today.filter(o => o.failed).length,
        promptTokensToday: today.reduce((n, o) => n + (o.promptTokens || 0), 0),
        totalTokensToday: today.reduce((n, o) => n + (o.totalTokens || 0), 0),
        requestsLastMinute: minute.length,
        inputTokensLastMinute: minute.reduce((n, o) => n + (o.promptTokens ?? o.estimatedInputTokens), 0),
        pauseSeconds: modelPauseSeconds(model),
        nextRequestAt: new Date(Math.max(now, latestStart + modelPauseSeconds(model) * 1000)).toISOString(),
      };
    }),
  };
}
export type FreeQuotaSnapshot = ReturnType<typeof buildQuotaSnapshot> & {
  fallbackConfigured?: boolean;
  fallbackActive?: boolean;
  fallbackModels?: string[];
};
export type QuotaPlan = Partial<Record<FreeModel, number>>;
export function isUsingPaidFallback(
  quota: FreeQuotaSnapshot | null | undefined,
  plan: QuotaPlan
): boolean {
  if (!quota?.fallbackConfigured) return false;
  const localAllowed = checkQuotaPlan(quota, plan).allowed;
  if (!localAllowed) return true;
  const triggered = quota.fallbackModels || [];
  return (Object.keys(plan) as FreeModel[]).some(
    (model) => (plan[model] || 0) > 0 && triggered.includes(model)
  );
}
export function checkQuotaPlan(snapshot: FreeQuotaSnapshot, plan: QuotaPlan) {
  const shortages = snapshot.models.filter(m => (plan[m.model] || 0) > m.remainingToday)
    .map(m => `${m.label}: necesitas ${plan[m.model]}, quedan ${m.remainingToday} peticiones registradas disponibles.`);
  return { allowed: shortages.length === 0, shortages };
}

/** Includes every remaining step and the optional correction round, without charging cached steps. */
export function remainingChapterPlan(run: {
  mode?: string; round: number; calls: Array<{ step: string; round: number }>;
  reviewerA?: unknown; reviewerB?: unknown;
}, maxRounds: number): QuotaPlan {
  let writes = 0, reviews = 0;
  const usable = (report: unknown) => {
    const r = report as { score?: number; corrections?: unknown[] } | undefined;
    return r && typeof r.score === 'number' && Array.isArray(r.corrections) && (r.score === 10 || r.corrections.length > 0);
  };
  const last = run.mode === 'literal' || run.mode === 'review' ? 1 : Math.max(run.round, maxRounds);
  for (let round = run.round; round <= last; round++) {
    if (round !== run.round || !run.calls.some(c => c.round === round && ['write', 'local-edit'].includes(c.step))) writes++;
    reviews += round === run.round ? Number(!usable(run.reviewerA)) + Number(!usable(run.reviewerB)) : 2;
  }
  return { 'gemini-4-hydrogen': writes, 'gemini-3.1-flash-lite': reviews };
}
