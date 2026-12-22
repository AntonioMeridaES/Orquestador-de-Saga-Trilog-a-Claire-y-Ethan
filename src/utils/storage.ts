import { createInitialSagaState } from '../data/defaultBible';
import type {
  BookAssemblyData,
  BookNumber,
  BookState,
  ChapterData,
  EditorFeedbackRecord,
  LanguageCode,
  ParallelCharacterSeed,
  SagaState,
  VolumeChronicle,
} from '../types/saga';

const STORAGE_KEY = 'orquestador_saga_claire_y_ethan_v1';
const LEGACY_KEYS = ['orquestador_saga_valeria_marcos_v1'];
export const MINIBOOK_BATCH_SIZE = 4;

/**
 * Purges ONLY old legacy project keys (never touches or wipes STORAGE_KEY).
 */
export function purgeLegacyLocalStorage(): void {
  try {
    for (const oldKey of LEGACY_KEYS) {
      localStorage.removeItem(oldKey);
    }

    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || k === STORAGE_KEY) continue;
      if (k.toLowerCase().includes('valeria') || k.toLowerCase().includes('marcos')) {
        keysToRemove.push(k);
      }
    }

    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore restricted storage environments
  }
}

function normalizeChronicles(
  raw: Partial<Record<BookNumber, VolumeChronicle>> | undefined
): Partial<Record<BookNumber, VolumeChronicle>> {
  const result: Partial<Record<BookNumber, VolumeChronicle>> = {};
  if (!raw) return result;
  for (const num of [1, 2, 3] as BookNumber[]) {
    const item = raw[num];
    if (item) {
      result[num] = {
        ...item,
        mayaAgeEnd: item.mayaAgeEnd || '',
        ethanHannahStatus: item.ethanHannahStatus || '',
        openThreads: Array.isArray(item.openThreads) ? item.openThreads : [],
        parallelCharactersIndex: Array.isArray(item.parallelCharactersIndex)
          ? item.parallelCharactersIndex
          : [],
      };
    }
  }
  return result;
}

function storageKeyForUniverse(universeId = 'claire-y-ethan'): string {
  return universeId === 'claire-y-ethan' ? STORAGE_KEY : `${STORAGE_KEY}__${universeId}`;
}

export function loadSagaState(universeId = 'claire-y-ethan'): SagaState {
  purgeLegacyLocalStorage();
  try {
    const raw = localStorage.getItem(storageKeyForUniverse(universeId));
    if (!raw) return createInitialSagaState();
    const parsed = JSON.parse(raw) as Partial<SagaState>;
    const initial = createInitialSagaState();
    const activeBookNum = Number(parsed.activeBook);
    const activeBook: BookNumber =
      activeBookNum === 1 || activeBookNum === 2 || activeBookNum === 3 ? activeBookNum : 1;

    return {
      ...initial,
      ...parsed,
      activeBook,
      books: {
        1: {
          ...initial.books[1],
          ...(parsed.books?.[1] || {}),
          chapters: Array.isArray(parsed.books?.[1]?.chapters) ? parsed.books![1]!.chapters : [],
          title: parsed.books?.[1]?.title?.trim() || initial.books[1].title,
          subtitle:
            parsed.books?.[1]?.subtitle !== undefined
              ? parsed.books[1]!.subtitle
              : initial.books[1].subtitle,
        },
        2: {
          ...initial.books[2],
          ...(parsed.books?.[2] || {}),
          chapters: Array.isArray(parsed.books?.[2]?.chapters) ? parsed.books![2]!.chapters : [],
          title: parsed.books?.[2]?.title?.trim() || initial.books[2].title,
          subtitle:
            parsed.books?.[2]?.subtitle !== undefined
              ? parsed.books[2]!.subtitle
              : initial.books[2].subtitle,
        },
        3: {
          ...initial.books[3],
          ...(parsed.books?.[3] || {}),
          chapters: Array.isArray(parsed.books?.[3]?.chapters) ? parsed.books![3]!.chapters : [],
          title: parsed.books?.[3]?.title?.trim() || initial.books[3].title,
          subtitle:
            parsed.books?.[3]?.subtitle !== undefined
              ? parsed.books[3]!.subtitle
              : initial.books[3].subtitle,
        },
      },
      chronicles: normalizeChronicles(parsed.chronicles),
      sharedUniverseSeeds: Array.isArray(parsed.sharedUniverseSeeds)
        ? parsed.sharedUniverseSeeds
        : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 250) : [],
      editorNotes: typeof parsed.editorNotes === 'string' ? parsed.editorNotes : '',
      feedbackHistory: Array.isArray(parsed.feedbackHistory) ? parsed.feedbackHistory : [],
    };
  } catch {
    return createInitialSagaState();
  }
}

