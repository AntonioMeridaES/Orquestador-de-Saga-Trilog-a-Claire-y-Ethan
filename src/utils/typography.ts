/**
 * Shared editorial typography utilities for Spanish & European literary manuscripts.
 * Preserves authentic Unicode Spanish punctuation (« », —, –, …, “ ”, ¿ ¡) across
 * both embedded-font PDF and Word / Google Docs (.docx) exports.
 */

export interface FormattedTextRun {
  text: string;
  bold?: boolean;
  italics?: boolean;
}

/** A scene cut is plain text, never an image or a font-specific ornament. */
export const SCENE_BREAK_TEXT = '* * *';
export function isSceneBreak(line: string): boolean {
  return /^\s*(?:\*\s*){3,}$/.test(line);
}

/**
 * Normalizes raw manuscript text so Spanish angular quotes (« ») and dialogue em-dashes (—)
 * are always genuine Unicode glyphs instead of ASCII approximations (<< >>, --, or dialogue -).
 * Preserves hyphenated compounds (e.g. slow-burn, ex-marido, Boston-Seattle).
 */
export function normalizeEditorialTypography(
  raw: string,
  options?: { stripMarkdown?: boolean; normalizeDialogueDashes?: boolean }
): string {
  const stripMarkdown = options?.stripMarkdown ?? true;
  const normalizeDialogueDashes = options?.normalizeDialogueDashes ?? true;

  let text = (raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u00A0/g, ' ');

  if (stripMarkdown) {
    text = text.split('\n').map(line => isSceneBreak(line) ? SCENE_BREAK_TEXT : line
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/__(.*?)__/g, '$1')
      .replace(/\*(.*?)\*/g, '$1')
      .replace(/_(.*?)_/g, '$1')
      .replace(/`(.*?)`/g, '$1')).join('\n');
  }

  // 1. Upgrade ASCII << and >> to genuine Latin/Spanish guillemets (« »)
  text = text
    .replace(/<<\s*/g, '«')
    .replace(/\s*>>/g, '»');

  // 2. Upgrade double/triple hyphens used as dashes inside text (ignoring standalone markdown rules)
  text = text.replace(/([^\n-])---([^\n-])/g, '$1—$2');
  text = text.replace(/([^\n-])--([^\n-])/g, '$1—$2');
  text = text.replace(/^--\s*/gm, '—');

  // 3. Upgrade dialogue lines starting with ASCII hyphen or en-dash to genuine Spanish em-dash (—)
  if (normalizeDialogueDashes) {
    text = text
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '';
        if (isSceneBreak(trimmed)) return SCENE_BREAK_TEXT;
        // Skip decorative horizontal rules, preserving meaningful scene cuts above.
        if (/^[-*_]{3,}$/.test(trimmed)) return '';

        // Dialogue opening with "-" or "–" followed by letter, inverted punctuation, or quote
        let fixed = trimmed.replace(
          /^[-–]\s*(?=[¿¡«"“'‘A-ZÁÉÍÓÚÜÑa-záéíóúüñ])/,
          '—'
        );

        // Inside dialogue lines (starting with —), upgrade narrative incisos like " -dijo" or " -preguntó-"
        if (fixed.startsWith('—')) {
          // Space + hyphen/en-dash + lowercase/uppercase narrative verb (e.g. " -dijo Ethan" or " - dijo")
          fixed = fixed.replace(/\s+[-–]\s*(?=[a-záéíóúüñA-ZÁÉÍÓÚÜÑ¿¡])/g, ' —');
          // Closing inciso dash right before punctuation or space (e.g. "dijo Ethan-." or "dijo Ethan- y")
          fixed = fixed.replace(/([a-záéíóúüñA-ZÁÉÍÓÚÜÑ?!»"])[-–](?=[.,;:?!\s]|$)/g, '$1—');
        }

        // Inline spaced hyphen used as parenthetical dash (" — ")
        fixed = fixed.replace(/\s+-\s+/g, ' — ');

        return fixed;
      })
      .join('\n');
  }

  // 4. Preserve authentic typographic ellipsis
  text = text.replace(/\.{3}/g, '…');

  return text.trim();
}

/**
 * Strips a redundant leading Markdown chapter heading (e.g. "# Capítulo 1...") so
 * chapter exports don't duplicate the chapter header.
 */
export function stripLeadingChapterHeading(raw: string): string {
  return (raw || '').trim().replace(/^#{1,3}\s+[^\n]+\n+/, '');
}

/**
 * Splits a single paragraph containing lightweight Markdown emphasis (**bold**, *italic*)
 * into structured runs while applying Spanish Unicode typography normalization.
 */
export function parseInlineFormattedRuns(rawParagraph: string): FormattedTextRun[] {
  if (isSceneBreak(rawParagraph)) return [{ text: SCENE_BREAK_TEXT }];
  const normalized = normalizeEditorialTypography(rawParagraph, {
    stripMarkdown: false,
    normalizeDialogueDashes: true,
  }).replace(/^#{1,6}\s+/, '');

  const runs: FormattedTextRun[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*\n]+\*|__[^_]+__|_[^_\n]+_)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: normalized.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith('__') && token.endsWith('__')) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else {
      runs.push({ text: token.slice(1, -1), italics: true });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < normalized.length) {
    runs.push({ text: normalized.slice(lastIndex) });
  }

  return runs.length > 0 ? runs : [{ text: normalized }];
}

/**
 * Small helper to stagger dual downloads (PDF + Word .docx) so browsers
 * never suppress the second file download.
 */
export async function runDualExport(
  exportPdf: () => Promise<void> | void,
  exportDocx: () => Promise<void> | void
): Promise<void> {
  await exportPdf();
  await new Promise((resolve) => window.setTimeout(resolve, 350));
  await exportDocx();
}
