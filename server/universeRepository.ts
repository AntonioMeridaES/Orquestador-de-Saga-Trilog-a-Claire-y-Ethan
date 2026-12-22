import { randomUUID } from 'node:crypto';
import fs from 'fs';
import path from 'path';
import type { BookNumber, BookState, SagaState } from '../src/types/saga';
import {
  DEFAULT_UNIVERSE_ID,
  isValidUniverseId,
  slugifyUniverseName,
  type CreateUniverseDto,
  type UniverseId,
  type UniverseIndex,
  type UniverseIndexEntry,
} from '../src/types/universe';
import { canSaveRevision, stateRevision } from './stateRevision';

const ALLOWED_CREATE_KEYS = new Set(['id', 'name', 'subtitle', 'bible', 'bookTitles']);

const UNIVERSAL_EDITORIAL_RULES = [
  '=== REGLAS EDITORIALES UNIVERSALES HEREDADAS ===',
  '1. DISCIPLINA DE POV: Tercera persona focalizada íntima (close third person), sin saltos de perspectiva (cero head-hopping) dentro de la misma escena.',
  '2. TIPOGRAFÍA ESPAÑOLA: Diálogos con raya larga (—) y comillas angulares (« ») para citas o pensamientos destacados.',
  '3. CONTINUIDAD VERIFICABLE: Toda auditoría 2A/2B debe respaldar sus hallazgos con citas exactas [M#] del manuscrito y [S#] de la Biblia o escaleta.',
  '4. NATURALIDAD EN NOMBRES: Usa el nombre de pila en narración cercana; reserva nombre y apellido para presentaciones formales o documentos oficiales.',
].join('\n');

export class UniverseError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'UniverseError';
    this.status = status;
  }
}

export interface LoadedUniverseState {
  universeId: UniverseId;
  state: SagaState;
  raw: string;
  revision: string;
  modifiedTime: string;
}

export interface SavedUniverseResult {
  universeId: UniverseId;
  revision: string;
  modifiedTime: string;
}

export interface CreatedUniverseResult {
  entry: UniverseIndexEntry;
  state: SagaState;
  revision: string;
}

function atomicWriteUtf8(targetPath: string, content: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf-8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (cleanupErr) {
      console.warn(
        '[UniverseRepository] No se pudo eliminar temporal:',
        cleanupErr instanceof Error ? cleanupErr.message : cleanupErr
      );
    }
    throw err;
  }
}

function assertContainedPath(rootDir: string, targetPath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new UniverseError(400, 'Ruta fuera del directorio permitido.');
  }
  return resolvedTarget;
}

export function assertValidUniverseId(raw: unknown): UniverseId {
  if (!isValidUniverseId(raw)) {
    throw new UniverseError(
      400,
      'ID de universo inválido. Debe tener entre 2 y 48 caracteres [a-z0-9-].'
    );
  }
  return raw;
}

function countBooksInState(state: Partial<SagaState> | null | undefined): number {
  if (!state?.books || typeof state.books !== 'object') return 3;
  const keys = Object.keys(state.books).filter((k) => Boolean((state.books as Record<string, unknown>)[k]));
  return keys.length > 0 ? Math.min(3, keys.length) : 3;
}

function buildStarterBible(name: string, subtitle: string, bookTitles: string[]): string {
  const lines = [
    `# Biblia argumental: ${name}`,
    subtitle ? `_${subtitle}_` : '',
    '',
    '## Estrategia general',
    '- **Voz narrativa:** Tercera persona focalizada íntima (*close third person*), sin *head-hopping*.',
    '- **Continuidad:** Define aquí tu elenco principal, cronología base, localizaciones y reglas del universo.',
    '',
    '## Volúmenes planificados',
    ...bookTitles.map((title, idx) => `- **Libro ${idx + 1}:** *${title}*`),
  ].filter((line) => line !== undefined);
  return lines.join('\n').trim();
}

function buildInitialUniverseState(
  name: string,
  subtitle: string,
  bible: string,
  bookTitles: string[],
  nowIso: string
): SagaState {
  const makeBook = (num: BookNumber): BookState => {
    const title = bookTitles[num - 1] || `Libro ${num} · ${name}`;
    return {
      bookNumber: num,
      title,
      subtitle: subtitle || `Volumen ${num} de ${name}`,
      targetChapterCount: 36,
      miniBooks: {},
      phase1Approved: false,
      chapters: [],
      closed: false,
    };
  };

  return {
    version: 3,
    activeBook: 1,
    bible,
    bibleSourceName: `Biblia de ${name}`,
    chronicles: {},
    sharedUniverseSeeds: [],
    books: {
      1: makeBook(1),
      2: makeBook(2),
      3: makeBook(3),
    },
    logs: [],
    editorNotes: UNIVERSAL_EDITORIAL_RULES,
    feedbackHistory: [],
    lastSavedAt: nowIso,
  };
}