export function saveSagaState(state: SagaState, universeId = 'claire-y-ethan'): void {
  const key = storageKeyForUniverse(universeId);
  try {
    const trimmed: SagaState = {
      ...state,
      logs: state.logs.slice(0, 250),
      lastSavedAt: new Date().toISOString(),
    };
    localStorage.setItem(key, JSON.stringify(trimmed));
  } catch {
    try {
      const compact: SagaState = {
        ...state,
        logs: state.logs.slice(0, 60),
        lastSavedAt: new Date().toISOString(),
      };
      localStorage.setItem(key, JSON.stringify(compact));
    } catch {
      // Ignore storage quota error; user can export JSON backup
    }
  }
}

export function countWords(text: string): number {
  const trimmed = (text || '').trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function assembleMiniBookMarkdown(
  bookTitle: string,
  bookNumber: BookNumber,
  chapters: ChapterData[],
  lang: LanguageCode,
  overviewEs?: string
): string {
  const sorted = [...chapters].sort((a, b) => a.number - b.number);
  const withExcerpts = sorted.filter((c) => Boolean(c.miniBookExcerpts?.[lang]?.trim()));
  if (withExcerpts.length === 0) return '';

  const parts: string[] = [
    `# Mini-Libro — Libro ${bookNumber}: ${bookTitle}`,
    `*Trilogía «Claire y Ethan» · Edición ${lang} · ${withExcerpts.length} capítulos (~2 páginas narrativas por capítulo)*`,
    '',
  ];

  if (lang === 'ES' && overviewEs?.trim()) {
    parts.push(overviewEs.trim(), '', '---', '');
  }

  for (const ch of withExcerpts) {
    const excerpt = (ch.miniBookExcerpts?.[lang] || '').trim();
    parts.push(`## Capítulo ${ch.number}: ${ch.title}`);
    parts.push(`*POV exclusivo: ${ch.pov} · ${ch.timePlane} · ${countWords(excerpt)} palabras*`);
    parts.push('');
    parts.push(excerpt);
    parts.push('', '---', '');
  }

  return parts.join('\n').trim();
}

export function getMiniBookExcerptStats(book: BookState, lang: LanguageCode = 'ES'): {
  completed: number;
  total: number;
  totalWords: number;
  isComplete: boolean;
} {
  const total = book.chapters.length;
  let completed = 0;
  let totalWords = 0;
  for (const ch of book.chapters) {
    const text = ch.miniBookExcerpts?.[lang]?.trim();
    if (text) {
      completed += 1;
      totalWords += countWords(text);
    }
  }
  return {
    completed,
    total,
    totalWords,
    isComplete: total > 0 && completed === total,
  };
}

export interface BookPhase1ProgressSummary {
  totalChapters: number;
  savedChapters: number;
  remainingChapters: number;
  totalBatches: number;
  completedBatches: number;
  nextBatchNumber: number | null;
  firstMissingChapter: number | null;
  hasEscaleta: boolean;
  isEscaletaCertified10: boolean;
  hasPartialMiniBook: boolean;
  canResumeMiniBook: boolean;
  isAllMiniBookComplete: boolean;
}

export function analyzeBookPhase1Progress(
  book: BookState,
  batchSize = MINIBOOK_BATCH_SIZE
): BookPhase1ProgressSummary {
  const sorted = [...(book.chapters || [])].sort((a, b) => a.number - b.number);
  const totalChapters = sorted.length;
  const totalBatches = totalChapters > 0 ? Math.ceil(totalChapters / batchSize) : 0;

  let savedChapters = 0;
  for (const ch of sorted) {
    if (ch.miniBookExcerpts?.ES?.trim()) {
      savedChapters += 1;
    }
  }

  let completedBatches = 0;
  let nextBatchNumber: number | null = null;
  let firstMissingChapter: number | null = null;

  for (let b = 0; b < totalBatches; b++) {
    const slice = sorted.slice(b * batchSize, (b + 1) * batchSize);
    const missing = slice.find((c) => !c.miniBookExcerpts?.ES?.trim());
    if (!missing) {
      completedBatches += 1;
    } else if (nextBatchNumber === null) {
      nextBatchNumber = b + 1;
      firstMissingChapter = missing.number;
    }
  }

  const hasEscaleta = totalChapters > 0;
  const audit = book.phase1Audit;
  const isEscaletaCertified10 = Boolean(
    hasEscaleta &&
      (Boolean(audit?.bothCertified) ||
        (audit && audit.agent2A?.score >= 7 && audit.agent2B?.score >= 6) ||
        Boolean(book.phase1AppliedFeedback) ||
        savedChapters > 0)
  );
  const isAllMiniBookComplete = totalChapters > 0 && savedChapters === totalChapters;
  const hasPartialMiniBook = savedChapters > 0 && !isAllMiniBookComplete;
  const canResumeMiniBook =
    hasEscaleta && nextBatchNumber !== null && (isEscaletaCertified10 || savedChapters > 0);

  return {
    totalChapters,
    savedChapters,
    remainingChapters: Math.max(0, totalChapters - savedChapters),
    totalBatches,
    completedBatches,
    nextBatchNumber,
    firstMissingChapter,
    hasEscaleta,
    isEscaletaCertified10,
    hasPartialMiniBook,
    canResumeMiniBook,
    isAllMiniBookComplete,
  };
}

export function mergeParallelSeeds(
  existing: ParallelCharacterSeed[],
  incoming: ParallelCharacterSeed[]
): ParallelCharacterSeed[] {
  const map = new Map<string, ParallelCharacterSeed>();
  for (const seed of existing) {
    map.set(seed.name.trim().toLowerCase(), seed);
  }

  for (const item of incoming) {
    const key = item.name.trim().toLowerCase();
    if (!key) continue;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, item);
      continue;
    }

    const mergedAppearances = [...prev.appearances];
    for (const app of item.appearances) {
      const dup = mergedAppearances.some(
        (a) =>
          a.bookNumber === app.bookNumber &&
          a.chapterRef.trim().toLowerCase() === app.chapterRef.trim().toLowerCase()
      );
      if (!dup) {
        mergedAppearances.push(app);
      }
    }

    const mergedEggs = Array.from(
      new Set([...prev.easterEggs, ...item.easterEggs].map((e) => e.trim()).filter(Boolean))
    );

    map.set(key, {
      ...prev,
      roleInDailyLife: item.roleInDailyLife || prev.roleInDailyLife,
      appearances: mergedAppearances.sort((a, b) => a.bookNumber - b.bookNumber),
      easterEggs: mergedEggs,
      spinOffHook: item.spinOffHook || prev.spinOffHook,
      sourceAgent: item.sourceAgent === 'AGENT_5' ? 'AGENT_5' : prev.sourceAgent,
      updatedAt: item.updatedAt || new Date().toISOString(),
    });
  }

  return Array.from(map.values());
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportSagaBackupJson(state: SagaState): void {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `trilogia-claire-y-ethan-backup-${dateStamp}.json`;
  triggerFileDownload(filename, JSON.stringify(state, null, 2), 'application/json;charset=utf-8');
}

