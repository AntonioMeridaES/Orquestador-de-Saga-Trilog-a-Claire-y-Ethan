import type {
  AuditReport,
  BookNumber,
  BookState,
  ChapterData,
  CriticQAReport,
  GlobalContinuityReport,
  LanguageCode,
  LiteralEditVerification,
  POVCharacter,
  ParallelCharacterSeed,
  SagaState,
  TargetLanguageCode,
  TokenUsageStats,
  VolumeChronicle,
} from '../types/saga';
import type { GlobalBatchRequest } from './globalContinuity';
import { isProviderUnavailable, SERVICE_UNAVAILABLE_MAX_RETRIES, WRITER_UNAVAILABLE_MAX_RETRIES, unavailableWaitSeconds } from './apiRetryPolicy';
import { apiFetch } from './remoteAuth';

export const RPM_COOLDOWN_SECONDS = 25;
export const RATE_LIMIT_WAIT_SECONDS = 65;
export const RATE_LIMIT_MAX_RETRIES = 5;
export const CHAPTER_RATE_LIMIT_MAX_RETRIES = 2;

export interface RateLimitRetryEvent {
  statusCode?: 429 | 503;
  model?: string;
  url: string;
  attempt: number;
  maxRetries: number;
  totalWaitSeconds: number;
  remainingSeconds: number;
  quotaScope: string;
  rawApiError: string;
}

export class ApiRequestError extends Error {
  quotaScope?: string;
  rawApiError?: string;
  isRateLimit429?: boolean;
  isUnavailable503?: boolean;

  constructor(
    message: string,
    opts?: { quotaScope?: string; rawApiError?: string; isRateLimit429?: boolean; isUnavailable503?: boolean }
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.quotaScope = opts?.quotaScope;
    this.rawApiError = opts?.rawApiError;
    this.isRateLimit429 = opts?.isRateLimit429;
    this.isUnavailable503 = opts?.isUnavailable503;
  }
}

function classifyClientQuotaScope(raw: string): string {
  if (/per_?day|PerDay|\bRPD\b|daily|RequestsPerDay|TokensPerDay|GenerateRequestsPerDay/i.test(raw)) {
    return 'RPD (Límite diario)';
  }
  if (/tokens_?per_?minute|TokensPerMinute|\bTPM\b|InputTokensPerMinute|input_?token/i.test(raw)) {
    return 'TPM (Tokens por minuto)';
  }
  if (/requests_?per_?minute|RequestsPerMinute|\bRPM\b|GenerateRequestsPerMinute/i.test(raw)) {
    return 'RPM (Peticiones por minuto)';
  }
  return 'RPM/TPM (Límite por minuto)';
}

type RateLimitListener = (event: RateLimitRetryEvent | null) => void;
let rateLimitListener: RateLimitListener | null = null;

export function setRateLimitListener(listener: RateLimitListener | null): void {
  rateLimitListener = listener;
}

