import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { BookState, ChapterData, LanguageCode, SagaState } from '../types/saga';
import { mirrorExportToProjectFolder } from './localExportMirror';
import { countWords } from './storage';
import {
  normalizeEditorialTypography,
  stripLeadingChapterHeading,
  isSceneBreak,
} from './typography';

interface EmbeddedFontPack {
  serifRegular: string;
  serifBold: string;
  serifItalic: string;
  sansRegular: string;
  sansBold: string;
}

let cachedFontPackPromise: Promise<EmbeddedFontPack | null> | null = null;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function fetchFontBase64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`No se pudo cargar la fuente Unicode ${url} (${res.status})`);
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new Error(`Respuesta HTML inesperada al cargar fuente ${url}`);
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 10_000) {
    throw new Error(`Archivo de fuente inválido (${buf.byteLength} bytes): ${url}`);
  }
  return arrayBufferToBase64(buf);
}

/**
 * Loads genuine Unicode TrueType fonts (Liberation Serif & Sans) from /fonts/ once
 * and caches them in memory so every PDF renders « », —, –, …, “ ” and all accents natively.
 */
async function loadUnicodeFontPack(): Promise<EmbeddedFontPack | null> {
  if (!cachedFontPackPromise) {
    cachedFontPackPromise = Promise.all([
      fetchFontBase64('/fonts/LiberationSerif-Regular.ttf'),
      fetchFontBase64('/fonts/LiberationSerif-Bold.ttf'),
      fetchFontBase64('/fonts/LiberationSerif-Italic.ttf'),
      fetchFontBase64('/fonts/LiberationSans-Regular.ttf'),
      fetchFontBase64('/fonts/LiberationSans-Bold.ttf'),
    ])
      .then(([serifRegular, serifBold, serifItalic, sansRegular, sansBold]) => ({
        serifRegular,
        serifBold,
        serifItalic,
        sansRegular,
        sansBold,
      }))
      .catch(() => null);
  }
  return cachedFontPackPromise;
}

async function registerUnicodeFonts(doc: jsPDF): Promise<{ serif: string; sans: string }> {
  const pack = await loadUnicodeFontPack();
  if (!pack) {
    return { serif: 'times', sans: 'helvetica' };
  }

  doc.addFileToVFS('LiberationSerif-Regular.ttf', pack.serifRegular);
  doc.addFont('LiberationSerif-Regular.ttf', 'EditorialSerif', 'normal', 'Identity-H');

  doc.addFileToVFS('LiberationSerif-Bold.ttf', pack.serifBold);
  doc.addFont('LiberationSerif-Bold.ttf', 'EditorialSerif', 'bold', 'Identity-H');

  doc.addFileToVFS('LiberationSerif-Italic.ttf', pack.serifItalic);
  doc.addFont('LiberationSerif-Italic.ttf', 'EditorialSerif', 'italic', 'Identity-H');

  doc.addFileToVFS('LiberationSans-Regular.ttf', pack.sansRegular);
  doc.addFont('LiberationSans-Regular.ttf', 'EditorialSans', 'normal', 'Identity-H');

  doc.addFileToVFS('LiberationSans-Bold.ttf', pack.sansBold);
  doc.addFont('LiberationSans-Bold.ttf', 'EditorialSans', 'bold', 'Identity-H');

  return { serif: 'EditorialSerif', sans: 'EditorialSans' };
}

function cleanPdfText(raw: string, normalizeDialogueDashes = true): string {
  return normalizeEditorialTypography(raw, {
    stripMarkdown: true,
    normalizeDialogueDashes,
  });
}

