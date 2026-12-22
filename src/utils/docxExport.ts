import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { BookState, ChapterData, LanguageCode } from '../types/saga';
import { mirrorExportToProjectFolder } from './localExportMirror';
import { countWords } from './storage';
import {
  normalizeEditorialTypography,
  parseInlineFormattedRuns,
  stripLeadingChapterHeading,
  isSceneBreak,
  SCENE_BREAK_TEXT,
} from './typography';

const SERIF_FONT = 'Georgia';
const SANS_FONT = 'Calibri';
const GOLD_HEX = '8A6629';
const INK_HEX = '1C1C1C';
const MUTED_HEX = '666666';
const RULE_HEX = 'D4CFC5';

function downloadDocxBlob(blob: Blob, filename: string): void {
  void blob.arrayBuffer().then((buf) => mirrorExportToProjectFolder(filename, buf));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function buildProseParagraphs(
  rawText: string,
  options?: { fontSizeHalfPt?: number; indentFirstLine?: boolean; italicAll?: boolean }
): Paragraph[] {
  const fontSize = options?.fontSizeHalfPt ?? 23; // 11.5 pt
  const indentFirstLine = options?.indentFirstLine ?? false;
  const italicAll = options?.italicAll ?? false;

  const cleanBlocks = (rawText || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}|\n/)
    .map((b) => isSceneBreak(b) ? SCENE_BREAK_TEXT : b.trim())
    .filter((b) => b.length > 0 && !/^[-*_]{3,}$/.test(b));

  if (cleanBlocks.length === 0) {
    return [
      new Paragraph({
        spacing: { after: 160, line: 320 },
        children: [
          new TextRun({
            text: '(Contenido narrativo no disponible todavía.)',
            font: SERIF_FONT,
            size: fontSize,
            italics: true,
            color: MUTED_HEX,
          }),
        ],
      }),
    ];
  }

  return cleanBlocks.map((block) => {
    const runs = parseInlineFormattedRuns(block);
    return new Paragraph({
      alignment: isSceneBreak(block) ? AlignmentType.CENTER : AlignmentType.JUSTIFIED,
      keepNext: isSceneBreak(block),
      spacing: { after: 150, line: 324 },
      indent: indentFirstLine && !isSceneBreak(block) ? { firstLine: 360 } : undefined,
      children: runs.map(
        (r) =>
          new TextRun({
            text: r.text,
            font: SERIF_FONT,
            size: fontSize,
            bold: r.bold,
            italics: italicAll || r.italics,
            color: INK_HEX,
          })
      ),
    });
  });
}

function makeRunningHeaderFooter(headerText: string) {
  return {
    headers: {
      default: new Header({
        children: [
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [
              new TextRun({
                text: normalizeEditorialTypography(headerText, {
                  stripMarkdown: true,
                  normalizeDialogueDashes: false,
                }),
                font: SANS_FONT,
                size: 16,
                color: '8A8A8A',
              }),
            ],
          }),
        ],
      }),
    },
    footers: {
      default: new Footer({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({
                text: 'Página ',
                font: SANS_FONT,
                size: 16,
                color: '8A8A8A',
              }),
              new TextRun({
                children: [PageNumber.CURRENT],
                font: SANS_FONT,
                size: 16,
                color: '8A8A8A',
              }),
              new TextRun({
                text: ' de ',
                font: SANS_FONT,
                size: 16,
                color: '8A8A8A',
              }),
              new TextRun({
                children: [PageNumber.TOTAL_PAGES],
                font: SANS_FONT,
                size: 16,
                color: '8A8A8A',
              }),
            ],
          }),
        ],
      }),
    },
  };
}

/**
 * Exports a single Phase 2 chapter as a clean, editable Word / Google Docs (.docx) file
 * preserving authentic Spanish Unicode typography (« », —) and italics.
 */
