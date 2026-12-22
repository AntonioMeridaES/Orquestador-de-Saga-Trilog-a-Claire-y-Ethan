import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SagaState } from '../src/types/saga';
import { UniverseRepository, UniverseError, assertValidUniverseId } from '../server/universeRepository';
import { stateRevision } from '../server/stateRevision';
import { localEditorialIssues } from '../src/services/editorialControls';
import { DEFAULT_UNIVERSE_ID, isValidUniverseId, slugifyUniverseName } from '../src/types/universe';

function makeSandbox(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saga-v11b-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function makeLegacyClaireState(): SagaState {
  const chapters = Array.from({ length: 19 }, (_, idx) => {
    const number = idx + 1;
    return {
      number,
      title: `Capítulo ${number}`,
      pov: (number % 2 === 1 ? 'Claire' : 'Ethan') as 'Claire' | 'Ethan',
      timePlane: 'Presente (Otoño 2024)',
      targetWords: 2500,
      synopsis: `Sinopsis real del capítulo ${number}.`,
      microStory: `Microhistoria ${number}.`,
      foreshadowingSeed: `Semilla ${number}.`,
      outlineApproved: true,
      humanValidated: number <= 8,
      versions: {
        ES: {
          text: `Prosa original verificada del capítulo ${number} de Claire y Ethan.`,
          wordCount: 10,
          updatedAt: '2026-12-22T12:00:00.000Z',
        },
      },
    };
  });

  return {
    version: 3,
    activeBook: 1,
    bible: '# Biblia Claire y Ethan (Original)\nCanon completo Cap. 1-19.',
    bibleSourceName: 'Biblia_Claire_y_Ethan.md',
    chronicles: {},
    sharedUniverseSeeds: [],
    books: {
      1: {
        bookNumber: 1,
        title: 'El Eco de las Palabras no Dichas',
        subtitle: 'Boston · Otoño-Invierno',
        targetChapterCount: 44,
        miniBooks: {},
        phase1Approved: true,
        chapters,
        closed: false,
      },
      2: {
        bookNumber: 2,
        title: 'Donde Quedan las Promesas',
        subtitle: 'Primavera-Verano',
        targetChapterCount: 40,
        miniBooks: {},
        phase1Approved: false,
        chapters: [],
        closed: false,
      },
      3: {
        bookNumber: 3,
        title: 'La Luz Tras la Tormenta',
        subtitle: 'Seattle',
        targetChapterCount: 40,
        miniBooks: {},
        phase1Approved: false,
        chapters: [],
        closed: false,
      },
    },
    logs: [],
    editorNotes: 'REGLA DE NOMBRES: Usa nombre de pila en narración cercana.',
    feedbackHistory: [],
    lastSavedAt: '2026-12-22T12:00:00.000Z',
  };
}

test('v1.1b idempotent migration preserves 100% of claire-y-ethan Cap. 1-19 and creates backup once', (t) => {
  const root = makeSandbox(t);
  const legacyPath = path.join(root, 'data', 'orquestador_saga_claire_y_ethan_cloud.json');
  fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
  const legacyState = makeLegacyClaireState();
  const legacyRaw = JSON.stringify(legacyState, null, 2);
  fs.writeFileSync(legacyPath, legacyRaw, 'utf-8');

  const repo = new UniverseRepository(root);
  repo.ensureMigrated();

  const indexPath = path.join(root, 'data', 'universes', 'index.json');
  const mirrorPath = path.join(root, 'data', 'universes', 'claire-y-ethan', 'state.json');
  const backupPath = path.join(root, 'data', 'recovery', 'legacy-v1.0-claire-y-ethan-backup.json');

  assert.equal(fs.existsSync(indexPath), true);
  assert.equal(fs.existsSync(mirrorPath), true);
  assert.equal(fs.existsSync(backupPath), true);
  assert.equal(fs.readFileSync(backupPath, 'utf-8'), legacyRaw);
  assert.equal(fs.readFileSync(mirrorPath, 'utf-8'), legacyRaw);

  const index = repo.listIndex();
  assert.equal(index.defaultUniverseId, DEFAULT_UNIVERSE_ID);
  assert.equal(index.universes.length, 1);
  assert.equal(index.universes[0].id, DEFAULT_UNIVERSE_ID);
  assert.equal(index.universes[0].revision, stateRevision(legacyRaw));

  // Verify zero L2 fields leaked into L0/L1 index entry
  const rawEntry = index.universes[0] as unknown as Record<string, unknown>;
  assert.equal('bible' in rawEntry, false);
  assert.equal('books' in rawEntry, false);
  assert.equal('chapters' in rawEntry, false);
  assert.equal('logs' in rawEntry, false);
  assert.equal('feedbackHistory' in rawEntry, false);

  // Loaded L2 state keeps all 19 chapters intact
  const loaded = repo.getState(DEFAULT_UNIVERSE_ID);
  assert.ok(loaded);
  assert.equal(loaded.state.books[1].chapters.length, 19);
  assert.equal(loaded.state.books[1].chapters[18].title, 'Capítulo 19');
  assert.equal(repo.getLibrosRoot(DEFAULT_UNIVERSE_ID), path.resolve(root, 'libros'));

  // Calling ensureMigrated() again is a strict idempotent no-op (backup untouched)
  const backupStatBefore = fs.statSync(backupPath).mtimeMs;
  repo.ensureMigrated();
  repo.ensureMigrated();
  assert.equal(fs.statSync(backupPath).mtimeMs, backupStatBefore);
  assert.equal(repo.listIndex().universes.length, 1);

  // Saving claire-y-ethan mirrors BOTH legacy path and universes/claire-y-ethan/state.json
  const updatedState: SagaState = { ...loaded.state, editorNotes: 'Actualizado sin pérdida.' };
  const saved = repo.saveState(DEFAULT_UNIVERSE_ID, updatedState, loaded.revision);
  assert.equal(saved.universeId, DEFAULT_UNIVERSE_ID);
  assert.equal(fs.readFileSync(legacyPath, 'utf-8'), fs.readFileSync(mirrorPath, 'utf-8'));
  assert.equal(JSON.parse(fs.readFileSync(mirrorPath, 'utf-8')).editorNotes, 'Actualizado sin pérdida.');

  // Optimistic locking blocks stale revision with 409
  assert.throws(
    () => repo.saveState(DEFAULT_UNIVERSE_ID, updatedState, loaded.revision),
    (err: unknown) => err instanceof UniverseError && err.status === 409
  );
});

test('v1.1b createUniverse isolates mi-saga-2, enforces L1 validation (400), and rejects duplicates (409)', (t) => {
  const root = makeSandbox(t);
  const legacyPath = path.join(root, 'data', 'orquestador_saga_claire_y_ethan_cloud.json');
  fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
  fs.writeFileSync(legacyPath, JSON.stringify(makeLegacyClaireState(), null, 2), 'utf-8');

  const repo = new UniverseRepository(root);
  const created = repo.createUniverse({
    id: 'mi-saga-2',
    name: 'Mi Saga 2',
    subtitle: 'Ficción histórica · Madrid 1928',
    bookTitles: ['Sombras del Retiro', 'Cartas sin Sello'],
  });

  assert.equal(created.entry.id, 'mi-saga-2');
  assert.equal(created.entry.bookCount, 2);
  assert.equal(created.state.books[1].chapters.length, 0);
  assert.equal(created.state.books[2].chapters.length, 0);
  assert.equal(created.state.books[1].title, 'Sombras del Retiro');
  assert.equal(created.state.books[2].title, 'Cartas sin Sello');
  assert.equal(/Claire Bennett|Ethan Reed|Mark Miller/i.test(created.state.editorNotes || ''), false);
  assert.equal(/Claire Bennett|Ethan Reed|Mark Miller/i.test(created.state.bible), false);

  // Isolated storage & export roots
  const newStatePath = path.join(root, 'data', 'universes', 'mi-saga-2', 'state.json');
  assert.equal(fs.existsSync(newStatePath), true);
  assert.equal(repo.getLibrosRoot('mi-saga-2'), path.resolve(root, 'universes', 'mi-saga-2', 'libros'));
  assert.equal(fs.existsSync(path.join(root, 'universes', 'mi-saga-2', 'libros', 'feedback-aplicado.md')), true);

  // L0/L1 index lists both universes without L2 payloads
  const idx = repo.listIndex();
  assert.equal(idx.universes.length, 2);
  assert.deepEqual(
    idx.universes.map((u) => u.id),
    ['claire-y-ethan', 'mi-saga-2']
  );

  // Saving keeps declared bookCount=2 intact
  const saved = repo.saveState(
    'mi-saga-2',
    { ...created.state, editorNotes: 'Notas propias de mi-saga-2.' },
    created.revision
  );
  assert.ok(saved.revision);
  const idxAfterSave = repo.listIndex();
  assert.equal(idxAfterSave.universes.find((u) => u.id === 'mi-saga-2')?.bookCount, 2);

  // Duplicate ID -> 409
  assert.throws(
    () => repo.createUniverse({ id: 'mi-saga-2', name: 'Duplicada' }),
    (err: unknown) => err instanceof UniverseError && err.status === 409
  );
  assert.throws(
    () => repo.createUniverse({ id: 'claire-y-ethan', name: 'Duplicada Claire' }),
    (err: unknown) => err instanceof UniverseError && err.status === 409
  );

  // Malicious / invalid IDs -> 400
  for (const badId of ['../etc', 'UPPER', 'a', 'a/b', 'mi saga', 'foo..bar', '.hidden', 'a'.repeat(49)]) {
    assert.equal(isValidUniverseId(badId), false);
    assert.throws(
      () => assertValidUniverseId(badId),
      (err: unknown) => err instanceof UniverseError && err.status === 400
    );
    assert.throws(
      () => repo.createUniverse({ id: badId, name: 'Universo Test' }),
      (err: unknown) => err instanceof UniverseError && err.status === 400
    );
  }

  // Mass Assignment unknown keys -> 400
  assert.throws(
    () => repo.createUniverse({ id: 'valid-id', name: 'Valid', ownerUid: 'attacker', isAdmin: true } as never),
    (err: unknown) => err instanceof UniverseError && err.status === 400
  );

  // Nonexistent universe read/save -> 404
  assert.throws(
    () => repo.getState('no-existe'),
    (err: unknown) => err instanceof UniverseError && err.status === 404
  );
  assert.throws(
    () => repo.saveState('no-existe', created.state, null),
    (err: unknown) => err instanceof UniverseError && err.status === 404
  );

  // Helper slugification check (including trailing hyphen trim after 48-char slice)
  assert.equal(slugifyUniverseName('Crónicas de Otoño 2!'), 'cronicas-de-otono-2');
  const longSlug = slugifyUniverseName('a'.repeat(47) + ' ' + 'extra');
  assert.equal(longSlug.length <= 48, true);
  assert.equal(longSlug.endsWith('-'), false);
});

test('v1.1b security hardening: reserved IDs, edge hyphens, ghost libros root, ch.number traversal, rules preservation & array payload', (t) => {
  const root = makeSandbox(t);
  const legacyPath = path.join(root, 'data', 'orquestador_saga_claire_y_ethan_cloud.json');
  fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
  fs.writeFileSync(legacyPath, JSON.stringify(makeLegacyClaireState(), null, 2), 'utf-8');

  const repo = new UniverseRepository(root);

  // Windows reserved device names and leading/trailing hyphens -> 400
  for (const badId of ['con', 'nul', 'prn', 'aux', 'com1', 'lpt9', '-ab', 'ab-']) {
    assert.equal(isValidUniverseId(badId), false);
    assert.throws(
      () => assertValidUniverseId(badId),
      (err: unknown) => err instanceof UniverseError && err.status === 400
    );
    assert.throws(
      () => repo.createUniverse({ id: badId, name: 'Universo Inválido' }),
      (err: unknown) => err instanceof UniverseError && err.status === 400
    );
  }

  // Ghost / nonexistent universe cannot obtain libros root (throws 404, no phantom folder)
  assert.throws(
    () => repo.getLibrosRoot('fantasma-404'),
    (err: unknown) => err instanceof UniverseError && err.status === 404
  );
  assert.equal(fs.existsSync(path.join(root, 'universes', 'fantasma-404')), false);

  const created = repo.createUniverse({
    id: 'saga-segura',
    name: 'Saga Segura',
    bookTitles: ['Volumen Uno'],
  });
  assert.equal(created.state.books[1].targetChapterCount, 36);

  // Array payload rejected with 400
  assert.throws(
    () => repo.saveState('saga-segura', [] as unknown as SagaState, created.revision),
    (err: unknown) => err instanceof UniverseError && err.status === 400
  );

  // ch.number traversal / non-integer values cannot escape libros/ and UNIVERSAL_EDITORIAL_RULES stays at top of feedback-aplicado.md
  const craftedState: SagaState = {
    ...created.state,
    books: {
      ...created.state.books,
      1: {
        ...created.state.books[1],
        chapters: [
          {
            number: '../../evil' as unknown as number,
            title: 'Traversal',
            pov: 'Claire',
            timePlane: 'Presente',
            targetWords: 2000,
            synopsis: 'Intento traversal',
            microStory: 'x',
            foreshadowingSeed: 'x',
            humanValidated: false,
            versions: {
              ES: { text: 'Texto malicioso', wordCount: 2, updatedAt: new Date().toISOString() },
            },
          },
          {
            number: 1,
            title: 'Capítulo Válido',
            pov: 'Claire',
            timePlane: 'Presente',
            targetWords: 2000,
            synopsis: 'Válido',
            microStory: 'x',
            foreshadowingSeed: 'x',
            humanValidated: false,
            versions: {
              ES: { text: 'Prosa válida del capítulo uno.', wordCount: 5, updatedAt: new Date().toISOString() },
            },
          },
        ],
      },
    },
    feedbackHistory: [
      {
        id: 'fb-1',
        scope: 'global',
        bookNumber: 1,
        text: 'Mantener ritmo ágil en el primer acto.',
        savedAt: '2026-12-22T14:00:00.000Z',
      },
    ],
  };

  repo.saveState('saga-segura', craftedState, created.revision);

  const librosRoot = repo.getLibrosRoot('saga-segura');
  assert.equal(fs.existsSync(path.join(librosRoot, 'libro-1', 'capitulos', 'cap-01.md')), true);
  assert.equal(fs.existsSync(path.join(librosRoot, 'evil.md')), false);
  assert.equal(fs.existsSync(path.join(root, 'evil.md')), false);

  const feedbackMd = fs.readFileSync(path.join(librosRoot, 'feedback-aplicado.md'), 'utf-8');
  assert.equal(feedbackMd.includes('=== REGLAS EDITORIALES UNIVERSALES HEREDADAS ==='), true);
  assert.equal(feedbackMd.includes('Mantener ritmo ágil en el primer acto.'), true);
  assert.equal(
    feedbackMd.indexOf('=== REGLAS EDITORIALES UNIVERSALES HEREDADAS ===') <
      feedbackMd.indexOf('Mantener ritmo ágil en el primer acto.'),
    true
  );

  // Corrupt legacy JSON throws during ensureMigrated instead of silently indexing corrupt data
  const corruptRoot = makeSandbox(t);
  const corruptLegacy = path.join(corruptRoot, 'data', 'orquestador_saga_claire_y_ethan_cloud.json');
  fs.mkdirSync(path.dirname(corruptLegacy), { recursive: true });
  fs.writeFileSync(corruptLegacy, '{not-valid-json', 'utf-8');
  const corruptRepo = new UniverseRepository(corruptRoot);
  assert.throws(
    () => corruptRepo.ensureMigrated(),
    (err: unknown) => err instanceof UniverseError && err.status === 500
  );
});

test('v1.1b localEditorialIssues scopes Claire & Ethan cast rules to claire-y-ethan only', () => {
  const rules = 'NOMBRES: Usa nombre de pila.\nMark Miller: presentación canónica en 2007.';
  const sampleText =
    'Claire Bennett cerró el cuaderno.\n\nOctubre de 2005. Ethan tenía veinte años. —Ethan, te presento a Mark Miller.';

  // Default omitted universeId behaves identically to 'claire-y-ethan'
  const issuesDefault = localEditorialIssues(1, 8, sampleText, rules);
  const issuesClaire = localEditorialIssues(1, 8, sampleText, rules, 'claire-y-ethan');
  assert.deepEqual(issuesDefault, issuesClaire);
  assert.equal(issuesClaire.length >= 2, true);
  assert.equal(issuesClaire.some((m) => m.includes('Claire Bennett')), true);
  assert.equal(issuesClaire.some((m) => m.includes('Mark')), true);

  // Other universes do NOT get Claire & Ethan false positives
  const issuesOther = localEditorialIssues(1, 8, sampleText, rules, 'mi-saga-2');
  assert.deepEqual(issuesOther, []);
});
