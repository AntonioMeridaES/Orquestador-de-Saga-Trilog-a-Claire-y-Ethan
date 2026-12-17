import 'dotenv/config';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildChapterContext, runChapterPipeline } from '../src/services/chapterPipeline';
import { editorialApi, getPriorChronicles } from '../src/services/editorialApi';
import { calculateUsageCostEur } from '../src/utils/costEstimator';
import { composeCumulativeEditorNotes, getBookValidationStats } from '../src/utils/storage';
import type { ChapterProductionRun, SagaState } from '../src/types/saga';

// Isolated one-round measurement. Never writes the live saga state or manuscript files.
const state = JSON.parse(readFileSync('data/orquestador_saga_claire_y_ethan_cloud.json', 'utf8')) as SagaState;
const book = state.books[state.activeBook];
const chapterNumber = Number(process.argv[2]) || getBookValidationStats(book).nextUnlockedChapter;
const chapter = book.chapters.find(c => c.number === chapterNumber);
if (!chapter) throw new Error('No existe el capítulo solicitado.');
if (!process.env.GEMINI_API_KEY?.trim()) throw new Error('Falta la clave local del servidor.');
const context = buildChapterContext(book, chapterNumber);
const chronicles = getPriorChronicles(state, state.activeBook);
const editorNotes = composeCumulativeEditorNotes(state.editorNotes, state.feedbackHistory);
const chapterFeedback = [...new Set((state.feedbackHistory || [])
  .filter(f => f.scope === 'chapter' && f.bookNumber === state.activeBook && f.chapterNumber === chapterNumber && f.activeInSaga !== false)
  .map(f => f.text.trim()).concat(chapter.chapterFeedback?.trim() || '').filter(Boolean))].join('\n\n');
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = resolve('data/pruebas');
mkdirSync(dir, { recursive: true });
const output = resolve(dir, `cap-${String(chapterNumber).padStart(2, '0')}-${timestamp}.json`);
const reservation = createServer();
await new Promise<void>(r => reservation.listen(0, '127.0.0.1', r));
const address = reservation.address();
if (!address || typeof address === 'string') throw new Error('No se pudo asignar el puerto de prueba.');
await new Promise<void>(r => reservation.close(() => r()));
const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
  windowsHide: true, env: { ...process.env, PORT: String(address.port), NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const originalFetch = globalThis.fetch;
try {
  await new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('El servidor de prueba no arrancó.')), 10000);
    child.once('error', e => { clearTimeout(timer); fail(e); });
    child.once('exit', () => { clearTimeout(timer); fail(new Error('El servidor de prueba terminó.')); });
    child.stdout.on('data', data => {
      if (String(data).includes('escuchando')) { clearTimeout(timer); ok(); }
    });
  });
  globalThis.fetch = (input, init) => originalFetch(new URL(String(input), `http://127.0.0.1:${address.port}`), init);
  const initial: ChapterProductionRun = { id: timestamp, contextKey: 'isolated-measurement', startedAt: new Date().toISOString(),
    status: 'running', round: 1, text: chapter.versions.ES?.text || '', calls: [], previousVersion: chapter.versions.ES };
  const result = await runChapterPipeline(initial, {
    maxRounds: 1,
    save: run => {
      writeFileSync(output, JSON.stringify(run, null, 2), 'utf8');
      const last = run.calls.at(-1);
      if (last) console.log(JSON.stringify({ checkpoint: last.step, status: run.status, calls: run.calls.length,
        tokens: last.usage?.totalTokens ?? null }));
    },
    write: text => editorialApi.writeChapterEs({ bible: state.bible, chronicles, sharedUniverseSeeds: [],
      bookNumber: state.activeBook, bookTitle: book.title, priorChaptersSummary: '', continuityContext: context,
      chapter: { number: chapterNumber, title: chapter.title, pov: chapter.pov, targetWords: chapter.targetWords,
        timePlane: chapter.timePlane, outline: chapter.detailedOutline || chapter.miniBookExcerpts?.ES || chapter.synopsis },
      editorNotes, chapterFeedback, previousChapterText: text || undefined, isEditorRevision: Boolean(text),
    }),
    review: (reviewer, text) => editorialApi.reviewManuscript({ bible: state.bible, chronicles,
      bookNumber: state.activeBook, bookTitle: book.title, chapterNumber, chapterTitle: chapter.title,
      pov: chapter.pov, reviewer, chapterText: text, continuityContext: context, editorNotes, chapterFeedback,
    }),
  });
  console.log(JSON.stringify({ result: result.status, chapter: chapterNumber, calls: result.calls.length,
    tokens: result.calls.reduce((sum, c) => sum + (c.usage?.totalTokens || 0), 0),
    paidEquivalentEur: result.calls.reduce((sum, c) => sum + calculateUsageCostEur(c.usage), 0),
    reviewerA: result.reviewerA?.score, reviewerB: result.reviewerB?.score, output }));
} catch (error) {
  // Do not echo provider errors or credential-bearing URLs to terminal output.
  console.log(JSON.stringify({ result: 'interrupted', checkpointFile: output,
    reason: error instanceof Error && error.message.includes('Cuota diaria') ? 'daily-quota' : 'See saved checkpoint; credentials omitted.' }));
  process.exitCode = 1;
} finally {
  globalThis.fetch = originalFetch;
  child.kill();
}
