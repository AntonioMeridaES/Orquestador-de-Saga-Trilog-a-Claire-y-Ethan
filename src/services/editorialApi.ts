import type {
  AuditReport,
  BookNumber,
  BookState,
  ChapterData,
  CriticQAReport,
  LanguageCode,
  POVCharacter,
  ParallelCharacterSeed,
  SagaState,
  TargetLanguageCode,
  TokenUsageStats,
  VolumeChronicle,
} from '../types/saga';

export const RPM_COOLDOWN_SECONDS = 25;
export const RATE_LIMIT_WAIT_SECONDS = 65;
export const RATE_LIMIT_MAX_RETRIES = 5;

export interface RateLimitRetryEvent {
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

  constructor(
    message: string,
    opts?: { quotaScope?: string; rawApiError?: string; isRateLimit429?: boolean }
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.quotaScope = opts?.quotaScope;
    this.rawApiError = opts?.rawApiError;
    this.isRateLimit429 = opts?.isRateLimit429;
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

  for (let remaining = total; remaining > 0; remaining--) {
    if (signal?.aborted) {
      throw new DOMException('Operación cancelada durante la pausa.', 'AbortError');
    }
    onTick?.(remaining);
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Operación cancelada durante la pausa.', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, 1000);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let retryCount = 0;

  while (true) {
    if (signal?.aborted) {
      throw new DOMException('Operación detenida por el usuario.', 'AbortError');
    }

    const res = await fetch(url, {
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

    if (isRateLimit429 && retryCount < RATE_LIMIT_MAX_RETRIES) {
      retryCount += 1;
      const waitSeconds = RATE_LIMIT_WAIT_SECONDS;

      try {
        await waitSecondsAbortable(waitSeconds, signal, (remainingSeconds) => {
          rateLimitListener?.({
            url,
            attempt: retryCount,
            maxRetries: RATE_LIMIT_MAX_RETRIES,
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
      if (isRateLimit429) {
        throw new ApiRequestError(
          `Error 429 [${quotaScope}] persistente tras ${RATE_LIMIT_MAX_RETRIES} reintentos automáticos de ${RATE_LIMIT_WAIT_SECONDS}s. Todo tu progreso guardado en localStorage sigue intacto. Detalle API: ${rawApiError}`,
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
  text: string;
  wordCount: number;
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