export function parseImportedBackupJson(rawText: string): SagaState {
  const parsed = JSON.parse(rawText) as Partial<SagaState>;
  if (!parsed || typeof parsed !== 'object' || !parsed.books || typeof parsed.bible !== 'string') {
    throw new Error('El archivo JSON no corresponde a un backup válido del Orquestador de Saga.');
  }

  // Only reject genuinely incompatible backups from the old Valeria & Marcos trilogy
  const book1Title = String(parsed.books?.[1]?.title || '');
  if (/valeria/i.test(book1Title) && /marcos/i.test(book1Title)) {
    throw new Error(
      'Este backup pertenece a un proyecto anterior incompatible. Importa un backup de la Trilogía «Claire y Ethan».'
    );
  }

  const initial = createInitialSagaState();
  const buildBook = (num: BookNumber): BookState => {
    const incoming = parsed.books?.[num];
    const chapters = Array.isArray(incoming?.chapters)
      ? [...incoming.chapters].sort((a, b) => a.number - b.number)
      : [];
    return {
      ...initial.books[num],
      ...(incoming || {}),
      bookNumber: num,
      title: incoming?.title?.trim() || initial.books[num].title,
      subtitle:
        incoming?.subtitle !== undefined ? incoming.subtitle : initial.books[num].subtitle,
      chapters,
      miniBooks: incoming?.miniBooks || {},
    };
  };

  const books: Record<BookNumber, BookState> = {
    1: buildBook(1),
    2: buildBook(2),
    3: buildBook(3),
  };

  const rawActive = Number(parsed.activeBook);
  let activeBook: BookNumber =
    rawActive === 1 || rawActive === 2 || rawActive === 3 ? rawActive : 1;

  // If the saved activeBook has no progress, jump to whichever book in the backup has progress
  if (books[activeBook].chapters.length === 0) {
    for (const num of [1, 2, 3] as BookNumber[]) {
      if (books[num].chapters.length > 0) {
        activeBook = num;
        break;
      }
    }
  }

  return {
    ...initial,
    ...parsed,
    activeBook,
    books,
    chronicles: normalizeChronicles(parsed.chronicles),
    sharedUniverseSeeds: Array.isArray(parsed.sharedUniverseSeeds)
      ? parsed.sharedUniverseSeeds
      : [],
    logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 250) : [],
    editorNotes: typeof parsed.editorNotes === 'string' ? parsed.editorNotes : '',
    feedbackHistory: Array.isArray(parsed.feedbackHistory) ? parsed.feedbackHistory : [],
    lastSavedAt: new Date().toISOString(),
  };
}

