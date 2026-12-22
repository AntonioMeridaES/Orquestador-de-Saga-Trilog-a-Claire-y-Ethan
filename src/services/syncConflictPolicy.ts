import type { BookNumber, SagaState } from '../types/saga';

export type SyncSource = 'local' | 'remote';
export type SyncDecision = 'up_to_date' | 'push_local' | 'pull_remote' | 'conflict';

export interface SyncVersionMeta {
  revision: string;
  updatedAt: string;
  draftedChapters: number;
  validatedChapters: number;
  totalWords: number;
  source: SyncSource;
}

function normalizeUtcIso(candidate: unknown, fallback?: unknown): string {
  if (typeof candidate === 'string' && candidate.trim() && Number.isFinite(Date.parse(candidate))) {
    return new Date(candidate).toISOString();
  }
  if (typeof fallback === 'string' && fallback.trim() && Number.isFinite(Date.parse(fallback))) {
    return new Date(fallback).toISOString();
  }
  return new Date(0).toISOString();
}

function countPlainWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/**
 * Extracts lightweight L0/L1 version metadata without duplicating prose payloads.
 */
export function extractSyncMeta(
  state: Partial<SagaState> | null | undefined,
  revision: string,
  source: SyncSource,
  updatedAtOverride?: string
): SyncVersionMeta {
  let draftedChapters = 0;
  let validatedChapters = 0;
  let totalWords = 0;

  const books = state?.books;
  if (books && typeof books === 'object') {
    const bookKeys = new Set<string>([
      ...(['1', '2', '3'] as Array<`${BookNumber}`>),
      ...Object.keys(books),
    ]);
    for (const key of bookKeys) {
      const book = (books as Record<string, { chapters?: Array<{
        humanValidated?: boolean;
        versions?: { ES?: { text?: string; wordCount?: number } };
      }> } | undefined>)[key];
      if (!book || !Array.isArray(book.chapters)) continue;
      for (const ch of book.chapters) {
        if (!ch || typeof ch !== 'object') continue;
        if (ch.humanValidated) validatedChapters += 1;
        const es = ch.versions?.ES;
        const text = typeof es?.text === 'string' ? es.text : '';
        if (text.trim()) {
          draftedChapters += 1;
          const storedWords = Number(es?.wordCount);
          totalWords +=
            Number.isFinite(storedWords) && storedWords > 0
              ? Math.round(storedWords)
              : countPlainWords(text);
        }
      }
    }
  }

  return {
    revision: String(revision || ''),
    updatedAt: normalizeUtcIso(updatedAtOverride, state?.lastSavedAt),
    draftedChapters,
    validatedChapters,
    totalWords,
    source,
  };
}

/**
 * Decides the safest synchronization action without ever silently overwriting
 * diverged or more advanced remote work.
 */
export function decideSyncAction(
  local: SyncVersionMeta | null,
  remote: SyncVersionMeta | null,
  lastSyncedRevision: string | null
): SyncDecision {
  if (!local && !remote) return 'up_to_date';
  if (local && !remote) return 'push_local';
  if (!local && remote) return 'pull_remote';

  if (local!.revision === remote!.revision) {
    return 'up_to_date';
  }

  const localRegressesRemote =
    local!.validatedChapters < remote!.validatedChapters ||
    local!.draftedChapters < remote!.draftedChapters;

  const hasAnchor = typeof lastSyncedRevision === 'string' && lastSyncedRevision.length > 0;

  // Remote has not changed since last sync -> push local only if it does not regress progress
  if (hasAnchor && remote!.revision === lastSyncedRevision) {
    return localRegressesRemote ? 'conflict' : 'push_local';
  }

  // Local has not changed since last sync -> pull remote
  if (hasAnchor && local!.revision === lastSyncedRevision) {
    return 'pull_remote';
  }

  // Both diverged or there is no common base revision -> require explicit user choice
  return 'conflict';
}