export async function exportPhase2ChapterDocx(
  book: BookState,
  chapter: ChapterData,
  lang: LanguageCode = 'ES',
  options?: { mirrorOnly?: boolean }
): Promise<void> {
  const version = chapter.versions[lang];
  if (!version?.text?.trim()) {
    throw new Error(
      `El Capítulo ${chapter.number} aún no está redactado en ${lang}. Redáctalo primero para descargarlo en Word.`
    );
  }

  const chTitle = normalizeEditorialTypography(version.translatedTitle || chapter.title, {
    stripMarkdown: true,
    normalizeDialogueDashes: false,
  });
  const wordCount = version.wordCount || countWords(version.text);
  const approxPages = Math.max(1, Math.round(wordCount / 275));
  const dateStr = new Date().toLocaleDateString('es-ES', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const bodyRaw = stripLeadingChapterHeading(version.text);
  const { headers, footers } = makeRunningHeaderFooter(
    `Trilogía «Claire y Ethan» · Libro ${book.bookNumber} · Cap. ${String(chapter.number).padStart(2, '0')} (${lang})`
  );

  const doc = new Document({
    creator: 'Orquestador Editorial · Trilogía «Claire y Ethan»',
    title: `Libro ${book.bookNumber} — Capítulo ${chapter.number}: ${chTitle}`,
    description: `Capítulo ${chapter.number} (${lang}) · POV ${chapter.pov}`,
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        headers,
        footers,
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: `FASE 2 · REVISIÓN EDITORIAL  ·  LIBRO ${book.bookNumber}  ·  EDICIÓN ${lang}`,
                font: SANS_FONT,
                size: 17,
                bold: true,
                color: GOLD_HEX,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 280 },
            border: {
              bottom: { color: RULE_HEX, space: 10, style: BorderStyle.SINGLE, size: 6 },
            },
            children: [
              new TextRun({
                text: normalizeEditorialTypography(`Trilogía «Claire y Ethan» — ${book.title}`, {
                  stripMarkdown: true,
                  normalizeDialogueDashes: false,
                }),
                font: SERIF_FONT,
                size: 21,
                italics: true,
                color: MUTED_HEX,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 120, after: 100 },
            children: [
              new TextRun({
                text: normalizeEditorialTypography(
                  `CAPÍTULO ${String(chapter.number).padStart(2, '0')}  ·  POV EXCLUSIVO: ${chapter.pov.toUpperCase()}  ·  ${chapter.timePlane.toUpperCase()}`,
                  { stripMarkdown: true, normalizeDialogueDashes: false }
                ),
                font: SANS_FONT,
                size: 18,
                bold: true,
                color: GOLD_HEX,
              }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.CENTER,
            spacing: { after: 140 },
            children: [
              new TextRun({
                text: chTitle,
                font: SERIF_FONT,
                size: 38,
                bold: true,
                color: '141414',
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 360 },
            children: [
              new TextRun({
                text: `${wordCount.toLocaleString('es-ES')} palabras (~${approxPages} págs. editoriales)  ·  ${
                  chapter.humanValidated ? 'Validado por el Editor' : 'Borrador en revisión'
                }  ·  ${dateStr}`,
                font: SANS_FONT,
                size: 17,
                color: MUTED_HEX,
              }),
            ],
          }),
          ...buildProseParagraphs(bodyRaw, { fontSizeHalfPt: 23, indentFirstLine: true }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const filename = `libro-${book.bookNumber}-capitulo-${String(chapter.number).padStart(2, '0')}-${lang.toLowerCase()}.docx`;
  if (options?.mirrorOnly) {
    await mirrorExportToProjectFolder(filename, await blob.arrayBuffer());
    return;
  }
  downloadDocxBlob(blob, filename);
}

/**
 * Exports the complete Phase 1 Dossier (Cover + 44-Chapter Escaleta Table + Ordered Mini-Libro)
 * as an editable Word / Google Docs (.docx) file.
 */
export async function exportPhase1DossierDocx(
  book: BookState,
  lang: LanguageCode = 'ES',
  fallbackEditorNotes?: string
): Promise<void> {
  if (!book.chapters || book.chapters.length === 0) {
    throw new Error(
      'Aún no hay Escaleta generada para este libro. Genera la Fase 1 primero para poder exportar a Word.'
    );
  }

  const audit = book.phase1Audit;
  const sortedChapters = [...book.chapters].sort((a, b) => a.number - b.number);
  const claireCount = sortedChapters.filter((c) => c.pov === 'Claire').length;
  const ethanCount = sortedChapters.filter((c) => c.pov === 'Ethan').length;
  const totalMiniWords = sortedChapters.reduce(
    (sum, ch) => sum + countWords(ch.miniBookExcerpts?.[lang] || ch.miniBookExcerpts?.ES || ''),
    0
  );
  const totalTargetWords = sortedChapters.reduce((sum, ch) => sum + (ch.targetWords || 2500), 0);
  const dateStr = new Date().toLocaleDateString('es-ES', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const appliedSnap = book.phase1AppliedFeedback;
  const feedbackCoverText = appliedSnap?.text?.trim() || fallbackEditorNotes?.trim() || '';

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 720, after: 120 },
      children: [
        new TextRun({
          text: `DOSSIER EDITORIAL DE FASE 1  ·  EDICIÓN ${lang}`,
          font: SANS_FONT,
          size: 18,
          bold: true,
          color: GOLD_HEX,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: 'Trilogía «Claire y Ethan»',
          font: SERIF_FONT,
          size: 28,
          italics: true,
          color: '4A4A4A',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: `LIBRO ${book.bookNumber}`,
          font: SANS_FONT,
          size: 20,
          bold: true,
          color: MUTED_HEX,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { after: 160 },
      children: [
        new TextRun({
          text: normalizeEditorialTypography(book.title, {
            stripMarkdown: true,
            normalizeDialogueDashes: false,
          }),
          font: SERIF_FONT,
          size: 48,
          bold: true,
          color: '141414',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 480 },
      children: [
        new TextRun({
          text: normalizeEditorialTypography(book.subtitle, {
            stripMarkdown: true,
            normalizeDialogueDashes: false,
          }),
          font: SERIF_FONT,
          size: 24,
          color: MUTED_HEX,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: `Agente 2A: ${audit?.agent2A?.score ?? 10}/10  ·  Agente 2B: ${audit?.agent2B?.score ?? '—'}/10`,
          font: SANS_FONT,
          size: 20,
          bold: true,
          color: '166E48',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: `Escaleta: ${sortedChapters.length} capítulos (POV Claire: ${claireCount} · POV Ethan: ${ethanCount})`,
          font: SANS_FONT,
          size: 19,
          color: '4A4A4A',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 320 },
      children: [
        new TextRun({
          text: `Meta Novela Fase 2: ~${totalTargetWords.toLocaleString('es-ES')} palabras  ·  Mini-Libro Fase 1: ${totalMiniWords.toLocaleString('es-ES')} palabras  ·  ${dateStr}`,
          font: SANS_FONT,
          size: 18,
          color: MUTED_HEX,
        }),
      ],
    }),
  ];

  if (feedbackCoverText) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 120, after: 80 },
        children: [
          new TextRun({
            text: appliedSnap
              ? `FEEDBACK APLICADO · REV. #${appliedSnap.revisionNumber}`
              : 'ÚLTIMO FEEDBACK DEL EDITOR REGISTRADO',
            font: SANS_FONT,
            size: 17,
            bold: true,
            color: GOLD_HEX,
          }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 280 },
        children: [
          new TextRun({
            text: `«${normalizeEditorialTypography(feedbackCoverText, {
              stripMarkdown: true,
              normalizeDialogueDashes: false,
            })}»`,
            font: SERIF_FONT,
            size: 19,
            italics: true,
            color: '4A453B',
          }),
        ],
      })
    );
  }

  // SECTION I: ESCALETA TABLE
  children.push(
    new Paragraph({ children: [new PageBreak()] }),
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: `SECCIÓN I  ·  LIBRO ${book.bookNumber}`,
          font: SANS_FONT,
          size: 17,
          bold: true,
          color: GOLD_HEX,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `Escaleta Dimensionada (${sortedChapters.length} Capítulos)`,
          font: SERIF_FONT,
          size: 34,
          bold: true,
          color: '141414',
        }),
      ],
    })
  );

  const tableHeaderRow = new TableRow({
    tableHeader: true,
    children: ['#', 'POV / Plano', 'Capítulo y Sinopsis', 'Microhistoria', 'Siembra y Universo', 'Meta'].map(
      (label) =>
        new TableCell({
          shading: { type: ShadingType.SOLID, color: '20232A', fill: '20232A' },
          children: [
            new Paragraph({
              spacing: { before: 60, after: 60 },
              children: [
                new TextRun({
                  text: label,
                  font: SANS_FONT,
                  size: 16,
                  bold: true,
                  color: 'FFFFFF',
                }),
              ],
            }),
          ],
        })
    ),
  });

  const tableBodyRows = sortedChapters.map((ch, idx) => {
    const shade = idx % 2 === 1 ? 'F8F7F4' : 'FFFFFF';
    const makeCell = (text: string, bold = false) =>
      new TableCell({
        shading: { type: ShadingType.SOLID, color: shade, fill: shade },
        children: [
          new Paragraph({
            spacing: { before: 50, after: 50 },
            children: [
              new TextRun({
                text: normalizeEditorialTypography(text, {
                  stripMarkdown: true,
                  normalizeDialogueDashes: false,
                }),
                font: SANS_FONT,
                size: 16,
                bold,
                color: INK_HEX,
              }),
            ],
          }),
        ],
      });

    return new TableRow({
      children: [
        makeCell(String(ch.number).padStart(2, '0'), true),
        makeCell(`${ch.pov} — ${ch.timePlane}`),
        makeCell(`${ch.title}\n${ch.synopsis}`),
        makeCell(ch.microStory),
        makeCell(
          ch.parallelCharacterNote
            ? `${ch.foreshadowingSeed}\n[Universo: ${ch.parallelCharacterNote}]`
            : ch.foreshadowingSeed
        ),
        makeCell(`${ch.targetWords.toLocaleString('es-ES')} pal.`),
      ],
    });
  });

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [tableHeaderRow, ...tableBodyRows],
    })
  );

  // SECTION II: MINI-LIBRO
  children.push(
    new Paragraph({ children: [new PageBreak()] }),
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: `SECCIÓN II  ·  MINI-LIBRO COMPLETO (${lang})`,
          font: SANS_FONT,
          size: 17,
          bold: true,
          color: GOLD_HEX,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: normalizeEditorialTypography(book.title, {
            stripMarkdown: true,
            normalizeDialogueDashes: false,
          }),
          font: SERIF_FONT,
          size: 36,
          bold: true,
          color: '141414',
        }),
      ],
    })
  );

  if (lang === 'ES' && book.miniBookOverviewEs?.trim()) {
    children.push(...buildProseParagraphs(book.miniBookOverviewEs, { fontSizeHalfPt: 22, italicAll: true }));
  }

  for (let i = 0; i < sortedChapters.length; i++) {
    const ch = sortedChapters[i];
    const rawExcerpt = ch.miniBookExcerpts?.[lang] || ch.miniBookExcerpts?.ES || '';
    const excerptWords = countWords(rawExcerpt);

    if (i > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    children.push(
      new Paragraph({
        spacing: { before: 120, after: 60 },
        children: [
          new TextRun({
            text: normalizeEditorialTypography(
              `CAPÍTULO ${String(ch.number).padStart(2, '0')}  ·  POV EXCLUSIVO: ${ch.pov.toUpperCase()}  ·  ${ch.timePlane.toUpperCase()}`,
              { stripMarkdown: true, normalizeDialogueDashes: false }
            ),
            font: SANS_FONT,
            size: 17,
            bold: true,
            color: GOLD_HEX,
          }),
        ],
      }),
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: normalizeEditorialTypography(ch.title, {
              stripMarkdown: true,
              normalizeDialogueDashes: false,
            }),
            font: SERIF_FONT,
            size: 30,
            bold: true,
            color: '141414',
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 240 },
        border: {
          bottom: { color: RULE_HEX, space: 6, style: BorderStyle.SINGLE, size: 4 },
        },
        children: [
          new TextRun({
            text: `Extracto narrativo de Fase 1 (${excerptWords.toLocaleString('es-ES')} palabras)  ·  Meta Fase 2: ${ch.targetWords.toLocaleString('es-ES')} palabras`,
            font: SANS_FONT,
            size: 16,
            color: MUTED_HEX,
          }),
        ],
      }),
      ...buildProseParagraphs(rawExcerpt, { fontSizeHalfPt: 22, indentFirstLine: true })
    );
  }

  const { headers, footers } = makeRunningHeaderFooter(
    `Trilogía «Claire y Ethan» · Libro ${book.bookNumber} · Dossier Fase 1 (${lang})`
  );

  const doc = new Document({
    creator: 'Orquestador Editorial · Trilogía «Claire y Ethan»',
    title: `Dossier Fase 1 — Libro ${book.bookNumber}: ${book.title}`,
    sections: [
      {
        properties: {
          page: { margin: { top: 1200, right: 1200, bottom: 1200, left: 1200 } },
        },
        headers,
        footers,
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const filename = `dossier-fase1-libro-${book.bookNumber}-claire-y-ethan-${lang.toLowerCase()}.docx`;
  downloadDocxBlob(blob, filename);
}

/**
 * Exports the complete unified Phase 3 book (or drafted chapters in Export tab)
 * as a publication-ready Word / Google Docs (.docx) file with proper Headings & page breaks
 * for effortless future book assembly in Word, Google Docs, Vellum, Scrivener, or Amazon KDP.
 */
export async function exportPhase3FinalBookDocx(
  book: BookState,
  lang: LanguageCode = 'ES'
): Promise<void> {
  const sortedChapters = [...book.chapters].sort((a, b) => a.number - b.number);
  const writtenChapters = sortedChapters.filter((ch) => Boolean(ch.versions[lang]?.text?.trim()));
  if (writtenChapters.length === 0) {
    throw new Error(
      `No hay capítulos redactados en ${lang} para ensamblar el libro final en Word (.docx).`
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

  const children: Paragraph[] = [
    // COVER PAGE
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 1200, after: 200 },
      children: [
        new TextRun({
          text: normalizeEditorialTypography(
            assembly.seriesLabel || `TRILOGÍA «CLAIRE Y ETHAN» · LIBRO ${book.bookNumber}`,
            { stripMarkdown: true, normalizeDialogueDashes: false }
          ).toUpperCase(),
          font: SANS_FONT,
          size: 19,
          bold: true,
          color: GOLD_HEX,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { before: 480, after: 200 },
      children: [
        new TextRun({
          text: normalizeEditorialTypography(assembly.coverTitle || book.title, {
            stripMarkdown: true,
            normalizeDialogueDashes: false,
          }),
          font: SERIF_FONT,
          size: 56,
          bold: true,
          color: '121212',
        }),
      ],
    }),
  ];

  if (assembly.coverSubtitle?.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 360 },
        children: [
          new TextRun({
            text: normalizeEditorialTypography(assembly.coverSubtitle, {
              stripMarkdown: true,
              normalizeDialogueDashes: false,
            }),
            font: SERIF_FONT,
            size: 26,
            italics: true,
            color: '4A4A4A',
          }),
        ],
      })
    );
  }

  if (assembly.tagline?.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 400, after: 600 },
        children: [
          new TextRun({
            text: normalizeEditorialTypography(assembly.tagline, {
              stripMarkdown: true,
              normalizeDialogueDashes: false,
            }),
            font: SANS_FONT,
            size: 19,
            color: GOLD_HEX,
          }),
        ],
      })
    );
  }

  if (assembly.authorName?.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 960, after: 120 },
        children: [
          new TextRun({
            text: normalizeEditorialTypography(assembly.authorName, {
              stripMarkdown: true,
              normalizeDialogueDashes: false,
            }),
            font: SERIF_FONT,
            size: 30,
            bold: true,
            color: '1E1E1E',
          }),
        ],
      })
    );
  }

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: `Edición ${lang} · ${writtenChapters.length} capítulos`,
          font: SANS_FONT,
          size: 17,
          color: MUTED_HEX,
        }),
      ],
    })
  );

  // CREDITS PAGE
  if (assembly.creditsPage?.trim()) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        spacing: { after: 160 },
        children: [
          new TextRun({
            text: 'PÁGINA DE CRÉDITOS',
            font: SANS_FONT,
            size: 17,
            bold: true,
            color: GOLD_HEX,
          }),
        ],
      }),
      ...buildProseParagraphs(assembly.creditsPage, { fontSizeHalfPt: 20 })
    );
  }

  // DEDICATION
  if (assembly.dedication?.trim()) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 2200, after: 200 },
        children: [
          new TextRun({
            text: normalizeEditorialTypography(assembly.dedication, {
              stripMarkdown: true,
              normalizeDialogueDashes: false,
            }),
            font: SERIF_FONT,
            size: 26,
            italics: true,
            color: '333333',
          }),
        ],
      })
    );
  }

  // PROLOGUE
  if (assembly.prologue?.trim()) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        spacing: { before: 240, after: 320 },
        children: [
          new TextRun({
            text: 'Prólogo',
            font: SERIF_FONT,
            size: 36,
            bold: true,
            color: '141414',
          }),
        ],
      }),
      ...buildProseParagraphs(assembly.prologue, { fontSizeHalfPt: 23, indentFirstLine: true })
    );
  }

  // CHAPTER INDEX
  if (assembly.includeChapterIndex) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 120, after: 280 },
        children: [
          new TextRun({
            text: 'Índice de Capítulos',
            font: SERIF_FONT,
            size: 34,
            bold: true,
            color: '141414',
          }),
        ],
      })
    );

    for (const ch of writtenChapters) {
      const chTitle = normalizeEditorialTypography(
        ch.versions[lang]?.translatedTitle || ch.title,
        { stripMarkdown: true, normalizeDialogueDashes: false }
      );
      children.push(
        new Paragraph({
          spacing: { after: 100 },
          children: [
            new TextRun({
              text: `Capítulo ${String(ch.number).padStart(2, '0')} — ${chTitle}${
                assembly.includePovInIndex ? `  (POV ${ch.pov})` : ''
              }`,
              font: SERIF_FONT,
              size: 22,
              color: '262626',
            }),
          ],
        })
      );
    }
  }

  // ALL WRITTEN CHAPTERS
  for (const ch of writtenChapters) {
    const version = ch.versions[lang]!;
    const chTitle = normalizeEditorialTypography(version.translatedTitle || ch.title, {
      stripMarkdown: true,
      normalizeDialogueDashes: false,
    });
    const bodyRaw = stripLeadingChapterHeading(version.text);

    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 320, after: 100 },
        children: [
          new TextRun({
            text: `CAPÍTULO ${String(ch.number).padStart(2, '0')}  ·  POV ${ch.pov.toUpperCase()}`,
            font: SANS_FONT,
            size: 17,
            bold: true,
            color: GOLD_HEX,
          }),
        ],
      }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        spacing: { after: 360 },
        children: [
          new TextRun({
            text: chTitle,
            font: SERIF_FONT,
            size: 36,
            bold: true,
            color: '141414',
          }),
        ],
      }),
      ...buildProseParagraphs(bodyRaw, { fontSizeHalfPt: 23, indentFirstLine: true })
    );
  }

  // EPILOGUE
  if (assembly.epilogue?.trim()) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        spacing: { before: 240, after: 320 },
        children: [
          new TextRun({
            text: 'Epílogo',
            font: SERIF_FONT,
            size: 36,
            bold: true,
            color: '141414',
          }),
        ],
      }),
      ...buildProseParagraphs(assembly.epilogue, { fontSizeHalfPt: 23, indentFirstLine: true })
    );
  }

  // AUTHOR NOTE
  if (assembly.authorNote?.trim()) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        spacing: { before: 240, after: 320 },
        children: [
          new TextRun({
            text: 'Nota del Autor',
            font: SERIF_FONT,
            size: 36,
            bold: true,
            color: '141414',
          }),
        ],
      }),
      ...buildProseParagraphs(assembly.authorNote, { fontSizeHalfPt: 23, indentFirstLine: true })
    );
  }

  const { headers, footers } = makeRunningHeaderFooter(
    `${assembly.coverTitle || book.title} · Trilogía «Claire y Ethan» · Libro ${book.bookNumber}`
  );

  const doc = new Document({
    creator: assembly.authorName || 'Orquestador Editorial · Trilogía «Claire y Ethan»',
    title: assembly.coverTitle || book.title,
    sections: [
      {
        properties: {
          page: { margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } },
        },
        headers,
        footers,
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const filename = `libro-${book.bookNumber}-claire-y-ethan-edicion-final-${lang.toLowerCase()}.docx`;
  downloadDocxBlob(blob, filename);
}