/**
 * Appends a saved or applied editor feedback record to the permanent chronological archive
 * (deduplicating identical consecutive entries in the same scope/book/chapter).
 */
export function appendFeedbackRecord(
  prevHistory: EditorFeedbackRecord[] | undefined,
  entry: {
    scope: 'global' | 'chapter';
    bookNumber: BookNumber;
    chapterNumber?: number;
    text: string;
    appliedAt?: string;
    revisionNumber?: number;
  }
): EditorFeedbackRecord[] {
  const cleanText = (entry.text || '').trim();
  const base = Array.isArray(prevHistory) ? [...prevHistory] : [];
  if (!cleanText) return base;

  const now = new Date().toISOString();
  // Check if the most recent entry in the exact same scope/book/chapter has identical text
  for (let i = base.length - 1; i >= 0; i--) {
    const item = base[i];
    if (
      item.scope === entry.scope &&
      item.bookNumber === entry.bookNumber &&
      item.chapterNumber === entry.chapterNumber
    ) {
      if (item.text.trim() === cleanText) {
        if (entry.appliedAt || entry.revisionNumber !== undefined) {
          base[i] = {
            ...item,
            appliedAt: entry.appliedAt || item.appliedAt,
            revisionNumber: entry.revisionNumber ?? item.revisionNumber,
            activeInSaga: item.scope === 'global' ? item.activeInSaga !== false : item.activeInSaga,
          };
        }
        return base;
      }
      break;
    }
  }

  const nextRecord: EditorFeedbackRecord = {
    id: `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    scope: entry.scope,
    bookNumber: entry.bookNumber,
    chapterNumber: entry.chapterNumber,
    text: cleanText,
    savedAt: now,
    appliedAt: entry.appliedAt,
    revisionNumber: entry.revisionNumber,
    activeInSaga: entry.scope === 'global' ? true : undefined,
  };

  return [...base, nextRecord].slice(-200);
}

/**
 * Combines the current active editorNotes box with any prior active global saga directives
 * stored in feedbackHistory (skipping duplicates already present in currentEditorNotes),
 * so every book (Libros 1, 2, 3) always honors all cumulative editorial decisions.
 */
export function composeCumulativeEditorNotes(
  currentEditorNotes: string | undefined,
  feedbackHistory: EditorFeedbackRecord[] | undefined
): string {
  const current = (currentEditorNotes || '').trim();
  const hasNewNamingRule = /REGLA PERMANENTE.*CAPÍTULOS 07–44|REGLA DE NOMBRES, APELLIDOS/u.test(current) ||
    (feedbackHistory || []).some(r => r.scope === 'global' && r.activeInSaga !== false &&
      /REGLA PERMANENTE.*CAPÍTULOS 07–44|REGLA DE NOMBRES, APELLIDOS/u.test(r.text));
  const activePriorGlobals = (Array.isArray(feedbackHistory) ? feedbackHistory : []).filter(
    (rec) => {
      if (rec.scope !== 'global') return false;
      if (rec.activeInSaga === false) return false;
      if (hasNewNamingRule && /^GESTIÓN DE NOMBRES DE PERSONAJES\s/u.test(rec.text)) return false;
      const t = (rec.text || '').trim();
      if (!t) return false;
      if (current && (current === t || current.includes(t))) return false;
      return true;
    }
  );

  // Deduplicate prior global directives by exact trimmed text (keep latest metadata)
  const uniquePriorMap = new Map<string, EditorFeedbackRecord>();
  for (const rec of activePriorGlobals) {
    uniquePriorMap.set(rec.text.trim(), rec);
  }
  const uniquePrior = Array.from(uniquePriorMap.values());

  if (uniquePrior.length === 0) {
    return current;
  }

  const historyLines = uniquePrior.map((rec, idx) => {
    const dateTag = rec.savedAt ? rec.savedAt.slice(0, 10) : '';
    const revTag = rec.revisionNumber ? ` · Rev. #${rec.revisionNumber}` : '';
    return `${idx + 1}. [Libro ${rec.bookNumber}${revTag}${dateTag ? ` · ${dateTag}` : ''}]: ${rec.text.trim()}`;
  });

  if (!current) {
    return [
      '[HISTORIAL ACUMULADO DE DIRECTRICES DEL PROYECTO (Libros 1–3 · Obligatorio mantener)]:',
      ...historyLines,
    ].join('\n');
  }

  return [
    '[ÚLTIMO FEEDBACK PRIORITARIO DEL EDITOR]:',
    current,
    '',
    '[HISTORIAL ACUMULADO DE DIRECTRICES ANTERIORES DEL PROYECTO (Libros 1–3 · Ya aplicadas y de obligado mantenimiento)]:',
    ...historyLines,
  ].join('\n');
}