export class UniverseRepository {
  private readonly rootDir: string;
  private readonly dataRoot: string;
  private readonly universesDataRoot: string;
  private readonly indexPath: string;
  private readonly legacyClaireStatePath: string;
  private readonly recoveryDir: string;
  private readonly legacyBackupPath: string;
  private readonly universesLibrosRoot: string;
  private readonly defaultLibrosRoot: string;
  private readonly indexMap = new Map<UniverseId, UniverseIndexEntry>();
  private indexLoaded = false;

  constructor(rootDir: string = process.cwd()) {
    this.rootDir = path.resolve(rootDir);
    this.dataRoot = path.resolve(this.rootDir, 'data');
    this.universesDataRoot = path.resolve(this.dataRoot, 'universes');
    this.indexPath = path.resolve(this.universesDataRoot, 'index.json');
    this.legacyClaireStatePath = path.resolve(
      this.dataRoot,
      'orquestador_saga_claire_y_ethan_cloud.json'
    );
    this.recoveryDir = path.resolve(this.dataRoot, 'recovery');
    this.legacyBackupPath = path.resolve(
      this.recoveryDir,
      'legacy-v1.0-claire-y-ethan-backup.json'
    );
    this.defaultLibrosRoot = path.resolve(this.rootDir, 'libros');
    this.universesLibrosRoot = path.resolve(this.rootDir, 'universes');
  }

  getUniverseDir(universeId: UniverseId): string {
    const safeId = assertValidUniverseId(universeId);
    return assertContainedPath(
      this.universesDataRoot,
      path.resolve(this.universesDataRoot, safeId)
    );
  }

  getUniverseStatePath(universeId: UniverseId): string {
    const dir = this.getUniverseDir(universeId);
    return assertContainedPath(dir, path.resolve(dir, 'state.json'));
  }

  private syncIndexMap(entries: UniverseIndexEntry[]): void {
    this.indexMap.clear();
    for (const entry of entries) {
      if (entry && typeof entry.id === 'string') {
        this.indexMap.set(entry.id, entry);
      }
    }
    this.indexLoaded = true;
  }

  assertUniverseExists(universeId: UniverseId): UniverseId {
    const safeId = assertValidUniverseId(universeId);
    this.ensureMigrated();
    if (!this.indexLoaded) {
      this.listIndex();
    }
    if (safeId !== DEFAULT_UNIVERSE_ID && !this.indexMap.has(safeId)) {
      throw new UniverseError(404, `El universo «${safeId}» no existe.`);
    }
    return safeId;
  }

  getLibrosRoot(universeId: UniverseId = DEFAULT_UNIVERSE_ID): string {
    const safeId = this.assertUniverseExists(universeId);
    if (safeId === DEFAULT_UNIVERSE_ID) {
      return this.defaultLibrosRoot;
    }
    const universeLibros = path.resolve(this.universesLibrosRoot, safeId, 'libros');
    return assertContainedPath(this.universesLibrosRoot, universeLibros);
  }

  ensureMigrated(): void {
    if (fs.existsSync(this.indexPath)) {
      if (!this.indexLoaded) {
        const existingRaw = fs.readFileSync(this.indexPath, 'utf-8');
        const parsed = JSON.parse(existingRaw) as Partial<UniverseIndex>;
        this.syncIndexMap(Array.isArray(parsed.universes) ? parsed.universes : []);
      }
      return;
    }

    const nowIso = new Date().toISOString();
    let revision: string | null = null;
    let updatedAt = nowIso;
    let bookCount = 3;

    if (fs.existsSync(this.legacyClaireStatePath)) {
      const legacyRaw = fs.readFileSync(this.legacyClaireStatePath, 'utf-8');
      const stats = fs.statSync(this.legacyClaireStatePath);
      updatedAt = stats.mtime.toISOString();
      revision = stateRevision(legacyRaw);

      let parsed: Partial<SagaState>;
      try {
        parsed = JSON.parse(legacyRaw) as Partial<SagaState>;
      } catch (err) {
        throw new UniverseError(
          500,
          `El archivo legacy de ${DEFAULT_UNIVERSE_ID} está corrupto y no puede migrarse: ${err instanceof Error ? err.message : 'JSON inválido'}`
        );
      }
      bookCount = countBooksInState(parsed);

      // Create a one-time recovery snapshot before touching anything
      if (!fs.existsSync(this.legacyBackupPath)) {
        atomicWriteUtf8(this.legacyBackupPath, legacyRaw);
      }

      // Mirror into data/universes/claire-y-ethan/state.json if not present yet
      const claireStatePath = this.getUniverseStatePath(DEFAULT_UNIVERSE_ID);
      if (!fs.existsSync(claireStatePath)) {
        atomicWriteUtf8(claireStatePath, legacyRaw);
      }
    }

    const initialIndex: UniverseIndex = {
      defaultUniverseId: DEFAULT_UNIVERSE_ID,
      universes: [
        {
          id: DEFAULT_UNIVERSE_ID,
          name: 'Trilogía Claire y Ethan',
          subtitle: 'Boston & Seattle · Narrativa contemporánea adulta',
          bookCount,
          createdAt: nowIso,
          updatedAt,
          revision,
        },
      ],
      updatedAt: nowIso,
    };

    atomicWriteUtf8(this.indexPath, JSON.stringify(initialIndex, null, 2));
    this.syncIndexMap(initialIndex.universes);
  }

