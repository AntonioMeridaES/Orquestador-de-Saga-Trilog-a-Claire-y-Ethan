import JSZip from 'jszip';
import type { BookState, LanguageCode } from '../types/saga';
import { mirrorExportToProjectFolder } from './localExportMirror';
import {
  isSceneBreak,
  normalizeEditorialTypography,
  parseInlineFormattedRuns,
  SCENE_BREAK_TEXT,
  stripLeadingChapterHeading,
} from './typography';

const LANG_MAP: Record<LanguageCode, string> = {
  ES: 'es',
  EN: 'en',
  DE: 'de',
  FR: 'fr',
  IT: 'it',
  PT: 'pt',
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineRunsToXhtml(line: string): string {
  const runs = parseInlineFormattedRuns(line);
  return runs
    .map((run) => {
      const escaped = escapeXml(run.text);
      if (run.bold && run.italics) return `<strong><em>${escaped}</em></strong>`;
      if (run.bold) return `<strong>${escaped}</strong>`;
      if (run.italics) return `<em>${escaped}</em>`;
      return escaped;
    })
    .join('');
}

function proseToXhtmlParagraphs(rawText: string): string {
  const normalized = normalizeEditorialTypography(rawText, {
    stripMarkdown: false,
    normalizeDialogueDashes: true,
  });

  const blocks = normalized
    .split(/\n{2,}|\n/)
    .map((b) => (isSceneBreak(b) ? SCENE_BREAK_TEXT : b.trim()))
    .filter((b) => b.length > 0 && !/^[-*_]{3,}$/.test(b));

  if (blocks.length === 0) {
    return '<p class="muted">(Contenido narrativo no disponible todavía.)</p>';
  }

  return blocks
    .map((block) => {
      if (isSceneBreak(block)) {
        return '<p class="scene-break">* * *</p>';
      }
      const cleanLine = block.replace(/^#{1,6}\s+/, '');
      const isDialogue = cleanLine.startsWith('—');
      return `<p${isDialogue ? ' class="dialogue"' : ''}>${renderInlineRunsToXhtml(cleanLine)}</p>`;
    })
    .join('\n    ');
}

function wrapXhtmlDocument(title: string, xmlLang: string, bodyContent: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${xmlLang}" lang="${xmlLang}">
<head>
  <meta charset="utf-8" />
  <title>${escapeXml(title)}</title>
  <link rel="stylesheet" type="text/css" href="styles.css" />
</head>
<body>
${bodyContent}
</body>
</html>
`;
}

export interface EpubArchiveResult {
  filename: string;
  bytes: Uint8Array;
  chapterCount: number;
}

/**
 * Builds a standards-compliant EPUB 3.0 archive in memory with uncompressed mimetype,
 * META-INF/container.xml, OEBPS/content.opf, nav.xhtml, toc.xhtml, styles.css, and
 * UTF-8 XHTML5 chapters preserving Spanish typography (« » and —).
 */
export async function buildEpubArchive(
  book: BookState,
  lang: LanguageCode = 'ES'
): Promise<EpubArchiveResult> {
  const sortedChapters = [...book.chapters].sort((a, b) => a.number - b.number);
  const writtenChapters = sortedChapters.filter((ch) => Boolean(ch.versions[lang]?.text?.trim()));
  if (writtenChapters.length === 0) {
    throw new Error(
      `No hay capítulos redactados en ${lang} para ensamblar el libro final en EPUB.`
    );
  }

  const assembly = book.assembly || {
    coverTitle: book.title,
    coverSubtitle: book.subtitle,
    authorName: '',
    tagline: 'Trilogía «Claire y Ethan» · Boston & Seattle',
    seriesLabel: `Trilogía «Claire y Ethan» · Libro ${book.bookNumber}`,
    creditsPage: '',
    dedication: '',
    prologue: '',
    includeChapterIndex: true,
    includePovInIndex: true,
    epilogue: '',
    authorNote: '',
  };

  const xmlLang = LANG_MAP[lang] || 'es';
  const bookTitle = normalizeEditorialTypography(assembly.coverTitle || book.title, {
    stripMarkdown: true,
    normalizeDialogueDashes: false,
  });
  const bookSubtitle = normalizeEditorialTypography(assembly.coverSubtitle || book.subtitle || '', {
    stripMarkdown: true,
    normalizeDialogueDashes: false,
  });
  const authorName = normalizeEditorialTypography(assembly.authorName || 'Autor', {
    stripMarkdown: true,
    normalizeDialogueDashes: false,
  });
  const seriesLabel = normalizeEditorialTypography(
    assembly.seriesLabel || `Trilogía «Claire y Ethan» · Libro ${book.bookNumber}`,
    { stripMarkdown: true, normalizeDialogueDashes: false }
  );

  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const bookUuid = `urn:uuid:claire-ethan-libro-${book.bookNumber}-${lang.toLowerCase()}`;

  const zip = new JSZip();
  // EPUB 3.0 requires mimetype to be the first entry and stored uncompressed (STORE)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>
`
  );

  const stylesCss = `body {
  font-family: Georgia, "Times New Roman", Times, serif;
  font-size: 1em;
  line-height: 1.65;
  color: #1a1a1a;
  margin: 5% 6%;
  text-align: justify;
}
h1, h2, h3 {
  font-weight: bold;
  text-align: center;
  line-height: 1.25;
  color: #111111;
}
.eyebrow {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  font-size: 0.78em;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #7d6030;
  text-align: center;
  margin-bottom: 0.6em;
}
.cover-page {
  text-align: center;
  margin-top: 16%;
}
.cover-title {
  font-size: 2em;
  margin: 0.5em 0 0.35em 0;
}
.cover-subtitle {
  font-style: italic;
  font-size: 1.05em;
  color: #4d4d4d;
  margin: 0 0 1.4em 0;
  text-align: center;
  text-indent: 0;
}
.cover-author {
  font-weight: bold;
  font-size: 1.15em;
  margin-top: 3em;
  text-align: center;
  text-indent: 0;
}
.chapter-header {
  margin-top: 2em;
  margin-bottom: 2em;
  text-align: center;
}
.chapter-title {
  font-size: 1.5em;
  margin: 0.25em 0 0.6em 0;
}
hr.editorial-rule {
  width: 3.5em;
  border: none;
  border-top: 1px solid #c8c2b6;
  margin: 0.8em auto 1.4em auto;
}
p {
  margin: 0 0 0.45em 0;
  text-indent: 1.4em;
}
p.dialogue {
  text-indent: 1.2em;
}
p.scene-break {
  text-align: center;
  text-indent: 0;
  margin: 1.2em 0;
  letter-spacing: 0.25em;
  color: #555555;
}
p.muted {
  font-style: italic;
  color: #666666;
  text-indent: 0;
}
.dedication {
  font-style: italic;
  text-align: center;
  margin-top: 28%;
  text-indent: 0;
}
.credits p {
  font-size: 0.9em;
  text-indent: 0;
  text-align: left;
  margin-bottom: 0.7em;
}
nav#toc ol, .toc-list {
  list-style: none;
  padding-left: 0;
}
nav#toc li, .toc-list li {
  margin: 0.5em 0;
  text-indent: 0;
}
`;

  zip.file('OEBPS/styles.css', stylesCss);

  interface SpineEntry {
    id: string;
    href: string;
    title: string;
    inToc: boolean;
  }
  const spineEntries: SpineEntry[] = [];

  // Cover page
  const coverBody = `  <section class="cover-page" epub:type="cover">
    <p class="eyebrow">${escapeXml(seriesLabel)}</p>
    <h1 class="cover-title">${escapeXml(bookTitle)}</h1>
    ${bookSubtitle ? `<p class="cover-subtitle">${escapeXml(bookSubtitle)}</p>` : ''}
    ${assembly.tagline?.trim() ? `<p class="eyebrow">${escapeXml(normalizeEditorialTypography(assembly.tagline, { stripMarkdown: true, normalizeDialogueDashes: false }))}</p>` : ''}
    ${assembly.authorName?.trim() ? `<p class="cover-author">${escapeXml(authorName)}</p>` : ''}
  </section>`;
  zip.file('OEBPS/cover.xhtml', wrapXhtmlDocument(bookTitle, xmlLang, coverBody));
  spineEntries.push({ id: 'cover-page', href: 'cover.xhtml', title: 'Portada', inToc: false });

  // Credits
  if (assembly.creditsPage?.trim()) {
    const creditsBody = `  <section class="credits" epub:type="copyright-page">
    <p class="eyebrow">Página de Créditos</p>
    <hr class="editorial-rule" />
    ${proseToXhtmlParagraphs(assembly.creditsPage)}
  </section>`;
    zip.file('OEBPS/credits.xhtml', wrapXhtmlDocument('Créditos', xmlLang, creditsBody));
    spineEntries.push({ id: 'credits', href: 'credits.xhtml', title: 'Créditos', inToc: true });
  }

  // Dedication
  if (assembly.dedication?.trim()) {
    const dedBody = `  <section epub:type="dedication">
    <p class="dedication">${escapeXml(normalizeEditorialTypography(assembly.dedication, { stripMarkdown: true, normalizeDialogueDashes: false }))}</p>
  </section>`;
    zip.file('OEBPS/dedication.xhtml', wrapXhtmlDocument('Dedicatoria', xmlLang, dedBody));
    spineEntries.push({ id: 'dedication', href: 'dedication.xhtml', title: 'Dedicatoria', inToc: true });
  }

  // Prologue
  if (assembly.prologue?.trim()) {
    const proBody = `  <section epub:type="prologue">
    <div class="chapter-header">
      <p class="eyebrow">Introducción</p>
      <h1 class="chapter-title">Prólogo</h1>
      <hr class="editorial-rule" />
    </div>
    ${proseToXhtmlParagraphs(assembly.prologue)}
  </section>`;
    zip.file('OEBPS/prologue.xhtml', wrapXhtmlDocument('Prólogo', xmlLang, proBody));
    spineEntries.push({ id: 'prologue', href: 'prologue.xhtml', title: 'Prólogo', inToc: true });
  }

  // Chapters
  for (const ch of writtenChapters) {
    const version = ch.versions[lang]!;
    const rawTitle = version.translatedTitle || ch.title;
    const chTitle = normalizeEditorialTypography(rawTitle, {
      stripMarkdown: true,
      normalizeDialogueDashes: false,
    });
    const numStr = String(ch.number).padStart(2, '0');
    const href = `chap-${numStr}.xhtml`;
    const bodyText = stripLeadingChapterHeading(version.text);

    const chBody = `  <section epub:type="chapter">
    <div class="chapter-header">
      <p class="eyebrow">Capítulo ${numStr} · POV ${escapeXml(ch.pov)}</p>
      <h1 class="chapter-title">${escapeXml(chTitle)}</h1>
      <hr class="editorial-rule" />
    </div>
    ${proseToXhtmlParagraphs(bodyText)}
  </section>`;

    zip.file(`OEBPS/${href}`, wrapXhtmlDocument(`Capítulo ${numStr} — ${chTitle}`, xmlLang, chBody));
    spineEntries.push({
      id: `chap-${numStr}`,
      href,
      title: `Capítulo ${numStr} — ${chTitle}${assembly.includePovInIndex ? ` (POV ${ch.pov})` : ''}`,
      inToc: true,
    });
  }

  // Epilogue
  if (assembly.epilogue?.trim()) {
    const epiBody = `  <section epub:type="epilogue">
    <div class="chapter-header">
      <p class="eyebrow">Cierre del Volumen</p>
      <h1 class="chapter-title">Epílogo</h1>
      <hr class="editorial-rule" />
    </div>
    ${proseToXhtmlParagraphs(assembly.epilogue)}
  </section>`;
    zip.file('OEBPS/epilogue.xhtml', wrapXhtmlDocument('Epílogo', xmlLang, epiBody));
    spineEntries.push({ id: 'epilogue', href: 'epilogue.xhtml', title: 'Epílogo', inToc: true });
  }

  // Author Note
  if (assembly.authorNote?.trim()) {
    const noteBody = `  <section epub:type="afterword">
    <div class="chapter-header">
      <p class="eyebrow">Despedida</p>
      <h1 class="chapter-title">Nota del Autor</h1>
      <hr class="editorial-rule" />
    </div>
    ${proseToXhtmlParagraphs(assembly.authorNote)}
  </section>`;
    zip.file('OEBPS/author-note.xhtml', wrapXhtmlDocument('Nota del Autor', xmlLang, noteBody));
    spineEntries.push({ id: 'author-note', href: 'author-note.xhtml', title: 'Nota del Autor', inToc: true });
  }

  const tocItems = spineEntries
    .filter((entry) => entry.inToc)
    .map((entry) => `      <li><a href="${entry.href}">${escapeXml(entry.title)}</a></li>`)
    .join('\n');

  // EPUB 3.0 Navigation Document (nav.xhtml)
  const navBody = `  <nav epub:type="toc" id="toc">
    <h1>Índice</h1>
    <ol>
${tocItems}
    </ol>
  </nav>`;
  zip.file('OEBPS/nav.xhtml', wrapXhtmlDocument('Índice', xmlLang, navBody));

  // Readable Table of Contents page (toc.xhtml)
  const tocBody = `  <section epub:type="toc">
    <div class="chapter-header">
      <p class="eyebrow">Contenido</p>
      <h1 class="chapter-title">Índice de Capítulos</h1>
      <hr class="editorial-rule" />
    </div>
    <ol class="toc-list">
${tocItems}
    </ol>
  </section>`;
  zip.file('OEBPS/toc.xhtml', wrapXhtmlDocument('Índice de Capítulos', xmlLang, tocBody));

  const manifestItems = [
    '    <item id="css" href="styles.css" media-type="text/css" />',
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />',
    '    <item id="toc-page" href="toc.xhtml" media-type="application/xhtml+xml" />',
    ...spineEntries.map(
      (entry) =>
        `    <item id="${entry.id}" href="${entry.href}" media-type="application/xhtml+xml" />`
    ),
  ].join('\n');

  const spineRefs: string[] = [];
  for (const entry of spineEntries) {
    spineRefs.push(`    <itemref idref="${entry.id}" />`);
    if (entry.id === 'cover-page' && assembly.includeChapterIndex) {
      spineRefs.push('    <itemref idref="toc-page" />');
    }
  }

  const contentOpf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${xmlLang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${escapeXml(bookUuid)}</dc:identifier>
    <dc:title>${escapeXml(bookTitle)}</dc:title>
    <dc:language>${xmlLang}</dc:language>
    <dc:creator>${escapeXml(authorName)}</dc:creator>
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
${manifestItems}
  </manifest>
  <spine>
${spineRefs.join('\n')}
  </spine>
</package>
`;
  zip.file('OEBPS/content.opf', contentOpf);

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    mimeType: 'application/epub+zip',
  });

  const filename = `libro-${book.bookNumber}-claire-y-ethan-edicion-final-${lang.toLowerCase()}.epub`;
  return { filename, bytes, chapterCount: writtenChapters.length };
}

/**
 * Exports the complete Phase 3 book in EPUB 3.0 format, triggers browser download,
 * and mirrors to libros/libro-{N}/ via mirrorExportToProjectFolder.
 */
export async function exportPhase3FinalBookEpub(
  book: BookState,
  lang: LanguageCode = 'ES'
): Promise<void> {
  const { filename, bytes } = await buildEpubArchive(book, lang);
  void mirrorExportToProjectFolder(filename, bytes);

  if (typeof document !== 'undefined') {
    const blob = new Blob([bytes as BlobPart], { type: 'application/epub+zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
