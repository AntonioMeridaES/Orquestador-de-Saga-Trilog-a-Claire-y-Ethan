import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import type { BookState } from '../src/types/saga';
import { buildEpubArchive } from '../src/utils/epubExport';
import {
  buildPrintPaperbackPdfDoc,
  computePrintPaperbackMargins,
} from '../src/utils/pdfExport';

function makeSampleBook(): BookState {
  return {
    bookNumber: 1,
    title: 'La Promesa de Back Bay',
    subtitle: 'Trilogía «Claire y Ethan» · Libro 1',
    targetChapterCount: 2,
    phase1Approved: true,
    miniBooks: {},
    closed: false,
    chapters: [
      {
        number: 1,
        title: 'Nieve sobre Commonwealth Avenue',
        pov: 'Claire',
        timePlane: 'Presente (2025)',
        synopsis: 'Claire regresa a Boston en pleno invierno.',
        microStory: 'La taza de té olvidada en el alféizar.',
        foreshadowingSeed: 'Una llave de latón sin etiqueta.',
        targetWords: 2500,
        versions: {
          ES: {
            text: `# Capítulo 1: Nieve sobre Commonwealth Avenue\n\n—¿De verdad vas a quedarte en Boston? —preguntó Claire, mirando la nieve.\n\nEthan sonrió con calma: «Solo hasta que termine el invierno».\n\n* * *\n\nLa tarde cayó despacio sobre el río Charles.`,
            wordCount: 36,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      },
      {
        number: 2,
        title: 'El taller de encuadernación',
        pov: 'Ethan',
        timePlane: 'Presente (2025)',
        synopsis: 'Ethan encuentra el cuaderno antiguo.',
        microStory: 'El olor a cuero y tinta azul.',
        foreshadowingSeed: 'La fecha grabada en el lomo.',
        targetWords: 2500,
        versions: {
          ES: {
            text: `## Capítulo 2\n\n—Esto no debería estar aquí —murmuró Ethan.\n\nRecordó la frase exacta: «Nunca prometas lo que no puedas sostener».`,
            wordCount: 21,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      },
    ],
    assembly: {
      coverTitle: 'La Promesa de Back Bay',
      coverSubtitle: 'Libro 1',
      authorName: 'Claire & Ethan Studio',
      tagline: 'Boston & Seattle',
      seriesLabel: 'Trilogía «Claire y Ethan» · Libro 1',
      creditsPage: 'Primera edición digital e impresa.',
      dedication: 'Para quienes guardan silencio antes de hablar.',
      prologue: 'Todo empezó con una carta sin remitente.',
      includeChapterIndex: true,
      includePovInIndex: true,
      epilogue: 'Y la nieve siguió cayendo.',
      authorNote: 'Gracias por leer.',
    },
  };
}

test('EPUB 3.0 archive has uncompressed mimetype first, valid container/OPF/nav/toc, and preserves Spanish typography', async () => {
  const book = makeSampleBook();
  const { filename, bytes, chapterCount } = await buildEpubArchive(book, 'ES');

  assert.equal(filename, 'libro-1-claire-y-ethan-edicion-final-es.epub');
  assert.equal(chapterCount, 2);

  // Verify ZIP local file header: mimetype must be first entry and stored uncompressed (method = 0)
  assert.equal(bytes[0], 0x50); // 'P'
  assert.equal(bytes[1], 0x4b); // 'K'
  const compressionMethod = bytes[8] | (bytes[9] << 8);
  assert.equal(compressionMethod, 0, 'mimetype must use STORE (compression method 0)');
  const firstEntryNameLen = bytes[26] | (bytes[27] << 8);
  const firstEntryName = Buffer.from(bytes.slice(30, 30 + firstEntryNameLen)).toString('utf-8');
  assert.equal(firstEntryName, 'mimetype');

  const zip = await JSZip.loadAsync(bytes);
  const mimetype = await zip.file('mimetype')?.async('string');
  assert.equal(mimetype, 'application/epub+zip');

  const containerXml = await zip.file('META-INF/container.xml')?.async('string');
  assert.ok(containerXml?.includes('full-path="OEBPS/content.opf"'));

  const opf = await zip.file('OEBPS/content.opf')?.async('string');
  assert.ok(opf?.includes('version="3.0"'));
  assert.ok(opf?.includes('<dc:language>es</dc:language>'));
  assert.ok(opf?.includes('chap-01.xhtml'));
  assert.ok(opf?.includes('chap-02.xhtml'));

  const navXhtml = await zip.file('OEBPS/nav.xhtml')?.async('string');
  assert.ok(navXhtml?.includes('epub:type="toc"'));

  const tocXhtml = await zip.file('OEBPS/toc.xhtml')?.async('string');
  assert.ok(tocXhtml?.includes('Nieve sobre Commonwealth Avenue'));

  const chap1 = await zip.file('OEBPS/chap-01.xhtml')?.async('string');
  assert.ok(chap1?.includes('—¿De verdad vas a quedarte en Boston? —preguntó Claire'));
  assert.ok(chap1?.includes('«Solo hasta que termine el invierno»'));
  assert.ok(chap1?.includes('<p class="scene-break">* * *</p>'));
});

test('Print 6x9 paperback PDF computes dynamic mirrored gutter and starts chapters on odd recto pages', async () => {
  const mSmallOdd = computePrintPaperbackMargins(1, 100);
  const mSmallEven = computePrintPaperbackMargins(2, 100);
  assert.equal(mSmallOdd.innerMm, 16);
  assert.equal(mSmallOdd.leftMm, 16);
  assert.equal(mSmallOdd.rightMm, 12.7);
  assert.equal(mSmallEven.leftMm, 12.7);
  assert.equal(mSmallEven.rightMm, 16);

  const mThick = computePrintPaperbackMargins(3, 350);
  assert.equal(mThick.innerMm, 22);

  const book = makeSampleBook();
  const result = await buildPrintPaperbackPdfDoc(book, null, 'ES');

  assert.equal(result.filename, 'libro-1-claire-y-ethan-print-6x9-es.pdf');
  assert.equal(result.chapterStartPages.length, 2);
  for (const startPage of result.chapterStartPages) {
    assert.equal(startPage % 2, 1, `Chapter start page ${startPage} must be odd (recto)`);
  }

  const pageSize = result.doc.internal.pageSize;
  assert.ok(Math.abs(pageSize.getWidth() - 152.4) < 0.2);
  assert.ok(Math.abs(pageSize.getHeight() - 228.6) < 0.2);

  const pdfBytes = new Uint8Array(result.doc.output('arraybuffer'));
  const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
  assert.equal(header, '%PDF-');
});

test('HTTP server rejects L1 path-traversal on save-local & concept-art and saves valid EPUB + Concept Art', async () => {
  const reservation = createServer();
  await new Promise<void>((resolve) => reservation.listen(0, '127.0.0.1', resolve));
  const address = reservation.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise<void>((resolve) => reservation.close(() => resolve()));

  const testBookDir = path.resolve(process.cwd(), 'libros', 'libro-99');
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    windowsHide: true,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', GEMINI_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('El servidor de prueba no arrancó.')), 10000);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Servidor terminado: ${code}`));
      });
      child.stdout.on('data', (data) => {
        if (String(data).includes('escuchando')) {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    const base = `http://127.0.0.1:${port}`;
    const post = (url: string, body: unknown) =>
      fetch(`${base}${url}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    // 1. L1 Path-traversal rejection on /api/export/save-local
    for (const badName of ['../evil.epub', 'sub/evil.pdf', '.hidden.epub', 'malware.exe']) {
      const res = await post('/api/export/save-local', {
        filename: badName,
        base64: Buffer.from('test').toString('base64'),
      });
      assert.equal(res.status, 400, `Expected 400 for ${badName}`);
    }

    // Valid .epub mirror
    const validEpubRes = await post('/api/export/save-local', {
      filename: 'libro-99-claire-y-ethan-edicion-final-es.epub',
      base64: Buffer.from('PK\x03\x04test-epub').toString('base64'),
    });
    assert.equal(validEpubRes.status, 200);
    const validEpubJson = await validEpubRes.json();
    assert.equal(validEpubJson.ok, true);
    assert.equal(validEpubJson.path, 'libros/libro-99/libro-99-claire-y-ethan-edicion-final-es.epub');

    // 2. L1 Path-traversal rejection on /api/concept-art/save
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    for (const badArt of ['../evil.png', 'dir/art.png', '.dot.png', 'UPPER.PNG', 'vector.svg']) {
      const res = await post('/api/concept-art/save', {
        bookNumber: 99,
        filename: badArt,
        base64: pngBase64,
        prompt: 'bad',
      });
      assert.equal(res.status, 400, `Expected 400 for concept-art filename ${badArt}`);
    }

    const badBookRes = await post('/api/concept-art/save', {
      bookNumber: 0,
      filename: 'ok.png',
      base64: pngBase64,
      prompt: 'bad book',
    });
    assert.equal(badBookRes.status, 400);

    // Valid concept art save + list
    const saveArtRes = await post('/api/concept-art/save', {
      bookNumber: 99,
      filename: 'portada-boston.png',
      base64: `data:image/png;base64,${pngBase64}`,
      prompt: 'Portada «Boston» — nieve y ladrillo',
    });
    assert.equal(saveArtRes.status, 200);
    const saveArtJson = await saveArtRes.json();
    assert.equal(saveArtJson.ok, true);
    assert.equal(saveArtJson.path, 'libros/libro-99/concept-art/portada-boston.png');

    const listRes = await fetch(`${base}/api/concept-art/list?bookNumber=99`);
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.ok, true);
    assert.equal(listJson.items.length, 1);
    assert.equal(listJson.items[0].filename, 'portada-boston.png');
    assert.equal(listJson.items[0].prompt, 'Portada «Boston» — nieve y ladrillo');
  } finally {
    child.kill();
    await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    fs.rmSync(testBookDir, { recursive: true, force: true });
  }
});