export async function waitSecondsAbortable(
  seconds: number,
  signal?: AbortSignal,
  onTick?: (remainingSeconds: number) => void
): Promise<void> {
  const total = Math.max(0, Math.ceil(seconds));
  if (total === 0) return;

  const deadline = Date.now() + total * 1000;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException('Operación cancelada durante la pausa.', 'AbortError');
    const remaining = Math.ceil((deadline - Date.now()) / 1000);
    onTick?.(remaining);
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Operación cancelada durante la pausa.', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, Math.min(1000, Math.max(0, deadline - Date.now())));
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  signal?.throwIfAborted();
  onTick?.(0);
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let retryCount = 0;
  let unavailableRetries = 0;
  const unavailableLimit = url === '/api/agents/write-chapter' ? WRITER_UNAVAILABLE_MAX_RETRIES : SERVICE_UNAVAILABLE_MAX_RETRIES;
  const maxRetries = Math.max(
    unavailableLimit,
    url === '/api/agents/write-chapter'
      ? WRITER_UNAVAILABLE_MAX_RETRIES
      : ['/api/agents/review-manuscript', '/api/agents/global-continuity'].includes(url)
      ? CHAPTER_RATE_LIMIT_MAX_RETRIES
      : RATE_LIMIT_MAX_RETRIES
  );

  while (true) {
    if (signal?.aborted) {
      throw new DOMException('Operación detenida por el usuario.', 'AbortError');
    }

    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });

    const data = await res.json().catch(() => ({}));
    const errorMsg = typeof data?.error === 'string' ? data.error : '';
    const rawApiError =
      typeof data?.rawApiError === 'string' && data.rawApiError.trim()
        ? data.rawApiError.trim()
        : errorMsg || `HTTP ${res.status} ${res.statusText}`;

    const isRateLimit429 =
      res.status === 429 ||
      Boolean(data?.retryable429) ||
      errorMsg.includes('429') ||
      errorMsg.includes('RESOURCE_EXHAUSTED') ||
      rawApiError.includes('429') ||
      rawApiError.includes('RESOURCE_EXHAUSTED');

    const quotaScope =
      typeof data?.quotaScope === 'string' && data.quotaScope.trim()
        ? data.quotaScope.trim()
        : classifyClientQuotaScope(rawApiError);

    const dailyQuotaExhausted = quotaScope.startsWith('RPD');
    const unavailable = !res.ok && isProviderUnavailable(res.status, data);
    if (unavailable && unavailableRetries < unavailableLimit && retryCount < maxRetries) {
      unavailableRetries++;
      retryCount++;
      // Same operation/model, bounded exponential delay; the SDK itself makes one attempt.
      const requestedWait = Number(data.retryAfterSeconds || res.headers.get('Retry-After'));
      const waitSeconds = Math.max(unavailableWaitSeconds(unavailableRetries),
        Number.isFinite(requestedWait) && requestedWait > 0 ? Math.min(120, Math.ceil(requestedWait)) : 0);
      try {
        await waitSecondsAbortable(waitSeconds, signal, remainingSeconds => {
          rateLimitListener?.({ url, statusCode: 503, model: typeof data.model === 'string' ? data.model : undefined, attempt: unavailableRetries,
            maxRetries: unavailableLimit, totalWaitSeconds: waitSeconds, remainingSeconds,
            quotaScope: 'Saturación temporal de Gemini', rawApiError });
        });
      } finally { rateLimitListener?.(null); }
      continue;
    }
    if (isRateLimit429 && !dailyQuotaExhausted && retryCount < maxRetries) {
      retryCount += 1;
      const waitSeconds = RATE_LIMIT_WAIT_SECONDS;

      try {
        await waitSecondsAbortable(waitSeconds, signal, (remainingSeconds) => {
          rateLimitListener?.({
            url,
            statusCode: 429,
            model: typeof data.model === 'string' ? data.model : undefined,
            attempt: retryCount,
            maxRetries,
            totalWaitSeconds: waitSeconds,
            remainingSeconds,
            quotaScope,
            rawApiError,
          });
        });
      } finally {
        rateLimitListener?.(null);
      }

      continue;
    }

    if (!res.ok) {
      if (unavailable) {
        throw new ApiRequestError(
          `Gemini${data.model ? ` (${data.model})` : ''} sigue temporalmente saturado (503)${unavailableRetries ? ` tras ${unavailableRetries} reintento${unavailableRetries === 1 ? '' : 's'} con el mismo modelo` : ''}. ` +
          'Se detiene para proteger la cuota. El trabajo guardado se conserva; pulsa «Reanudar» más tarde para continuar desde el paso pendiente.',
          { rawApiError, isUnavailable503: true });
      }
      if (isRateLimit429) {
        throw new ApiRequestError(
          dailyQuotaExhausted
            ? `Cuota diaria agotada. Se detiene sin reintentos; el borrador y las revisiones completadas quedan guardados. Detalle API: ${rawApiError}`
            : `Error 429 [${quotaScope}] tras ${retryCount} reintentos. El progreso guardado sigue intacto. Detalle API: ${rawApiError}`,
          { quotaScope, rawApiError, isRateLimit429: true }
        );
      }
      throw new ApiRequestError(errorMsg || `Error del servidor (${res.status}) en ${url}`, {
        rawApiError,
      });
    }

    return data as T;
  }
}

export function getPriorChronicles(state: SagaState, bookNumber: BookNumber): VolumeChronicle[] {
  const list: VolumeChronicle[] = [];
  for (const num of [1, 2, 3] as BookNumber[]) {
    if (num < bookNumber && state.chronicles[num]) {
      list.push(state.chronicles[num]!);
    }
  }
  return list;
}

/**
 * Drastic TPM reduction: returns ONLY a brief closing summary of the immediately
 * preceding chapter (chapterNumber - 1). Never resends all previous chapters.
 */
export function buildPriorChaptersSummary(book: BookState, upToChapterNumber?: number): string {
  if (!upToChapterNumber || upToChapterNumber <= 1) return '';
  const prev = book.chapters.find((ch) => ch.number === upToChapterNumber - 1);
  if (!prev) return '';

  const esVersion = prev.versions.ES?.text?.trim();
  const miniEs = prev.miniBookExcerpts?.ES?.trim();

  const closingSnippet = esVersion
    ? esVersion.slice(-260).replace(/\s+/g, ' ').trim()
    : miniEs
      ? miniEs.slice(-240).replace(/\s+/g, ' ').trim()
      : prev.synopsis.slice(0, 220).replace(/\s+/g, ' ').trim();

  return `Cierre breve del Cap. ${prev.number} [${prev.pov}] "${prev.title}" (${prev.timePlane}): ${closingSnippet}`;
}

