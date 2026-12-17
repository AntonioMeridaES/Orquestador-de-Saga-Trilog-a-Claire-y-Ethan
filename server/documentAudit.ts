import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import type { AuditedDocument, DocumentAudit } from '../src/services/documentAudit';
import { normalizeEditorialTypography, stripLeadingChapterHeading } from '../src/utils/typography';

export const flatText = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
export function manuscriptBody(text: string) {
  return normalizeEditorialTypography(stripLeadingChapterHeading(text))
    .split('\n').filter(line => !/^[-*_]{3,}$/.test(line.trim())).join('\n').trim();
}
export function exportedBody(text: string): string {
  const lines = text.split(/\r?\n/).filter(line =>
    !/^\s*Libro \d+\s*·\s*Cap\./u.test(line) &&
    !/^\s*POV .+·\s*Edición ES\s*$/u.test(line) &&
    !/^\s*Página \d+ de \d+\s*$/u.test(line) &&
    !/^\s*--\s*\d+ of \d+\s*--\s*$/u.test(line));
  const marker = lines.findIndex(line => /^\s*[\d.,]+ palabras \(~\d+ págs\. editoriales\)/u.test(line));
  if (marker < 0) throw new Error('No se reconoce la cabecera editorial; no se puede separar el manuscrito con seguridad.');
  const body = lines.slice(marker + 1).join('\n').trim();
  if (!body) throw new Error('El documento no contiene texto narrativo extraíble.');
  return body;
}
function difference(expected: string, actual: string) {
  let i = 0;
  while (i < expected.length && i < actual.length && expected[i] === actual[i]) i++;
  return `Primera diferencia en carácter ${i + 1}. Actual: «${expected.slice(Math.max(0, i - 45), i + 95)}». Archivo: «${actual.slice(Math.max(0, i - 45), i + 95)}».`;
}
export async function readExport(file: string, format: 'docx' | 'pdf') {
  const data = await fs.readFile(file);
  if (data.length > 20_000_000) throw new Error('Documento demasiado grande para esta comprobación local (máximo 20 MB).');
  if (format === 'docx') {
    const result = await mammoth.extractRawText({ buffer: data });
    return { data, text: result.value, pages: undefined as number | undefined };
  }
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    const result = await parser.getText();
    if (result.pages.some(page => !page.text.trim())) throw new Error('Hay páginas sin texto extraíble; requieren inspección visual.');
    // Use individual pages: avoid page separators introduced by the extraction library.
    return { data, text: result.pages.map(page => page.text).join('\n'), pages: result.total };
  } finally { await parser.destroy(); }
}