function stripMarkdownForTxt(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/_(.*?)_/g, '$1')
    .replace(/`(.*?)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function formatParallelIndexMarkdown(
  seeds: ParallelCharacterSeed[],
  heading = '## Índice de Personajes Paralelos y Easter Eggs'
): string {
  if (!seeds || seeds.length === 0) {
    return `${heading}\n\n*Todavía no hay personajes paralelos ni easter eggs registrados.*`;
  }

  const lines: string[] = [heading, ''];
  seeds.forEach((seed, idx) => {
    lines.push(`### ${idx + 1}. ${seed.name}`);
    lines.push(`- **Rol en la vida cotidiana:** ${seed.roleInDailyLife}`);
    if (seed.appearances.length > 0) {
      const appList = seed.appearances
        .map((a) => `Libro ${a.bookNumber} (${a.chapterRef}): ${a.sceneContext}`)
        .join(' | ');
      lines.push(`- **Apariciones en la trilogía:** ${appList}`);
    }
    if (seed.easterEggs.length > 0) {
      lines.push(`- **Easter eggs sutiles:** ${seed.easterEggs.join(' · ')}`);
    }
    lines.push(`- **Gancho para novela independiente:** ${seed.spinOffHook}`);
    lines.push('');
  });

  return lines.join('\n').trim();
}

export function downloadSharedUniverseIndex(
  seeds: ParallelCharacterSeed[],
  format: 'md' | 'txt'
): void {
  const header = `# Semillero de Universo Compartido — Trilogía «Claire y Ethan»\n*Índice de Personajes Paralelos y Easter Eggs para novelas independientes*\n\n---\n\n`;
  const mdBody = header + formatParallelIndexMarkdown(seeds);
  const content = format === 'md' ? mdBody : stripMarkdownForTxt(mdBody);
  const filename = `semillero-universo-compartido-claire-y-ethan.${format}`;
  const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  triggerFileDownload(filename, content, mime);
}

