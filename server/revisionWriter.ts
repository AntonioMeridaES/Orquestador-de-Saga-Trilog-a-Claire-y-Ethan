export const PRIMARY_WRITER = 'gemini-4-hydrogen';
export const REVISION_WRITER = 'gemini-3.1-flash-lite';

/** Failures of both writers must not cause the client to replay both requests again. */
export class RevisionFallbackFailure extends Error {
  suppressServiceRetry = true;
  providerModel = REVISION_WRITER;
  constructor(cause: unknown) {
    super(`Hydrogen y la alternativa de escritura no están disponibles. El progreso guardado se conserva. Detalle: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause });
    this.name = 'RevisionFallbackFailure';
  }
}

export async function writeWithRevisionFallback<T>(options: {
  hasDraft: boolean;
  allowFallback?: boolean;
  allowNewChapterFallback?: boolean;
  signal?: AbortSignal;
  generate(model: typeof PRIMARY_WRITER | typeof REVISION_WRITER): Promise<T>;
  isUnavailable(error: unknown): boolean;
  /** Reserve room for the alternative writer plus both mandatory fresh reviewers. */
  checkReviewQuota(): void;
}) {
  options.signal?.throwIfAborted();
  try {
    return { response: await options.generate(PRIMARY_WRITER), model: PRIMARY_WRITER, fallbackUsed: false };
  } catch (error) {
    if (options.allowFallback === false || (!options.hasDraft && !options.allowNewChapterFallback) || !options.isUnavailable(error)) throw error;
    options.signal?.throwIfAborted();
    options.checkReviewQuota();
    try {
      const response = await options.generate(REVISION_WRITER);
      return { response, model: REVISION_WRITER, fallbackUsed: true };
    } catch (alternativeError) {
      if (options.isUnavailable(alternativeError)) throw new RevisionFallbackFailure(alternativeError);
      throw alternativeError;
    }
  }
}