  listIndex(): UniverseIndex {
    this.ensureMigrated();
    const raw = fs.readFileSync(this.indexPath, 'utf-8');
    const parsed = JSON.parse(raw) as UniverseIndex;
    const universes = Array.isArray(parsed.universes) ? parsed.universes : [];
    this.syncIndexMap(universes);
    return {
      defaultUniverseId: parsed.defaultUniverseId || DEFAULT_UNIVERSE_ID,
      universes,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  }

  private writeIndex(index: UniverseIndex): void {
    atomicWriteUtf8(this.indexPath, JSON.stringify(index, null, 2));
    this.syncIndexMap(index.universes);
  }

  private resolveAuthoritativeReadPath(universeId: UniverseId): string | null {
    if (universeId === DEFAULT_UNIVERSE_ID) {
      if (fs.existsSync(this.legacyClaireStatePath)) return this.legacyClaireStatePath;
      const mirrorPath = this.getUniverseStatePath(DEFAULT_UNIVERSE_ID);
      return fs.existsSync(mirrorPath) ? mirrorPath : null;
    }
    const statePath = this.getUniverseStatePath(universeId);
    return fs.existsSync(statePath) ? statePath : null;
  }

  getState(universeId: UniverseId = DEFAULT_UNIVERSE_ID): LoadedUniverseState | null {
    const safeId = this.assertUniverseExists(universeId);

    const filePath = this.resolveAuthoritativeReadPath(safeId);
    if (!filePath) return null;

    const raw = fs.readFileSync(filePath, 'utf-8');
    const state = JSON.parse(raw) as SagaState;
    const stats = fs.statSync(filePath);
    return {
      universeId: safeId,
      state,
      raw,
      revision: stateRevision(raw),
      modifiedTime: stats.mtime.toISOString(),
    };
  }

  saveState(
    universeId: UniverseId = DEFAULT_UNIVERSE_ID,
    payload: SagaState,
    baseRevision?: unknown
  ): SavedUniverseResult {
    const safeId = assertValidUniverseId(universeId);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new UniverseError(400, 'Payload de estado inválido.');
    }

    this.ensureMigrated();
    const index = this.listIndex();
    const entryIdx = index.universes.findIndex((u) => u.id === safeId);
    if (safeId !== DEFAULT_UNIVERSE_ID && entryIdx === -1) {
      throw new UniverseError(404, `El universo «${safeId}» no existe.`);
    }

    const existingReadPath = this.resolveAuthoritativeReadPath(safeId);
    const currentRaw = existingReadPath ? fs.readFileSync(existingReadPath, 'utf-8') : null;
    if (!canSaveRevision(currentRaw === null ? null : stateRevision(currentRaw), baseRevision)) {
      throw new UniverseError(
        409,
        'El proyecto ha cambiado desde que abriste esta página. Se ha bloqueado el guardado para proteger capítulos y directrices. Conserva cualquier feedback pendiente y pulsa «Recargar del Proyecto» antes de continuar.'
      );
    }

    const savedRaw = JSON.stringify(payload, null, 2);
    const rev = stateRevision(savedRaw);
    const universeStatePath = this.getUniverseStatePath(safeId);

    if (safeId === DEFAULT_UNIVERSE_ID) {
      // Keep legacy path and multi-universe mirror 100% synchronized
      atomicWriteUtf8(this.legacyClaireStatePath, savedRaw);
      atomicWriteUtf8(universeStatePath, savedRaw);
    } else {
      atomicWriteUtf8(universeStatePath, savedRaw);
    }

    const stats = fs.statSync(
      safeId === DEFAULT_UNIVERSE_ID ? this.legacyClaireStatePath : universeStatePath
    );
    const modifiedTime = stats.mtime.toISOString();

    // Update L0/L1 index metadata atomically
    const nowIso = new Date().toISOString();
    if (entryIdx >= 0) {
      index.universes[entryIdx] = {
        ...index.universes[entryIdx],
        bookCount: index.universes[entryIdx].bookCount || countBooksInState(payload),
        updatedAt: modifiedTime,
        revision: rev,
      };
    } else {
      index.universes.push({
        id: safeId,
        name: 'Trilogía Claire y Ethan',
        subtitle: 'Boston & Seattle · Narrativa contemporánea adulta',
        bookCount: countBooksInState(payload),
        createdAt: nowIso,
        updatedAt: modifiedTime,
        revision: rev,
      });
    }
    index.updatedAt = nowIso;
    this.writeIndex(index);

    // Best-effort markdown mirror in libros/ (or universes/<id>/libros/)
    this.mirrorBooksMarkdown(safeId, payload);

    return {
      universeId: safeId,
      revision: rev,
      modifiedTime,
    };
  }