export function downloadVolumeClosureFile(
  chronicle: VolumeChronicle,
  allBookSeeds: ParallelCharacterSeed[],
  format: 'md' | 'txt'
): void {
  const effectiveSeeds =
    chronicle.parallelCharactersIndex.length > 0 ? chronicle.parallelCharactersIndex : allBookSeeds;

  const mdParts = [
    `# Archivo de Cierre — Libro ${chronicle.fromBook}: ${chronicle.bookTitle}`,
    `*Generado por Agente 5 (Puente de Transición de Saga) el ${chronicle.generatedAt.slice(0, 10)}*`,
    '',
    '## Estado de Continuidad al Cierre',
    `- **Zoe al cierre:** ${chronicle.zoeAgeEnd}`,
    `- **Maya al cierre:** ${chronicle.mayaAgeEnd}`,
    `- **Estado Ethan – Hannah:** ${chronicle.ethanHannahStatus}`,
    '',
    '## Cabos Abiertos',
    ...(chronicle.openThreads.length > 0
      ? chronicle.openThreads.map((t) => `- ${t}`)
      : ['- Sin cabos abiertos registrados.']),
    '',
    '---',
    '',
    '## Crónica Consolidada Inter-Volumen',
    '',
    chronicle.chronicleMarkdown.trim(),
    '',
    '---',
    '',
    formatParallelIndexMarkdown(effectiveSeeds),
  ];

  const mdContent = mdParts.join('\n');
  const content = format === 'md' ? mdContent : stripMarkdownForTxt(mdContent);
  const filename = `cierre-libro-${chronicle.fromBook}-claire-y-ethan-cronica-e-indice.${format}`;
  const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  triggerFileDownload(filename, content, mime);
}

export function compileBookManuscript(
  book: BookState,
  lang: LanguageCode,
  format: 'md' | 'txt'
): { content: string; chaptersIncluded: number; totalWords: number } {
  const writtenChapters = book.chapters.filter((ch) => Boolean(ch.versions[lang]?.text));
  let totalWords = 0;

  if (format === 'md') {
    const parts: string[] = [
      `# Libro ${book.bookNumber}: ${book.title}`,
      `*Trilogía «Claire y Ethan» — Edición ${lang}*`,
      '',
      '---',
      '',
    ];

    for (const ch of writtenChapters) {
      const version = ch.versions[lang]!;
      totalWords += version.wordCount;
      const body = version.text.trim();
      const hasHeading = /^#\s|^##\s/.test(body);
      if (!hasHeading) {
        parts.push(`## Capítulo ${ch.number}: ${version.translatedTitle || ch.title}`);
        parts.push('');
      }
      parts.push(body);
      parts.push('\n---\n');
    }

    return {
      content: parts.join('\n'),
      chaptersIncluded: writtenChapters.length,
      totalWords,
    };
  }

  const txtParts: string[] = [
    `LIBRO ${book.bookNumber}: ${book.title.toUpperCase()}`,
    `Trilogía «Claire y Ethan» — Edición ${lang}`,
    '============================================================',
    '',
  ];

  for (const ch of writtenChapters) {
    const version = ch.versions[lang]!;
    totalWords += version.wordCount;
    const cleanText = stripMarkdownForTxt(version.text);
    txtParts.push(`CAPÍTULO ${ch.number} — ${(version.translatedTitle || ch.title).toUpperCase()}`);
    txtParts.push('------------------------------------------------------------');
    txtParts.push('');
    txtParts.push(cleanText);
    txtParts.push('');
    txtParts.push('');
  }

  return {
    content: txtParts.join('\n'),
    chaptersIncluded: writtenChapters.length,
    totalWords,
  };
}

export function downloadBookManuscript(book: BookState, lang: LanguageCode, format: 'md' | 'txt'): void {
  const compiled = compileBookManuscript(book, lang, format);
  const slug = `libro-${book.bookNumber}-claire-y-ethan-${lang.toLowerCase()}.${format}`;
  const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  triggerFileDownload(slug, compiled.content, mime);
}

export interface BookValidationStats {
  total: number;
  draftedEs: number;
  validated: number;
  allValidated: boolean;
  nextUnlockedChapter: number;
}

export function getBookValidationStats(book: BookState): BookValidationStats {
  const sorted = [...(book.chapters || [])].sort((a, b) => a.number - b.number);
  const total = sorted.length;
  const draftedEs = sorted.filter((c) => Boolean(c.versions?.ES?.text?.trim())).length;
  const validated = sorted.filter((c) => Boolean(c.humanValidated)).length;

  let nextUnlockedChapter = 1;
  for (const ch of sorted) {
    if (ch.humanValidated) {
      nextUnlockedChapter = ch.number + 1;
    } else {
      nextUnlockedChapter = ch.number;
      break;
    }
  }
  if (total > 0 && nextUnlockedChapter > total) {
    nextUnlockedChapter = total;
  }

  return {
    total,
    draftedEs,
    validated,
    allValidated: total > 0 && validated === total,
    nextUnlockedChapter,
  };
}