export function buildBookDigestForChronicle(book: BookState): string {
  const lines: string[] = [];
  if (book.miniBookOverviewEs) {
    lines.push('### PANORAMA DEL MINI-LIBRO APROBADO (ES)\n' + book.miniBookOverviewEs);
  }
  lines.push('\n### CAPÍTULOS DEL VOLUMEN (44 CAPÍTULOS)');
  for (const ch of book.chapters) {
    const es = ch.versions.ES;
    const miniEs = ch.miniBookExcerpts?.ES;
    const parallelLine = ch.parallelCharacterNote
      ? `\nPersonaje paralelo / Easter Egg: ${ch.parallelCharacterNote}`
      : '';
    if (es) {
      lines.push(
        `\n#### Capítulo ${ch.number}: ${ch.title} (POV: ${ch.pov}, ${es.wordCount} palabras)\nSinopsis: ${ch.synopsis}\nMicrohistoria: ${ch.microStory}\nPista: ${ch.foreshadowingSeed}${parallelLine}\nApertura y cierre del texto maestro:\n${es.text.slice(0, 550)}\n[...]\n${es.text.slice(-550)}`
      );
    } else if (miniEs) {
      lines.push(
        `\n#### Capítulo ${ch.number}: ${ch.title} (POV: ${ch.pov}, Mini-Libro)${parallelLine}\nSinopsis: ${ch.synopsis} | Microhistoria: ${ch.microStory} | Pista: ${ch.foreshadowingSeed}\nExtracto Mini-Libro: ${miniEs.slice(0, 480)}...`
      );
    } else {
      lines.push(
        `\n#### Capítulo ${ch.number}: ${ch.title} (POV: ${ch.pov}, Escaleta)\nSinopsis: ${ch.synopsis} | Microhistoria: ${ch.microStory} | Pista: ${ch.foreshadowingSeed}${parallelLine}`
      );
    }
  }
  return lines.join('\n');
}

export interface EscaletaResponse {
  miniBookOverviewEs: string;
  totalChapters: number;
  chapters: Array<{
    number: number;
    title: string;
    pov: POVCharacter;
    targetWords: number;
    timePlane: string;
    synopsis: string;
    microStory: string;
    foreshadowingSeed: string;
    parallelCharacterNote?: string;
  }>;
  parallelSeeds: ParallelCharacterSeed[];
  usage?: TokenUsageStats;
}

export interface MiniBookBatchResponse {
  excerpts: Array<{
    chapterNumber: number;
    proseExcerpt: string;
    wordCount: number;
  }>;
  usage?: TokenUsageStats;
}

export interface DoubleAuditResponse {
  agent2A: AuditReport;
  agent2B: AuditReport;
  bothCertified: boolean;
  usage?: TokenUsageStats;
}

export interface ChapterOutlineResponse {
  title: string;
  pov: POVCharacter;
  outline: string;
  microStory: string;
  foreshadowingSeed: string;
  parallelCharacterNote?: string;
  parallelSeed?: ParallelCharacterSeed | null;
  usage?: TokenUsageStats;
}

export interface WriteChapterResponse {
  writerFallback?: string;
  text: string;
  wordCount: number;
  incomplete?: boolean;
  usage?: TokenUsageStats;
}

export interface ManuscriptReviewResponse {
  report: AuditReport;
  continuitySummary?: string;
  usage?: TokenUsageStats;
}

export interface TranscreateResponse {
  text: string;
  wordCount: number;
  translatedTitle?: string;
  usage?: TokenUsageStats;
}

export interface AssembleFrontmatterResponse {
  tagline: string;
  dedication: string;
  prologue: string;
  epilogue: string;
  authorNote: string;
  usage?: TokenUsageStats;
}

export type CriticQAResponse = CriticQAReport & {
  usage?: TokenUsageStats;
};

export type BridgeChronicleResponse = VolumeChronicle & {
  usage?: TokenUsageStats;
};