  createUniverse(rawInput: unknown): CreatedUniverseResult {
    if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
      throw new UniverseError(400, 'Cuerpo de solicitud inválido para crear un universo.');
    }

    const body = rawInput as Record<string, unknown>;
    const unknownKeys = Object.keys(body).filter((k) => !ALLOWED_CREATE_KEYS.has(k));
    if (unknownKeys.length > 0) {
      throw new UniverseError(
        400,
        `Campos no permitidos en CreateUniverseDto: ${unknownKeys.join(', ')}.`
      );
    }

    const dto = body as unknown as CreateUniverseDto;
    const name = typeof dto.name === 'string' ? dto.name.trim().normalize('NFC') : '';
    if (name.length < 2 || name.length > 120) {
      throw new UniverseError(400, 'El nombre del universo debe tener entre 2 y 120 caracteres.');
    }

    const rawId = dto.id !== undefined ? dto.id : slugifyUniverseName(name);
    const id = assertValidUniverseId(rawId);

    const subtitle =
      dto.subtitle === undefined
        ? ''
        : typeof dto.subtitle === 'string'
          ? dto.subtitle.trim().normalize('NFC').slice(0, 240)
          : (() => {
              throw new UniverseError(400, 'El subtítulo debe ser una cadena de texto.');
            })();

    const customBible =
      dto.bible === undefined
        ? ''
        : typeof dto.bible === 'string'
          ? dto.bible.trim().normalize('NFC').slice(0, 500_000)
          : (() => {
              throw new UniverseError(400, 'La biblia debe ser una cadena de texto.');
            })();

    let bookTitles: string[] = [];
    if (dto.bookTitles !== undefined) {
      if (!Array.isArray(dto.bookTitles) || dto.bookTitles.length === 0 || dto.bookTitles.length > 3) {
        throw new UniverseError(400, 'bookTitles debe ser una lista de 1 a 3 títulos.');
      }
      bookTitles = dto.bookTitles.map((t) => {
        if (typeof t !== 'string' || !t.trim()) {
          throw new UniverseError(400, 'Cada título de libro debe ser texto no vacío.');
        }
        return t.trim().normalize('NFC').slice(0, 160);
      });
    }

    this.ensureMigrated();
    const index = this.listIndex();
    if (index.universes.some((u) => u.id === id)) {
      throw new UniverseError(409, `Ya existe un universo con el ID «${id}».`);
    }

    const nowIso = new Date().toISOString();
    const resolvedTitles =
      bookTitles.length > 0
        ? bookTitles
        : [`Libro 1 · ${name}`, `Libro 2 · ${name}`, `Libro 3 · ${name}`];
    const bible = customBible || buildStarterBible(name, subtitle, resolvedTitles);
    const initialState = buildInitialUniverseState(name, subtitle, bible, resolvedTitles, nowIso);
    const savedRaw = JSON.stringify(initialState, null, 2);
    const rev = stateRevision(savedRaw);

    const statePath = this.getUniverseStatePath(id);
    atomicWriteUtf8(statePath, savedRaw);

    const entry: UniverseIndexEntry = {
      id,
      name,
      subtitle,
      bookCount: bookTitles.length > 0 ? bookTitles.length : 3,
      createdAt: nowIso,
      updatedAt: nowIso,
      revision: rev,
    };

    index.universes.push(entry);
    index.updatedAt = nowIso;
    this.writeIndex(index);