export interface DocumentAuditInput {
  bookNumber: number;
  upToChapter: number;
  chapters: Array<{ number: number; text: string; title?: string; pov?: string }>;
}
export async function auditDocuments(root: string, input: DocumentAuditInput): Promise<DocumentAudit> {
  const { bookNumber, upToChapter, chapters } = input;
  if (![1, 2, 3].includes(bookNumber) || !Number.isInteger(upToChapter) || upToChapter < 1 || upToChapter > 200 ||
      !Array.isArray(chapters) || chapters.some(c => !c || !Number.isInteger(c.number) || typeof c.text !== 'string' ||
        c.text.length > 100000 || (c.title !== undefined && typeof c.title !== 'string') ||
        (c.pov !== undefined && typeof c.pov !== 'string')) || new Set(chapters.map(c => c.number)).size !== chapters.length)
    throw new Error('Libro, rango o manuscritos inválidos para comprobar los documentos.');
  const directory = path.join(root, 'libros', `libro-${bookNumber}`, 'capitulos');
  const names: string[] = await fs.readdir(directory).catch((error: NodeJS.ErrnoException): string[] => {
    if (error.code === 'ENOENT') return []; throw error;
  });
  const expectedNames = new Set<string>();
  const results: DocumentAudit['chapters'] = [];
  for (let number = 1; number <= upToChapter; number++) {
    const chapter = chapters.find(c => c.number === number);
    const expected = flatText(manuscriptBody(chapter?.text || ''));
    const issues: string[] = [];
    if (!expected) issues.push('Falta el manuscrito actual de la aplicación para contrastar la exportación.');
    const files: AuditedDocument[] = [];
    const bodies: string[] = [];
    for (const format of ['docx', 'pdf'] as const) {
      const name = `libro-${bookNumber}-capitulo-${String(number).padStart(2, '0')}-es.${format}`;
      expectedNames.add(name);
      const file: AuditedDocument = { name, format, status: 'missing', message: 'No existe en la carpeta de capítulos.' };
      files.push(file);
      if (!names.includes(name)) { issues.push(`Falta ${name}.`); continue; }
      try {
        const absolute = path.join(directory, name);
        // Never follow a document link outside the chapter folder.
        const real = await fs.realpath(absolute);
        if (path.dirname(real).toLowerCase() !== (await fs.realpath(directory)).toLowerCase()) throw new Error('Enlace fuera de la carpeta de capítulos.');
        const stat = await fs.stat(absolute);
        if (stat.size > 20_000_000) throw new Error('Documento demasiado grande (máximo 20 MB).');
        const result = await readExport(absolute, format);
        file.bytes = result.data.length; file.modifiedAt = stat.mtime.toISOString(); file.pages = result.pages;
        file.sha256 = createHash('sha256').update(result.data).digest('hex');
        const body = exportedBody(result.text);
        const flat = flatText(body);
        file.words = flat.split(/\s+/u).length;
        bodies.push(flat);
        const header = flatText(result.text.split(/palabras \(~\d+ págs\. editoriales\)/u)[0]);
        const headerIssues: string[] = [];
        if (!header.includes(`CAPÍTULO ${String(number).padStart(2, '0')}`)) headerIssues.push('Número de capítulo incorrecto en la cabecera.');
        if (chapter?.title && !header.includes(flatText(normalizeEditorialTypography(chapter.title)))) headerIssues.push('El título exportado no coincide con el actual.');
        if (chapter?.pov && !header.includes(`POV EXCLUSIVO: ${chapter.pov.toUpperCase()}`)) headerIssues.push('El POV de la cabecera no coincide con el actual.');
        if (result.text.includes('\uFFFD')) headerIssues.push('Hay caracteres ilegibles en la extracción.');
        file.status = expected && flat === expected && !headerIssues.length ? 'match' : 'different';
        file.message = file.status === 'match' ? 'Leído completo. Texto y cabecera coinciden con el manuscrito actual.' :
          [...headerIssues, ...(flat !== expected ? [difference(expected, flat)] : [])].join(' ');
        if (file.status !== 'match') issues.push(`${name}: ${file.message}`);
      } catch (error) {
        file.status = 'error'; file.message = error instanceof Error ? error.message : 'Error leyendo el documento.';
        issues.push(`${name}: ${file.message}`);
      }
    }
    if (bodies.length === 2 && bodies[0] !== bodies[1]) issues.push('El Word y el PDF contienen versiones narrativas diferentes.');
    results.push({ number, files, issues,
      ...(files.every(file => file.status === 'match') && !issues.length ? { reviewText: bodies[0] } : {}) });
  }
  // Recognised exports after the requested range are outside this review. Other documents are listed explicitly.
  const extraDocuments = names.filter(name => /\.(?:docx|pdf|gdoc)$/i.test(name) && !expectedNames.has(name) &&
    !new RegExp(`^libro-${bookNumber}-capitulo-\\d+-es\\.(docx|pdf)$`, 'i').test(name));
  return { bookNumber, through: upToChapter, directory, checkedAt: new Date().toISOString(),
    passed: results.every(ch => !ch.issues.length) && !extraDocuments.length,
    tokensUsed: 0, apiCalls: 0, chapters: results, extraDocuments,
    scope: 'Lectura completa y comparación del texto narrativo y cabeceras de los Word (.docx) y PDF locales con el manuscrito actual. No certifica maquetación visual ni calidad literaria. Los enlaces .gdoc no contienen el documento de Google y requieren una exportación local.' };
}