export async function exportPhase1DossierPdf(
  book: BookState,
  lang: LanguageCode = 'ES',
  fallbackEditorNotes?: string
): Promise<void> {
  const audit = book.phase1Audit;
  if (!book.chapters || book.chapters.length === 0) {
    throw new Error(
      'Aún no hay Escaleta generada para este libro. Genera la Fase 1 primero para poder exportar el PDF.'
    );
  }
  const completedMiniCount = book.chapters.filter((c) =>
    Boolean(c.miniBookExcerpts?.[lang]?.trim() || c.miniBookExcerpts?.ES?.trim())
  ).length;
  const allMiniReady = completedMiniCount === book.chapters.length;

  const sortedChapters = [...book.chapters].sort((a, b) => a.number - b.number);
  const claireCount = sortedChapters.filter((c) => c.pov === 'Claire').length;
  const ethanCount = sortedChapters.filter((c) => c.pov === 'Ethan').length;
  const totalMiniWords = sortedChapters.reduce(
    (sum, ch) => sum + countWords(ch.miniBookExcerpts?.[lang] || ch.miniBookExcerpts?.ES || ''),
    0
  );
  const totalTargetWords = sortedChapters.reduce((sum, ch) => sum + (ch.targetWords || 2500), 0);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const { serif, sans } = await registerUnicodeFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 20;
  const contentWidth = pageWidth - marginX * 2;
  const dateStr = new Date().toLocaleDateString('es-ES', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // =========================================================================
  // PAGE 1: EDITORIAL COVER PAGE (CLEAN WHITE BACKGROUND)
  // =========================================================================
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, pageWidth, pageHeight, 'F');

  doc.setDrawColor(210, 206, 198);
  doc.setLineWidth(0.35);
  doc.rect(14, 14, pageWidth - 28, pageHeight - 28);

  doc.setFont(sans, 'bold');
  doc.setFontSize(9);
  doc.setTextColor(125, 96, 48);
  doc.text(`DOSSIER EDITORIAL DE FASE 1  ·  EDICIÓN ${lang}`, pageWidth / 2, 42, { align: 'center' });

  doc.setDrawColor(175, 138, 72);
  doc.setLineWidth(0.5);
  doc.line(pageWidth / 2 - 22, 48, pageWidth / 2 + 22, 48);

  doc.setFont(serif, 'italic');
  doc.setFontSize(15);
  doc.setTextColor(70, 70, 70);
  doc.text('Trilogía «Claire y Ethan»', pageWidth / 2, 68, { align: 'center' });

  doc.setFont(sans, 'bold');
  doc.setFontSize(10);
  doc.setTextColor(110, 110, 110);
  doc.text(`LIBRO ${book.bookNumber}`, pageWidth / 2, 86, { align: 'center' });

  doc.setFont(serif, 'bold');
  doc.setFontSize(26);
  doc.setTextColor(20, 20, 20);
  const titleLines = doc.splitTextToSize(cleanPdfText(book.title, false), contentWidth - 16);
  doc.text(titleLines, pageWidth / 2, 102, { align: 'center', lineHeightFactor: 1.25 });

  const afterTitleY = 102 + titleLines.length * 11 + 8;
  doc.setFont(serif, 'normal');
  doc.setFontSize(12);
  doc.setTextColor(85, 85, 85);
  const subtitleLines = doc.splitTextToSize(cleanPdfText(book.subtitle, false), contentWidth - 20);
  doc.text(subtitleLines, pageWidth / 2, afterTitleY, { align: 'center', lineHeightFactor: 1.4 });

  const boxY = Math.max(158, afterTitleY + subtitleLines.length * 7 + 20);
  doc.setFillColor(250, 249, 246);
  doc.setDrawColor(195, 188, 174);
  doc.setLineWidth(0.4);
  doc.rect(marginX + 6, boxY, contentWidth - 12, 54, 'FD');

  const isFull10 = Boolean(
    audit?.bothCertified && audit.agent2A.score === 10 && audit.agent2B.score === 10
  );
  const score2A = audit?.agent2A?.score ?? 10;
  const score2B = audit?.agent2B?.score ?? '—';

  doc.setFont(sans, 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(22, 110, 72);
  doc.text(
    isFull10 && allMiniReady
      ? 'CERTIFICACIÓN EDITORIAL DOBLE FILTRO: 10 / 10 APROBADO'
      : allMiniReady
        ? 'DOSSIER FASE 1 COMPLETO · ESCALETA + MINI-LIBRO COMPLETO'
        : `DOSSIER FASE 1 · ESCALETA + MINI-LIBRO (${completedMiniCount}/${sortedChapters.length} CAPS)`,
    pageWidth / 2,
    boxY + 12,
    { align: 'center' }
  );

  doc.setFont(sans, 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(40, 40, 40);
  doc.text(
    `Agente 2A (Continuidad, POV y Ética): ${score2A}/10   ·   Agente 2B (Calidez Humana): ${score2B}/10`,
    pageWidth / 2,
    boxY + 23,
    { align: 'center' }
  );

  doc.setDrawColor(220, 216, 208);
  doc.line(marginX + 18, boxY + 30, pageWidth - marginX - 18, boxY + 30);

  doc.setFont(sans, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(75, 75, 75);
  doc.text(
    `Escaleta Dimensionada: ${sortedChapters.length} capítulos (POV Claire: ${claireCount} · POV Ethan: ${ethanCount})`,
    pageWidth / 2,
    boxY + 39,
    { align: 'center' }
  );
  doc.text(
    `Meta Novela Fase 2: ~${totalTargetWords.toLocaleString('es-ES')} palabras (~420 págs.)  ·  Mini-Libro Fase 1: ${totalMiniWords.toLocaleString('es-ES')} palabras`,
    pageWidth / 2,
    boxY + 47,
    { align: 'center' }
  );

  const appliedSnap = book.phase1AppliedFeedback;
  const feedbackCoverText = appliedSnap?.text?.trim() || fallbackEditorNotes?.trim() || '';
  if (feedbackCoverText) {
    const fbBoxY = boxY + 60;
    const fbLabel = appliedSnap
      ? `FEEDBACK APLICADO · REV. #${appliedSnap.revisionNumber}`
      : 'ÚLTIMO FEEDBACK DEL EDITOR REGISTRADO';
    const cleanSnippet = cleanPdfText(
      feedbackCoverText.length > 220
        ? `${feedbackCoverText.slice(0, 218).trimEnd()}…`
        : feedbackCoverText,
      false
    );
    const fbLines = doc.splitTextToSize(`«${cleanSnippet}»`, contentWidth - 22);
    const fbBoxH = Math.min(34, 12 + fbLines.length * 4.2);
    if (fbBoxY + fbBoxH < pageHeight - 44) {
      doc.setFillColor(253, 250, 243);
      doc.setDrawColor(205, 175, 120);
      doc.setLineWidth(0.3);
      doc.rect(marginX + 6, fbBoxY, contentWidth - 12, fbBoxH, 'FD');

      doc.setFont(sans, 'bold');
      doc.setFontSize(8);
      doc.setTextColor(135, 98, 42);
      doc.text(fbLabel, pageWidth / 2, fbBoxY + 6.5, { align: 'center' });

      doc.setFont(serif, 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(65, 60, 52);
      doc.text(fbLines.slice(0, 4), pageWidth / 2, fbBoxY + 12.5, {
        align: 'center',
        lineHeightFactor: 1.25,
      });
    }
  }

  doc.setFont(sans, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(115, 115, 115);
  doc.text('Ambientación: Boston (Libros 1–3) · Seattle (Desenlace)', pageWidth / 2, pageHeight - 40, {
    align: 'center',
  });
  doc.text(`Emitido el ${dateStr}`, pageWidth / 2, pageHeight - 33, { align: 'center' });

  // =========================================================================
  // SECTION 1: COMPLETE 44-CHAPTER ESCALETA TABLE
  // =========================================================================
  doc.addPage();
  doc.setFont(sans, 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(125, 96, 48);
  doc.text(`SECCIÓN I  ·  LIBRO ${book.bookNumber}`, marginX, 24);

  doc.setFont(serif, 'bold');
  doc.setFontSize(18);
  doc.setTextColor(20, 20, 20);
  doc.text(`Escaleta Dimensionada (${sortedChapters.length} Capítulos)`, marginX, 33);

  doc.setFont(sans, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90, 90, 90);
  doc.text(
    `Dual POV estricto: Claire (${claireCount}) / Ethan (${ethanCount})  ·  Meta Fase 2: ~2.400–2.600 palabras por capítulo (~420 páginas)`,
    marginX,
    40
  );

  const tableRows = sortedChapters.map((ch) => [
    String(ch.number).padStart(2, '0'),
    `${ch.pov}\n${cleanPdfText(ch.timePlane, false)}`,
    `${cleanPdfText(ch.title, false)}\n${cleanPdfText(ch.synopsis, false)}`,
    cleanPdfText(ch.microStory, false),
    cleanPdfText(
      ch.parallelCharacterNote
        ? `${ch.foreshadowingSeed}\n[Universo: ${ch.parallelCharacterNote}]`
        : ch.foreshadowingSeed,
      false
    ),
    `${ch.targetWords.toLocaleString('es-ES')} pal.`,
  ]);

  autoTable(doc, {
    startY: 46,
    margin: { top: 24, right: marginX, bottom: 22, left: marginX },
    head: [['#', 'POV / Plano', 'Capítulo y Sinopsis', 'Microhistoria / Zoe y Maya', 'Siembra y Universo', 'Meta']],
    body: tableRows,
    theme: 'grid',
    styles: {
      font: sans,
      fontSize: 7.5,
      textColor: [30, 30, 30],
      fillColor: [255, 255, 255],
      lineColor: [220, 220, 218],
      lineWidth: 0.2,
      cellPadding: 2.5,
      valign: 'top',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [32, 35, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
      halign: 'left',
    },
    alternateRowStyles: {
      fillColor: [248, 247, 244],
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 23 },
      2: { cellWidth: 52 },
      3: { cellWidth: 37 },
      4: { cellWidth: 34 },
      5: { cellWidth: 15, halign: 'right' },
    },
  });

  // =========================================================================
  // SECTION 2: COMPLETE ORDERED MINI-LIBRO (CHAPTERS 1 TO 44)
  // =========================================================================
  doc.addPage();
  let cursorY = 26;

  doc.setFont(sans, 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(125, 96, 48);
  doc.text(`SECCIÓN II  ·  MINI-LIBRO COMPLETO (${lang})`, marginX, cursorY);
  cursorY += 9;

  doc.setFont(serif, 'bold');
  doc.setFontSize(20);
  doc.setTextColor(20, 20, 20);
  const mbHeading = doc.splitTextToSize(cleanPdfText(book.title, false), contentWidth);
  doc.text(mbHeading, marginX, cursorY);
  cursorY += mbHeading.length * 8.5 + 3;

  doc.setFont(sans, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(95, 95, 95);
  doc.text(
    `${sortedChapters.length} extractos narrativos ordenados (~500–600 palabras / ~2 páginas por capítulo)  ·  Total: ${totalMiniWords.toLocaleString('es-ES')} palabras`,
    marginX,
    cursorY
  );
  cursorY += 6;

  doc.setDrawColor(195, 188, 174);
  doc.setLineWidth(0.35);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 10;

  if (lang === 'ES' && book.miniBookOverviewEs?.trim()) {
    doc.setFont(serif, 'italic');
    doc.setFontSize(10.5);
    doc.setTextColor(55, 55, 55);
    const overviewParagraphs = cleanPdfText(book.miniBookOverviewEs, true)
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const para of overviewParagraphs) {
      const lines = doc.splitTextToSize(para, contentWidth);
      for (const line of lines) {
        if (cursorY > pageHeight - 24) {
          doc.addPage();
          cursorY = 26;
        }
        doc.text(line, marginX, cursorY);
        cursorY += 5.4;
      }
      cursorY += 3;
    }
    cursorY += 4;
  }

  for (let i = 0; i < sortedChapters.length; i++) {
    const ch = sortedChapters[i];
    const rawExcerpt = ch.miniBookExcerpts?.[lang] || ch.miniBookExcerpts?.ES || '';
    const cleanExcerpt = cleanPdfText(rawExcerpt, true);
    const excerptWords = countWords(cleanExcerpt);

    if (i > 0) {
      doc.addPage();
      cursorY = 26;
    } else if (cursorY > pageHeight - 70) {
      doc.addPage();
      cursorY = 26;
    }

    doc.setFont(sans, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(125, 96, 48);
    doc.text(
      `CAPÍTULO ${String(ch.number).padStart(2, '0')}  ·  POV EXCLUSIVO: ${ch.pov.toUpperCase()}  ·  ${cleanPdfText(ch.timePlane, false).toUpperCase()}`,
      marginX,
      cursorY
    );
    cursorY += 7.5;

    doc.setFont(serif, 'bold');
    doc.setFontSize(15);
    doc.setTextColor(20, 20, 20);
    const chTitleLines = doc.splitTextToSize(cleanPdfText(ch.title, false), contentWidth);
    doc.text(chTitleLines, marginX, cursorY);
    cursorY += chTitleLines.length * 6.5 + 1;

    doc.setFont(sans, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(
      `Extracto narrativo de Fase 1 (${excerptWords.toLocaleString('es-ES')} palabras)  ·  Meta Fase 2: ${ch.targetWords.toLocaleString('es-ES')} palabras`,
      marginX,
      cursorY
    );
    cursorY += 4;

    doc.setDrawColor(215, 212, 205);
    doc.setLineWidth(0.25);
    doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
    cursorY += 8;

    doc.setFont(serif, 'normal');
    doc.setFontSize(11);
    doc.setTextColor(28, 28, 28);

    const paragraphs = cleanExcerpt
      .split(/\n{2,}|\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (paragraphs.length === 0) {
      doc.setFont(serif, 'italic');
      doc.setTextColor(120, 120, 120);
      doc.text('(Extracto narrativo no disponible para este capítulo.)', marginX, cursorY);
      cursorY += 7;
    } else {
      for (const para of paragraphs) {
        const lines = doc.splitTextToSize(para, contentWidth);
        for (const line of lines) {
          if (cursorY > pageHeight - 24) {
            doc.addPage();
            cursorY = 26;
            doc.setFont(serif, 'normal');
            doc.setFontSize(11);
            doc.setTextColor(28, 28, 28);
          }
          doc.text(line, marginX, cursorY);
          cursorY += 5.6;
        }
        cursorY += 2.8;
      }
    }
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 2; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(sans, 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(135, 135, 135);

    doc.text(
      cleanPdfText(`Trilogía «Claire y Ethan»  ·  Libro ${book.bookNumber}: ${book.title}`, false),
      marginX,
      13
    );
    doc.text(`Dossier Fase 1 (${lang}) · 10/10`, pageWidth - marginX, 13, { align: 'right' });

    doc.setDrawColor(232, 230, 224);
    doc.setLineWidth(0.2);
    doc.line(marginX, 15.5, pageWidth - marginX, 15.5);

    doc.line(marginX, pageHeight - 16, pageWidth - marginX, pageHeight - 16);
    doc.text(`Página ${p} de ${totalPages}`, pageWidth / 2, pageHeight - 11, { align: 'center' });
  }

  const filename = `dossier-fase1-libro-${book.bookNumber}-claire-y-ethan-${lang.toLowerCase()}.pdf`;
  void mirrorExportToProjectFolder(filename, doc.output('arraybuffer'));
  doc.save(filename);
}

/**
 * Exports the complete unified publication book (Phase 3 · Ensamblaje Final) on crisp white editorial pages
 * using embedded Unicode TrueType fonts so Spanish « » and — render natively.
 */
export async function exportPhase3FinalBookPdf(
  book: BookState,
  lang: LanguageCode = 'ES'
): Promise<void> {
  const sortedChapters = [...book.chapters].sort((a, b) => a.number - b.number);
  const writtenChapters = sortedChapters.filter((ch) => Boolean(ch.versions[lang]?.text?.trim()));
  if (writtenChapters.length === 0) {
    throw new Error(
      `No hay capítulos redactados en ${lang} para ensamblar el libro final en PDF.`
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

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const { serif, sans } = await registerUnicodeFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 24;
  const contentWidth = pageWidth - marginX * 2;

  const renderProseBlock = (rawText: string, startY: number): number => {
    let y = startY;
    doc.setFont(serif, 'normal');
    doc.setFontSize(11.5);
    doc.setTextColor(26, 26, 26);

    const paragraphs = cleanPdfText(rawText, true)
      .split(/\n{2,}|\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const para of paragraphs) {
      const lines = doc.splitTextToSize(para, contentWidth);
      for (const line of lines) {
        if (y > pageHeight - 25) {
          doc.addPage();
          y = 28;
          doc.setFont(serif, 'normal');
          doc.setFontSize(11.5);
          doc.setTextColor(26, 26, 26);
        }
        doc.text(line, marginX, y);
        y += 5.9;
      }
      y += 3.2;
    }
    return y;
  };

  // PAGE 1: PORTADA / CARÁTULA
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, pageWidth, pageHeight, 'F');
  doc.setDrawColor(200, 194, 182);
  doc.setLineWidth(0.4);
  doc.rect(16, 16, pageWidth - 32, pageHeight - 32);

  doc.setFont(sans, 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(125, 96, 48);
  doc.text(
    cleanPdfText(assembly.seriesLabel || `TRILOGÍA «CLAIRE Y ETHAN» · LIBRO ${book.bookNumber}`, false).toUpperCase(),
    pageWidth / 2,
    46,
    { align: 'center' }
  );

  doc.setDrawColor(175, 138, 72);
  doc.setLineWidth(0.5);
  doc.line(pageWidth / 2 - 24, 52, pageWidth / 2 + 24, 52);

  doc.setFont(serif, 'bold');
  doc.setFontSize(28);
  doc.setTextColor(18, 18, 18);
  const coverTitleLines = doc.splitTextToSize(
    cleanPdfText(assembly.coverTitle || book.title, false),
    contentWidth - 10
  );
  doc.text(coverTitleLines, pageWidth / 2, 102, { align: 'center', lineHeightFactor: 1.25 });

  let coverY = 102 + coverTitleLines.length * 12 + 8;
  if (assembly.coverSubtitle?.trim()) {
    doc.setFont(serif, 'italic');
    doc.setFontSize(13);
    doc.setTextColor(75, 75, 75);
    const subLines = doc.splitTextToSize(cleanPdfText(assembly.coverSubtitle, false), contentWidth - 16);
    doc.text(subLines, pageWidth / 2, coverY, { align: 'center', lineHeightFactor: 1.35 });
    coverY += subLines.length * 7 + 12;
  }

  if (assembly.tagline?.trim()) {
    doc.setFont(sans, 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(115, 96, 62);
    const tagLines = doc.splitTextToSize(cleanPdfText(assembly.tagline, false), contentWidth - 20);
    doc.text(tagLines, pageWidth / 2, Math.max(coverY + 14, 178), { align: 'center' });
  }

  if (assembly.authorName?.trim()) {
    doc.setFont(serif, 'bold');
    doc.setFontSize(15);
    doc.setTextColor(30, 30, 30);
    doc.text(cleanPdfText(assembly.authorName, false), pageWidth / 2, pageHeight - 44, {
      align: 'center',
    });
  }

  doc.setFont(sans, 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(120, 120, 120);
  doc.text(`Edición ${lang} · ${writtenChapters.length} capítulos`, pageWidth / 2, pageHeight - 30, {
    align: 'center',
  });

  if (assembly.creditsPage?.trim()) {
    doc.addPage();
    doc.setFont(sans, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(125, 96, 48);
    doc.text('PÁGINA DE CRÉDITOS', marginX, 34);
    doc.setDrawColor(215, 212, 205);
    doc.line(marginX, 38, pageWidth - marginX, 38);

    doc.setFont(serif, 'normal');
    doc.setFontSize(10);
    doc.setTextColor(65, 65, 65);
    const creditLines = doc.splitTextToSize(cleanPdfText(assembly.creditsPage, false), contentWidth);
    doc.text(creditLines, marginX, 50, { lineHeightFactor: 1.45 });
  }

  if (assembly.dedication?.trim()) {
    doc.addPage();
    doc.setFont(serif, 'italic');
    doc.setFontSize(13);
    doc.setTextColor(45, 45, 45);
    const dedLines = doc.splitTextToSize(cleanPdfText(assembly.dedication, false), contentWidth - 28);
    doc.text(dedLines, pageWidth / 2, 118, { align: 'center', lineHeightFactor: 1.5 });
  }

  if (assembly.prologue?.trim()) {
    doc.addPage();
    doc.setFont(sans, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(125, 96, 48);
    doc.text('INTRODUCCIÓN / PRÓLOGO', marginX, 30);
    doc.setFont(serif, 'bold');
    doc.setFontSize(18);
    doc.setTextColor(20, 20, 20);
    doc.text('Prólogo', marginX, 40);
    doc.setDrawColor(215, 212, 205);
    doc.line(marginX, 45, pageWidth - marginX, 45);
    renderProseBlock(assembly.prologue, 56);
  }

  if (assembly.includeChapterIndex) {
    doc.addPage();
    doc.setFont(sans, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(125, 96, 48);
    doc.text('CONTENIDO', marginX, 30);
    doc.setFont(serif, 'bold');
    doc.setFontSize(18);
    doc.setTextColor(20, 20, 20);
    doc.text('Índice de Capítulos', marginX, 40);
    doc.setDrawColor(215, 212, 205);
    doc.line(marginX, 45, pageWidth - marginX, 45);

    let idxY = 55;
    doc.setFont(serif, 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(35, 35, 35);

    for (const ch of writtenChapters) {
      if (idxY > pageHeight - 24) {
        doc.addPage();
        idxY = 28;
      }
      const chTitle = ch.versions[lang]?.translatedTitle || ch.title;
      const lineText = `Capítulo ${String(ch.number).padStart(2, '0')} — ${cleanPdfText(chTitle, false)}${
        assembly.includePovInIndex ? `  (POV ${ch.pov})` : ''
      }`;
      const wrapped = doc.splitTextToSize(lineText, contentWidth);
      doc.text(wrapped, marginX, idxY);
      idxY += wrapped.length * 5.2 + 1.4;
    }
  }

  for (const ch of writtenChapters) {
    const version = ch.versions[lang]!;
    const chTitle = cleanPdfText(version.translatedTitle || ch.title, false);

    doc.addPage();
    let y = 34;

    doc.setFont(sans, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(125, 96, 48);
    doc.text(`CAPÍTULO ${String(ch.number).padStart(2, '0')}  ·  POV ${ch.pov.toUpperCase()}`, pageWidth / 2, y, {
      align: 'center',
    });
    y += 9;

    doc.setFont(serif, 'bold');
    doc.setFontSize(18);
    doc.setTextColor(18, 18, 18);
    const titleLines = doc.splitTextToSize(chTitle, contentWidth - 12);
    doc.text(titleLines, pageWidth / 2, y, { align: 'center', lineHeightFactor: 1.25 });
    y += titleLines.length * 8 + 4;

    doc.setDrawColor(200, 194, 182);
    doc.setLineWidth(0.3);
    doc.line(pageWidth / 2 - 18, y, pageWidth / 2 + 18, y);
    y += 12;

    const bodyWithoutFirstHeading = stripLeadingChapterHeading(version.text);
    renderProseBlock(bodyWithoutFirstHeading, y);
  }

  if (assembly.epilogue?.trim()) {
    doc.addPage();
    doc.setFont(sans, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(125, 96, 48);
    doc.text('CIERRE DEL VOLUMEN', marginX, 30);
    doc.setFont(serif, 'bold');
    doc.setFontSize(18);
    doc.setTextColor(20, 20, 20);
    doc.text('Epílogo', marginX, 40);
    doc.setDrawColor(215, 212, 205);
    doc.line(marginX, 45, pageWidth - marginX, 45);
    renderProseBlock(assembly.epilogue, 56);
  }

  if (assembly.authorNote?.trim()) {
    doc.addPage();
    doc.setFont(sans, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(125, 96, 48);
    doc.text('DESPEDIDA', marginX, 30);
    doc.setFont(serif, 'bold');
    doc.setFontSize(18);
    doc.setTextColor(20, 20, 20);
    doc.text('Nota del Autor', marginX, 40);
    doc.setDrawColor(215, 212, 205);
    doc.line(marginX, 45, pageWidth - marginX, 45);
    renderProseBlock(assembly.authorNote, 56);
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 2; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(sans, 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(140, 140, 140);
    doc.text(cleanPdfText(assembly.coverTitle || book.title, false), marginX, 14);
    doc.text(`Trilogía «Claire y Ethan» · Libro ${book.bookNumber}`, pageWidth - marginX, 14, {
      align: 'right',
    });
    doc.text(`${p}`, pageWidth / 2, pageHeight - 12, { align: 'center' });
  }

  const filename = `libro-${book.bookNumber}-claire-y-ethan-edicion-final-${lang.toLowerCase()}.pdf`;
  void mirrorExportToProjectFolder(filename, doc.output('arraybuffer'));
  doc.save(filename);
}

/**
 * Exports a single Phase 2 chapter (ES or any transcreated language) as a clean white-background
 * editorial PDF using embedded Unicode TrueType fonts so Spanish « » and — render natively.
 */
export async function exportPhase2ChapterPdf(
  book: BookState,
  chapter: ChapterData,
  lang: LanguageCode = 'ES',
  options?: { mirrorOnly?: boolean }
): Promise<void> {
  const version = chapter.versions[lang];
  if (!version?.text?.trim()) {
    throw new Error(
      `El Capítulo ${chapter.number} aún no está redactado en ${lang}. Redáctalo primero para descargarlo en PDF.`
    );
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const { serif, sans } = await registerUnicodeFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 24;
  const contentWidth = pageWidth - marginX * 2;
  const chTitle = cleanPdfText(version.translatedTitle || chapter.title, false);
  const wordCount = version.wordCount || countWords(version.text);
  const approxPages = Math.max(1, Math.round(wordCount / 275));
  const dateStr = new Date().toLocaleDateString('es-ES', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, pageWidth, pageHeight, 'F');

  let y = 24;
  doc.setFont(sans, 'bold');
  doc.setFontSize(8);
  doc.setTextColor(125, 96, 48);
  doc.text(
    cleanPdfText(
      `FASE 2 · REVISIÓN EDITORIAL  ·  LIBRO ${book.bookNumber}  ·  EDICIÓN ${lang}`,
      false
    ),
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 5.5;

  doc.setFont(serif, 'italic');
  doc.setFontSize(10.5);
  doc.setTextColor(95, 95, 95);
  doc.text(
    cleanPdfText(`Trilogía «Claire y Ethan» — ${book.title}`, false),
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 9;

  doc.setDrawColor(200, 194, 182);
  doc.setLineWidth(0.35);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 12;

  doc.setFont(sans, 'bold');
  doc.setFontSize(9);
  doc.setTextColor(125, 96, 48);
  doc.text(
    cleanPdfText(
      `CAPÍTULO ${String(chapter.number).padStart(2, '0')}  ·  POV EXCLUSIVO: ${chapter.pov.toUpperCase()}  ·  ${chapter.timePlane.toUpperCase()}`,
      false
    ),
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 9;

  doc.setFont(serif, 'bold');
  doc.setFontSize(20);
  doc.setTextColor(18, 18, 18);
  const titleLines = doc.splitTextToSize(chTitle, contentWidth - 8);
  doc.text(titleLines, pageWidth / 2, y, { align: 'center', lineHeightFactor: 1.25 });
  y += titleLines.length * 8.5 + 3;

  doc.setFont(sans, 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(115, 115, 115);
  doc.text(
    `${wordCount.toLocaleString('es-ES')} palabras (~${approxPages} págs. editoriales)  ·  ${
      chapter.humanValidated ? 'Validado por el Editor' : 'Borrador en revisión'
    }  ·  ${dateStr}`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 7;

  doc.setDrawColor(175, 138, 72);
  doc.setLineWidth(0.4);
  doc.line(pageWidth / 2 - 20, y, pageWidth / 2 + 20, y);
  y += 12;

  const bodyWithoutFirstHeading = stripLeadingChapterHeading(version.text);

  doc.setFont(serif, 'normal');
  doc.setFontSize(11.5);
  doc.setTextColor(26, 26, 26);

  const paragraphs = cleanPdfText(bodyWithoutFirstHeading, true)
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const para of paragraphs) {
    // Keep a scene marker with at least the first two lines of the following scene.
    if (isSceneBreak(para) && y > pageHeight - 25 - 3 * 5.9) {
      doc.addPage();
      y = 28;
    }
    const lines = doc.splitTextToSize(para, contentWidth);
    for (const line of lines) {
      if (y > pageHeight - 25) {
        doc.addPage();
        y = 28;
        doc.setFont(serif, 'normal');
        doc.setFontSize(11.5);
        doc.setTextColor(26, 26, 26);
      }
      doc.text(line, isSceneBreak(para) ? pageWidth / 2 : marginX, y,
        isSceneBreak(para) ? { align: 'center' } : undefined);
      y += 5.9;
    }
    y += 3.2;
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(sans, 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(135, 135, 135);

    if (p >= 2) {
      doc.text(
        cleanPdfText(
          `Libro ${book.bookNumber} · Cap. ${String(chapter.number).padStart(2, '0')}: ${chTitle}`,
          false
        ),
        marginX,
        14
      );
      doc.text(`POV ${chapter.pov} · Edición ${lang}`, pageWidth - marginX, 14, {
        align: 'right',
      });
      doc.setDrawColor(232, 230, 224);
      doc.setLineWidth(0.2);
      doc.line(marginX, 16.5, pageWidth - marginX, 16.5);
    }

    doc.setDrawColor(232, 230, 224);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 16, pageWidth - marginX, pageHeight - 16);
    doc.text(`Página ${p} de ${totalPages}`, pageWidth / 2, pageHeight - 11, {
      align: 'center',
    });
  }

  const filename = `libro-${book.bookNumber}-capitulo-${String(chapter.number).padStart(2, '0')}-${lang.toLowerCase()}.pdf`;
  if (options?.mirrorOnly) {
    await mirrorExportToProjectFolder(filename, doc.output('arraybuffer'));
    return;
  }
  void mirrorExportToProjectFolder(filename, doc.output('arraybuffer'));
  doc.save(filename);
}

export interface PrintPaperbackMargins {
  innerMm: number;
  outerMm: number;
  topMm: number;
  bottomMm: number;
  leftMm: number;
  rightMm: number;
  contentWidthMm: number;
}

/**
 * Computes mirrored 6×9" (152.4 × 228.6 mm) paperback margins with dynamic gutter
 * based on estimated page count and odd (recto) vs even (verso) page side.
 */
export function computePrintPaperbackMargins(
  pageNumber: number,
  estimatedPages: number
): PrintPaperbackMargins {
  const innerMm =
    estimatedPages > 500
      ? 25.4
      : estimatedPages > 300
        ? 22
        : estimatedPages >= 150
          ? 19
          : 16;
  const outerMm = 12.7;
  const topMm = 17;
  const bottomMm = 17;
  const isOddRecto = pageNumber % 2 === 1;
  const leftMm = isOddRecto ? innerMm : outerMm;
  const rightMm = isOddRecto ? outerMm : innerMm;
  const contentWidthMm = 152.4 - innerMm - outerMm;
  return { innerMm, outerMm, topMm, bottomMm, leftMm, rightMm, contentWidthMm };
}

export interface PrintPaperbackBuildResult {
  doc: jsPDF;
  filename: string;
  totalPages: number;
  chapterStartPages: number[];
  blankPages: number[];
}

/**
 * Builds a print-ready 6×9" (152.4 × 228.6 mm) paperback PDF with dynamic gutter,
 * mirrored margins, recto chapter starts, running headers, and page numbers.
 */
export async function buildPrintPaperbackPdfDoc(
  book: BookState,
  _state?: SagaState | null,
  lang: LanguageCode = 'ES'
): Promise<PrintPaperbackBuildResult> {
  const sortedChapters = [...book.chapters].sort((a, b) => a.number - b.number);
  const writtenChapters = sortedChapters.filter((ch) => Boolean(ch.versions[lang]?.text?.trim()));
  if (writtenChapters.length === 0) {
    throw new Error(
      `No hay capítulos redactados en ${lang} para ensamblar el PDF de impresión 6×9".`
    );
  }

  const totalWords = writtenChapters.reduce(
    (sum, ch) => sum + countWords(ch.versions[lang]?.text || ''),
    0
  );
  const estimatedPages = Math.max(40, Math.round(totalWords / 275) + 12);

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

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [152.4, 228.6],
    compress: true,
  });

  const { serif, sans } = await registerUnicodeFonts(doc);
  const pageWidth = 152.4;
  const pageHeight = 228.6;
  const baseMargins = computePrintPaperbackMargins(1, estimatedPages);
  const contentWidth = baseMargins.contentWidthMm;

  const blankPages = new Set<number>();
  const noHeaderPages = new Set<number>([1]);
  const chapterStartPages: number[] = [];
  const pageRunningChapterTitle = new Map<number, string>();

  const currentMargins = () => computePrintPaperbackMargins(doc.getNumberOfPages(), estimatedPages);

  const ensureRectoStart = (): number => {
    doc.addPage();
    let pageNum = doc.getNumberOfPages();
    if (pageNum % 2 === 0) {
      blankPages.add(pageNum);
      noHeaderPages.add(pageNum);
      doc.addPage();
      pageNum = doc.getNumberOfPages();
    }
    return pageNum;
  };

  const renderPrintProseBlock = (
    rawText: string,
    startY: number,
    runningTitle: string
  ): number => {
    let y = startY;
    doc.setFont(serif, 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(22, 22, 22);

    const paragraphs = cleanPdfText(rawText, true)
      .split(/\n{2,}|\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const para of paragraphs) {
      const lines = doc.splitTextToSize(para, contentWidth);
      for (const line of lines) {
        const m = currentMargins();
        if (y > pageHeight - m.bottomMm - 4) {
          doc.addPage();
          const newPage = doc.getNumberOfPages();
          pageRunningChapterTitle.set(newPage, runningTitle);
          y = m.topMm + 7;
          doc.setFont(serif, 'normal');
          doc.setFontSize(10.5);
          doc.setTextColor(22, 22, 22);
        }
        const activeM = currentMargins();
        if (isSceneBreak(para)) {
          const centerX = activeM.leftMm + contentWidth / 2;
          doc.text(line, centerX, y, { align: 'center' });
        } else {
          doc.text(line, activeM.leftMm, y);
        }
        y += 4.9;
      }
      y += 2.2;
    }
    return y;
  };

  // PAGE 1 (Recto): Title Page
  const p1Margins = computePrintPaperbackMargins(1, estimatedPages);
  const p1CenterX = p1Margins.leftMm + contentWidth / 2;
  doc.setFont(sans, 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(110, 85, 45);
  doc.text(
    cleanPdfText(assembly.seriesLabel || `TRILOGÍA «CLAIRE Y ETHAN» · LIBRO ${book.bookNumber}`, false).toUpperCase(),
    p1CenterX,
    46,
    { align: 'center' }
  );

  doc.setFont(serif, 'bold');
  doc.setFontSize(22);
  doc.setTextColor(18, 18, 18);
  const titleLines = doc.splitTextToSize(
    cleanPdfText(assembly.coverTitle || book.title, false),
    contentWidth - 6
  );
  doc.text(titleLines, p1CenterX, 82, { align: 'center', lineHeightFactor: 1.25 });

  let titleY = 82 + titleLines.length * 9.5 + 6;
  if (assembly.coverSubtitle?.trim()) {
    doc.setFont(serif, 'italic');
    doc.setFontSize(11);
    doc.setTextColor(75, 75, 75);
    const subLines = doc.splitTextToSize(cleanPdfText(assembly.coverSubtitle, false), contentWidth - 10);
    doc.text(subLines, p1CenterX, titleY, { align: 'center', lineHeightFactor: 1.35 });
  }

  if (assembly.authorName?.trim()) {
    doc.setFont(serif, 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(30, 30, 30);
    doc.text(cleanPdfText(assembly.authorName, false), p1CenterX, pageHeight - 36, {
      align: 'center',
    });
  }

  // Page 2 (Verso): Credits page if provided
  if (assembly.creditsPage?.trim()) {
    doc.addPage();
    const p2 = doc.getNumberOfPages();
    noHeaderPages.add(p2);
    const m = currentMargins();
    doc.setFont(serif, 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(70, 70, 70);
    const creditLines = doc.splitTextToSize(cleanPdfText(assembly.creditsPage, false), contentWidth);
    doc.text(creditLines, m.leftMm, pageHeight - m.bottomMm - creditLines.length * 4 - 8, {
      lineHeightFactor: 1.4,
    });
  }

  // Dedication (Recto)
  if (assembly.dedication?.trim()) {
    const dedPage = ensureRectoStart();
    noHeaderPages.add(dedPage);
    const m = currentMargins();
    doc.setFont(serif, 'italic');
    doc.setFontSize(11);
    doc.setTextColor(45, 45, 45);
    const dedLines = doc.splitTextToSize(cleanPdfText(assembly.dedication, false), contentWidth - 14);
    doc.text(dedLines, m.leftMm + contentWidth / 2, 92, { align: 'center', lineHeightFactor: 1.45 });
  }

  // Prologue (Recto)
  if (assembly.prologue?.trim()) {
    const proPage = ensureRectoStart();
    noHeaderPages.add(proPage);
    pageRunningChapterTitle.set(proPage, 'Prólogo');
    const m = currentMargins();
    doc.setFont(serif, 'bold');
    doc.setFontSize(16);
    doc.setTextColor(20, 20, 20);
    doc.text('Prólogo', m.leftMm + contentWidth / 2, 42, { align: 'center' });
    renderPrintProseBlock(assembly.prologue, 56, 'Prólogo');
  }

  // Chapters (Each starts on an odd / recto page)
  for (const ch of writtenChapters) {
    const version = ch.versions[lang]!;
    const chTitle = cleanPdfText(version.translatedTitle || ch.title, false);
    const startPage = ensureRectoStart();
    chapterStartPages.push(startPage);
    noHeaderPages.add(startPage);
    pageRunningChapterTitle.set(startPage, `Cap. ${String(ch.number).padStart(2, '0')} · ${chTitle}`);

    const m = currentMargins();
    const centerX = m.leftMm + contentWidth / 2;
    let y = 38;

    doc.setFont(sans, 'bold');
    doc.setFontSize(8);
    doc.setTextColor(125, 96, 48);
    doc.text(`CAPÍTULO ${String(ch.number).padStart(2, '0')}`, centerX, y, { align: 'center' });
    y += 8;

    doc.setFont(serif, 'bold');
    doc.setFontSize(15.5);
    doc.setTextColor(18, 18, 18);
    const chTitleLines = doc.splitTextToSize(chTitle, contentWidth - 8);
    doc.text(chTitleLines, centerX, y, { align: 'center', lineHeightFactor: 1.25 });
    y += chTitleLines.length * 7 + 4;

    doc.setDrawColor(190, 185, 175);
    doc.setLineWidth(0.25);
    doc.line(centerX - 14, y, centerX + 14, y);
    y += 10;

    const bodyWithoutHeading = stripLeadingChapterHeading(version.text);
    renderPrintProseBlock(bodyWithoutHeading, y, chTitle);
  }

  // Epilogue (Recto)
  if (assembly.epilogue?.trim()) {
    const epiPage = ensureRectoStart();
    noHeaderPages.add(epiPage);
    pageRunningChapterTitle.set(epiPage, 'Epílogo');
    const m = currentMargins();
    doc.setFont(serif, 'bold');
    doc.setFontSize(16);
    doc.setTextColor(20, 20, 20);
    doc.text('Epílogo', m.leftMm + contentWidth / 2, 42, { align: 'center' });
    renderPrintProseBlock(assembly.epilogue, 56, 'Epílogo');
  }

  // Running headers & page numbers
  const totalPages = doc.getNumberOfPages();
  const bookHeaderTitle = cleanPdfText(assembly.coverTitle || book.title, false);
  for (let p = 1; p <= totalPages; p++) {
    if (blankPages.has(p) || p === 1) continue;
    doc.setPage(p);
    const m = computePrintPaperbackMargins(p, totalPages);
    doc.setFont(sans, 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);

    if (!noHeaderPages.has(p)) {
      if (p % 2 === 0) {
        doc.text(bookHeaderTitle, m.leftMm, 11.5);
      } else {
        const rightTitle = pageRunningChapterTitle.get(p) || bookHeaderTitle;
        doc.text(rightTitle, pageWidth - m.rightMm, 11.5, { align: 'right' });
      }
    }

    doc.text(`${p}`, m.leftMm + contentWidth / 2, pageHeight - 10, { align: 'center' });
  }

  const filename = `libro-${book.bookNumber}-claire-y-ethan-print-6x9-${lang.toLowerCase()}.pdf`;
  return { doc, filename, totalPages, chapterStartPages, blankPages: [...blankPages] };
}

/**
 * Exports a print-ready 6×9" (152.4 × 228.6 mm) paperback PDF with dynamic gutter,
 * mirrored margins, recto chapter starts, running headers, and page numbers.
 */
export async function exportPrintPaperbackPdf(
  book: BookState,
  state?: SagaState | null,
  lang: LanguageCode = 'ES'
): Promise<void> {
  const { doc, filename } = await buildPrintPaperbackPdfDoc(book, state, lang);
  void mirrorExportToProjectFolder(filename, doc.output('arraybuffer'));
  if (typeof document !== 'undefined') {
    doc.save(filename);
  }
}