export function getNextChapterAction(book: BookState, chapterNumber: number, autoGenerate: boolean): 'open' | 'generate' | 'complete' {
  const next = book.chapters.find(ch => ch.number === chapterNumber + 1);
  if (!next) return 'complete';
  return autoGenerate && !next.versions.ES?.text?.trim() ? 'generate' : 'open';
}

export function createDefaultBookAssembly(book: BookState): BookAssemblyData {
  const year = new Date().getFullYear();
  return {
    coverTitle: book.title,
    coverSubtitle: book.subtitle,
    authorName: '',
    tagline: 'Trilogía «Claire y Ethan» · Boston & Seattle',
    seriesLabel: `Trilogía «Claire y Ethan» · Libro ${book.bookNumber}`,
    creditsPage: [
      `${book.title}`,
      `Trilogía «Claire y Ethan» — Libro ${book.bookNumber}`,
      '',
      `Primera edición: ${year}`,
      'Todos los derechos reservados. Queda prohibida la reproducción total o parcial de esta obra sin autorización expresa del titular de los derechos.',
      '',
      'Esta es una obra de ficción. Cualquier parecido con personas reales, vivas o fallecidas, o con hechos reales es pura coincidencia.',
    ].join('\n'),
    dedication: '',
    prologue: book.miniBookOverviewEs?.trim() || '',
    includeChapterIndex: true,
    includePovInIndex: true,
    epilogue: '',
    authorNote: '',
  };
}