    // Seed universal editorial rules in universes/<id>/libros/feedback-aplicado.md
    try {
      const librosRoot = this.getLibrosRoot(id);
      fs.mkdirSync(librosRoot, { recursive: true });
      const feedbackPath = assertContainedPath(
        librosRoot,
        path.resolve(librosRoot, 'feedback-aplicado.md')
      );
      atomicWriteUtf8(
        feedbackPath,
        `# Historial Permanente de Feedback Editorial — ${name}\n\n${UNIVERSAL_EDITORIAL_RULES}\n`
      );
    } catch (err) {
      console.warn(
        `[UniverseRepository] No se pudo crear feedback-aplicado.md para «${id}»:`,
        err instanceof Error ? err.message : err
      );
    }

    return { entry, state: initialState, revision: rev };
  }

  private mirrorBooksMarkdown(universeId: UniverseId, payload: SagaState): void {
    try {
      const librosRoot = this.getLibrosRoot(universeId);
      const booksObj = (payload as { books?: Record<string, BookState> }).books || {};
      for (const bookNum of ['1', '2', '3']) {
        const book = booksObj[bookNum];
        if (!book) continue;
        const bookDir = assertContainedPath(librosRoot, path.resolve(librosRoot, `libro-${bookNum}`));
        const capsDir = assertContainedPath(bookDir, path.resolve(bookDir, 'capitulos'));
        fs.mkdirSync(capsDir, { recursive: true });

        const escaletaLines = [
          `# Libro ${bookNum}: ${book.title || ''}`,
          book.subtitle ? `_${book.subtitle}_` : '',
          '',
          book.miniBookOverviewEs ? `## Mini-Libro / Visión General\n${book.miniBookOverviewEs}\n` : '',
          '## Escaleta de Capítulos',
          ...(book.chapters || []).map(
            (ch) =>
              `### Capítulo ${String(ch.number).padStart(2, '0')} · ${ch.title} (POV: ${ch.pov})\n- **Plano temporal:** ${ch.timePlane}\n- **Meta palabras:** ${ch.targetWords}\n- **Sinopsis:** ${ch.synopsis}\n- **Microhistoria:** ${ch.microStory}\n- **Semilla:** ${ch.foreshadowingSeed}\n${ch.parallelCharacterNote ? `- **Personaje paralelo:** ${ch.parallelCharacterNote}\n` : ''}`
          ),
        ].filter(Boolean);
        const escaletaPath = assertContainedPath(bookDir, path.resolve(bookDir, 'escaleta.md'));
        atomicWriteUtf8(escaletaPath, escaletaLines.join('\n'));

        for (const ch of book.chapters || []) {
          if (!Number.isInteger(ch.number) || ch.number < 1 || ch.number > 999) {
            console.warn(
              `[UniverseRepository] Capítulo con número inválido omitido en espejo (${universeId}/L${bookNum}):`,
              ch.number
            );
            continue;
          }
          const esText = ch.versions?.ES?.text?.trim();
          if (esText) {
            const numStr = String(ch.number).padStart(2, '0');
            const header = `# Capítulo ${numStr}: ${ch.title}\n**POV:** ${ch.pov} | **Plano:** ${ch.timePlane}\n\n---\n\n`;
            const capPath = assertContainedPath(capsDir, path.resolve(capsDir, `cap-${numStr}.md`));
            atomicWriteUtf8(capPath, header + esText);
          }
        }
      }

      const fbHistory = payload.feedbackHistory;
      if (Array.isArray(fbHistory) && fbHistory.length > 0) {
        fs.mkdirSync(librosRoot, { recursive: true });
        const fbLines = [
          '# Historial Permanente de Feedback Editorial',
          '',
          UNIVERSAL_EDITORIAL_RULES,
          '',
          ...fbHistory.map((fb, idx) => {
            const target =
              fb.scope === 'chapter'
                ? `Libro ${fb.bookNumber} · Capítulo ${String(fb.chapterNumber).padStart(2, '0')}`
                : `Libro ${fb.bookNumber} · Global`;
            const status = fb.appliedAt ? `Aplicado (${fb.appliedAt})` : `Guardado (${fb.savedAt || ''})`;
            return `## ${idx + 1}. ${target} — ${status}\n\n${(fb.text || '').trim()}\n`;
          }),
        ];
        const feedbackPath = assertContainedPath(
          librosRoot,
          path.resolve(librosRoot, 'feedback-aplicado.md')
        );
        atomicWriteUtf8(feedbackPath, fbLines.join('\n'));
      }
    } catch (err) {
      console.warn(
        `[UniverseRepository] No se pudo espejar markdown para «${universeId}»:`,
        err instanceof Error ? err.message : err
      );
    }
  }
}
