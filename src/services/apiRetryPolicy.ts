export const SERVICE_UNAVAILABLE_WAIT_SECONDS = 30;
export const SERVICE_UNAVAILABLE_MAX_RETRIES = 3;
export const WRITER_UNAVAILABLE_MAX_RETRIES = 3;
export const unavailableWaitSeconds = (attempt: number) => Math.min(120, SERVICE_UNAVAILABLE_WAIT_SECONDS * 2 ** (attempt - 1));

/** Only explicit provider overloads are safe to retry; a missing local key is also HTTP 503. */
export function isProviderUnavailable(status: number, data: {
  retryable503?: boolean; rawApiError?: string; error?: string;
}) {
  if (![500, 503].includes(status) || data.retryable503 === false) return false;
  if (data.retryable503 === true) return true;
  return [500, 503].includes(status) && /\bUNAVAILABLE\b|\b503\b.*(?:high demand|overload|temporarily|saturad)/i
    .test(data.rawApiError || data.error || '');
}