export function compileUnifiedBookPublication(
  book: BookState,
  lang: LanguageCode,
  format: 'md' | 'txt'
): { content: string; chaptersIncluded: number; totalWords: number } {
  const assembly = {
    ...createDefaultBookAssembly(book),
    ...(book.assembly || {}),
  };

  const sortedChapters = [...book.chapters].sort((a, b) => a.number - b.number);
  const includedChapters = sortedChapters.filter(
    (ch) => Boolean(ch.versions[lang]?.text?.trim() || (lang === 'ES' && ch.versions.ES?.text?.trim()))
  );

  let totalWords = 0;

  if (format === 'md') {
    const parts: string[] = [];

    // 1. Portada / Carátula
    parts.push(`# ${assembly.coverTitle || book.title}`);
    if (assembly.coverSubtitle?.trim()) {
      parts.push(`### ${assembly.coverSubtitle.trim()}`);
    }
    if (assembly.seriesLabel?.trim()) {
      parts.push(`*${assembly.seriesLabel.trim()}*`);
    }
    if (assembly.tagline?.trim()) {
      parts.push(`> ${assembly.tagline.trim()}`);
    }
    if (assembly.authorName?.trim()) {
      parts.push(`**Autor/a:** ${assembly.authorName.trim()}`);
    }
    parts.push(`*Edición ${lang}*`);
    parts.push('', '---', '');

    // 2. Página de Créditos
    if (assembly.creditsPage?.trim()) {
      parts.push('## Página de Créditos', '', assembly.creditsPage.trim(), '', '---', '');
    }

    // 3. Dedicatoria
    if (assembly.dedication?.trim()) {
      parts.push('## Dedicatoria', '', `*${assembly.dedication.trim()}*`, '', '---', '');
    }

    // 4. Introducción / Prólogo
    if (assembly.prologue?.trim()) {
      parts.push('## Introducción / Prólogo', '', assembly.prologue.trim(), '', '---', '');
      totalWords += countWords(assembly.prologue);
    }

    // 5. Índice de Capítulos
    if (assembly.includeChapterIndex && includedChapters.length > 0) {
      parts.push('## Índice de Capítulos', '');
      for (const ch of includedChapters) {
        const version = ch.versions[lang];
        const title = version?.translatedTitle || ch.title;
        const povSuffix = assembly.includePovInIndex ? ` *(POV ${ch.pov})*` : '';
        parts.push(`${ch.number}. Capítulo ${ch.number}: ${title}${povSuffix}`);
      }
      parts.push('', '---', '');
    }

    // 6. Capítulos Completos
    for (const ch of includedChapters) {
      const version = ch.versions[lang]!;
      totalWords += version.wordCount;
      const body = version.text.trim();
      const hasHeading = /^#\s|^##\s/.test(body);
      if (!hasHeading) {
        parts.push(`## Capítulo ${ch.number}: ${version.translatedTitle || ch.title}`);
        parts.push('');
      }
      parts.push(body);
      parts.push('', '---', '');
    }

    // 7. Despedida / Epílogo Final
    if (assembly.epilogue?.trim()) {
      parts.push('## Epílogo', '', assembly.epilogue.trim(), '', '---', '');
      totalWords += countWords(assembly.epilogue);
    }

    if (assembly.authorNote?.trim()) {
      parts.push('## Nota de Despedida', '', assembly.authorNote.trim(), '');
      totalWords += countWords(assembly.authorNote);
    }

    return {
      content: parts.join('\n').trim() + '\n',
      chaptersIncluded: includedChapters.length,
      totalWords,
    };
  }

  // Plain text editorial publication (.txt)
  const txtParts: string[] = [];
  txtParts.push((assembly.seriesLabel || `TRILOGÍA «CLAIRE Y ETHAN» · LIBRO ${book.bookNumber}`).toUpperCase());
  txtParts.push((assembly.coverTitle || book.title).toUpperCase());
  if (assembly.coverSubtitle?.trim()) txtParts.push(assembly.coverSubtitle.trim());
  if (assembly.authorName?.trim()) txtParts.push(`Por ${assembly.authorName.trim()}`);
  if (assembly.tagline?.trim()) txtParts.push(assembly.tagline.trim());
  txtParts.push(`Edición ${lang}`);
  txtParts.push('============================================================', '');

  if (assembly.creditsPage?.trim()) {
    txtParts.push('PÁGINA DE CRÉDITOS', '------------------------------------------------------------', '');
    txtParts.push(stripMarkdownForTxt(assembly.creditsPage), '', '============================================================', '');
  }

  if (assembly.dedication?.trim()) {
    txtParts.push('DEDICATORIA', '------------------------------------------------------------', '');
    txtParts.push(stripMarkdownForTxt(assembly.dedication), '', '============================================================', '');
  }

  if (assembly.prologue?.trim()) {
    txtParts.push('INTRODUCCIÓN / PRÓLOGO', '------------------------------------------------------------', '');
    txtParts.push(stripMarkdownForTxt(assembly.prologue), '', '============================================================', '');
    totalWords += countWords(assembly.prologue);
  }

  if (assembly.includeChapterIndex && includedChapters.length > 0) {
    txtParts.push('ÍNDICE DE CAPÍTULOS', '------------------------------------------------------------', '');
    for (const ch of includedChapters) {
      const version = ch.versions[lang];
      const title = version?.translatedTitle || ch.title;
      const povSuffix = assembly.includePovInIndex ? ` [POV ${ch.pov}]` : '';
      txtParts.push(`Capítulo ${String(ch.number).padStart(2, '0')} — ${title}${povSuffix}`);
    }
    txtParts.push('', '============================================================', '');
  }

  for (const ch of includedChapters) {
    const version = ch.versions[lang]!;
    totalWords += version.wordCount;
    txtParts.push(`CAPÍTULO ${ch.number} — ${(version.translatedTitle || ch.title).toUpperCase()}`);
    txtParts.push('------------------------------------------------------------', '');
    txtParts.push(stripMarkdownForTxt(version.text), '', '');
  }

  if (assembly.epilogue?.trim()) {
    txtParts.push('EPÍLOGO', '------------------------------------------------------------', '');
    txtParts.push(stripMarkdownForTxt(assembly.epilogue), '', '');
    totalWords += countWords(assembly.epilogue);
  }

  if (assembly.authorNote?.trim()) {
    txtParts.push('NOTA DE DESPEDIDA', '------------------------------------------------------------', '');
    txtParts.push(stripMarkdownForTxt(assembly.authorNote), '');
    totalWords += countWords(assembly.authorNote);
  }

  return {
    content: txtParts.join('\n').trim() + '\n',
    chaptersIncluded: includedChapters.length,
    totalWords,
  };
}

export function downloadUnifiedBookPublication(
  book: BookState,
  lang: LanguageCode,
  format: 'md' | 'txt'
): void {
  const compiled = compileUnifiedBookPublication(book, lang, format);
  const slug = `libro-${book.bookNumber}-claire-y-ethan-edicion-final-${lang.toLowerCase()}.${format}`;
  const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  triggerFileDownload(slug, compiled.content, mime);
}

