import { SERVICE_UNAVAILABLE_WAIT_SECONDS } from '../src/services/apiRetryPolicy';

export interface ProviderFailure {
  rawApiError: string;
  model?: string;
  status: number;
  message: string;
  retryable429?: boolean;
  retryable503?: boolean;
  retryAfterSeconds?: number;
  quotaScope?: string;
}
export function formatProviderFailure(raw: string, model?: string): ProviderFailure {
  const common = { rawApiError: raw, model };
  if (raw.includes('GEMINI_API_KEY')) return { ...common, status: 500, message: raw };
  if (/PERMISSION_DENIED|403|API_KEY_INVALID/.test(raw)) return {
    ...common, status: 403, message: 'Error de autenticación con Gemini API. Verifica la clave configurada en el servidor.',
  };
  if (/RESOURCE_EXHAUSTED|429/.test(raw)) {
    const quotaScope = /per_?day|PerDay|\bRPD\b|daily|RequestsPerDay|TokensPerDay|GenerateRequestsPerDay/i.test(raw)
      ? 'RPD (Límite diario)' : /tokens_?per_?minute|TokensPerMinute|\bTPM\b|InputTokensPerMinute|input_?token/i.test(raw)
        ? 'TPM (Tokens por minuto)' : 'RPM/TPM (Límite por minuto)';
    return { ...common, status: 429, retryable429: true, quotaScope, message: `Error 429 [${quotaScope}]: ${raw}` };
  }
  if (/\b503\b|\bUNAVAILABLE\b/.test(raw)) return {
    ...common, status: 503, retryable503: true, retryAfterSeconds: SERVICE_UNAVAILABLE_WAIT_SECONDS,
    message: `Gemini${model ? ` (${model})` : ''} está temporalmente saturado (503). El progreso guardado se conserva.`,
  };
  return { ...common, status: 500, message: `Error en Gemini API${model ? ` (${model})` : ''}: ${raw}` };
}