export const editorialApi = {
  reviewGlobalContinuity(params: GlobalBatchRequest, signal?: AbortSignal) {
    return postJson<{ valid: boolean; report?: GlobalContinuityReport; error?: string; usage?: TokenUsageStats }>(
      '/api/agents/global-continuity', params, signal);
  },
  reviewManuscript(params: {
    universeId?: string;
    bible: string;
    chronicles: VolumeChronicle[];
    bookNumber: BookNumber;
    bookTitle: string;
    chapterNumber: number;
    chapterTitle: string;
    pov: POVCharacter;
    reviewer: '2A' | '2B';
    chapterText: string;
    continuityContext: string;
    editorNotes: string;
    chapterFeedback: string;
    literalVerification?: LiteralEditVerification;
  }, signal?: AbortSignal) {
    return postJson<ManuscriptReviewResponse>('/api/agents/review-manuscript', params, signal);
  },
  architectEscaleta(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      targetChapterCount: number;
      previousEscaleta?: unknown;
      auditFeedback?: { agent2A?: AuditReport; agent2B?: AuditReport };
      editorNotes?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<EscaletaResponse>('/api/agents/architect-escaleta', params, signal);
  },

  minibookBatch(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      chaptersBatch: Array<{
        number: number;
        title: string;
        pov: POVCharacter;
        timePlane: string;
        synopsis: string;
        microStory: string;
        foreshadowingSeed: string;
        parallelCharacterNote?: string;
      }>;
      previousBatchTail?: string;
      batchIndex: number;
      totalBatches: number;
      revisionNotes?: string;
      editorNotes?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<MiniBookBatchResponse>('/api/agents/minibook-batch', params, signal);
  },

  transcreateMiniBookBatch(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      targetLang: TargetLanguageCode;
      chaptersBatch: Array<{
        number: number;
        title: string;
        pov: POVCharacter;
        sourceEsExcerpt: string;
      }>;
      batchIndex: number;
      totalBatches: number;
      editorNotes?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<MiniBookBatchResponse>('/api/agents/transcreate-minibook-batch', params, signal);
  },

  audit2A2B(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      targetType: 'escaleta' | 'minibook-dossier' | 'chapter-outline' | 'chapter-manuscript';
      priorChaptersSummary: string;
      subjectContent: string;
      chapterMeta?: { number: number; title: string; pov: POVCharacter };
      iteration: number;
      editorNotes?: string;
      chapterFeedback?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<DoubleAuditResponse>('/api/agents/audit-2a-2b', params, signal);
  },

  architectChapter(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      priorChaptersSummary: string;
      escaletaEntry: Pick<
        ChapterData,
        | 'number'
        | 'title'
        | 'pov'
        | 'targetWords'
        | 'timePlane'
        | 'synopsis'
        | 'microStory'
        | 'foreshadowingSeed'
        | 'parallelCharacterNote'
      >;
      previousOutline?: string;
      auditFeedback?: { agent2A?: AuditReport; agent2B?: AuditReport };
      editorNotes?: string;
      chapterFeedback?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<ChapterOutlineResponse>('/api/agents/architect-chapter', params, signal);
  },

  writeChapterEs(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      priorChaptersSummary: string;
      chapter: {
        number: number;
        title: string;
        pov: POVCharacter;
        targetWords: number;
        timePlane: string;
        outline?: string;
        synopsis?: string;
        audit2AScore?: number;
        audit2BScore?: number;
      };
      criticNotes?: string;
      editorNotes?: string;
      chapterFeedback?: string;
      previousChapterText?: string;
      isEditorRevision?: boolean;
      continuityContext?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<WriteChapterResponse>('/api/agents/write-chapter', params, signal);
  },

  transcreate(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      targetLang: TargetLanguageCode;
      contentType: 'mini-book' | 'chapter';
      sourceEsText: string;
      chapterTitle?: string;
      pov?: POVCharacter;
      criticNotes?: string;
      editorNotes?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<TranscreateResponse>('/api/agents/transcreate', params, signal);
  },

  criticQA(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      language: LanguageCode;
      chapterNumber: number;
      chapterTitle: string;
      pov: POVCharacter;
      chapterText: string;
      sourceEsText?: string;
      editorNotes?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<CriticQAResponse>('/api/agents/critic-qa', params, signal);
  },

  bridgeChronicle(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      sharedUniverseSeeds: ParallelCharacterSeed[];
      bookNumber: BookNumber;
      bookTitle: string;
      nextBookTitle?: string;
      bookContentDigest: string;
      editorNotes?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<BridgeChronicleResponse>('/api/agents/bridge-chronicle', params, signal);
  },

  assembleFrontmatter(
    params: {
      bible: string;
      chronicles: VolumeChronicle[];
      bookNumber: BookNumber;
      bookTitle: string;
      bookSubtitle: string;
      chapterTitles: string[];
      editorNotes?: string;
    },
    signal?: AbortSignal
  ) {
    return postJson<AssembleFrontmatterResponse>('/api/agents/assemble-frontmatter', params, signal);
  },
};
