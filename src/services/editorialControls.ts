import type { AuditReport } from '../types/saga';
import { DEFAULT_UNIVERSE_ID } from '../types/universe';

export const EDITORIAL_CONTROL_VERSION = 'continuidad-2026-12-05-v2';
export const REVIEW_CATEGORIES = {
  '2A': ['chronology', 'knowledge', 'outline'],
  '2B': ['names', 'style'],
} as const;
export interface EditorialCheck {
  category: string;
  status: 'verified' | 'issue' | 'uncertain' | 'not_applicable';
  manuscriptEvidence: string;
  sourceEvidence: string;
  explanation: string;
}

/** Number original fragments so the model selects evidence instead of transcribing it. */
export function evidenceIndex(text: string, prefix: 'M' | 'S') {
  const entries = new Map<string, string>();
  for (const paragraph of text.split(/\n+/).map(p => p.trim()).filter(Boolean)) {
    for (let offset = 0; offset < paragraph.length; offset += 650)
      entries.set(`${prefix}${entries.size + 1}`, paragraph.slice(offset, offset + 650));
  }
  return { entries, rendered: [...entries].map(([id, fragment]) => `[${id}] ${fragment}`).join('\n') };
}

function normalizedEvidence(text: string) {
  // Only editorial formatting is normalized. No fuzzy matching or semantic paraphrases.
  return text.normalize('NFC').replace(/[*_`]/g, '').replace(/[«»“”]/g, '"')
    .replace(/[’‘]/g, "'").replace(/\s+/gu, ' ').trim();
}

function resolveEvidence(value: string, text: string, prefix: 'M' | 'S'): string | undefined {
  const id = value.trim().replace(/^\[(.*)\]$/, '$1');
  const term = `${prefix}\\d+(?:\\s*[-–—]\\s*${prefix}?\\d+)?`;
  if (new RegExp(`^${term}(?:\\s*[,;]\\s*${term})*$`).test(id)) {
    const index = evidenceIndex(text, prefix).entries;
    const ids: string[] = [];
    for (const part of id.split(/\s*[,;]\s*/)) {
      const bounds = part.match(new RegExp(`^${prefix}(\\d+)(?:\\s*[-–—]\\s*${prefix}?(\\d+))?$`))!;
      const start = Number(bounds[1]), end = Number(bounds[2] || bounds[1]);
      if (start < 1 || end < start || end > index.size) return undefined;
      if (end - start + 1 + ids.length > 20) {
        ids.push(`${prefix}${start}`, `${prefix}${end}`);
      } else {
        for (let n = start; n <= end; n++) ids.push(`${prefix}${n}`);
      }
    }
    const quotes = ids.map(key => index.get(key));
    return quotes.every(Boolean) ? quotes.join('\n[…]\n') : undefined;
  }
  if (value.trim().length < 8 || value.length > 700) return undefined;
  if (text.includes(value)) return value;
  if (normalizedEvidence(text).includes(normalizedEvidence(value))) return value;
  return undefined;
}

export function isUnusableReview(report?: AuditReport): boolean {
  return Boolean(report && (report.reviewState === 'invalid' || report.reviewState === 'uncertain' ||
    /^Revisión no válida:|^Revisión pendiente por falta o contradicción de fuentes/u.test(report.diagnosis)));
}

/** Conservative, explicit checks. Flags issues; never rewrites fiction or awards a score. */
export function localEditorialIssues(
  book: number,
  chapter: number,
  text: string,
  rules: string,
  universeId = DEFAULT_UNIVERSE_ID
): string[] {
  if (universeId !== DEFAULT_UNIVERSE_ID) return [];
  if (book !== 1) return [];
  const issues: string[] = [];
  if (chapter >= 7 && chapter <= 44 && /NOMBRES|nombre de pila/i.test(rules)) {
    const known = /\b(?:Claire Bennett|Ethan Reed|Hannah Vance|Zoe Bennett|Maya Bennett|Mateo Navarro|Sofía Navarro|Tessa Morales|Priya Nair|Caleb Sterling|Liam O'Connor)\b/g;
    for (const paragraph of text.split(/\n+/)) {
      const mentions = paragraph.match(known);
      if (!mentions || /^\s*[—#]/.test(paragraph)) continue;
      // Only explicit formal contexts are exempt; report other occurrences for review.
      if (/(?:firma|firmado|remitente|destinatario|estimad[oa]|señor[ai]?|rótulo|cartela|placa|etiqueta|tarjeta|portada|crédito|nombre completo|plano técnico|correo oficial|te presento|le presentó)/i.test(paragraph)) continue;
      issues.push(`Apellido redundante en narración cercana: «${mentions[0]}». Usa el nombre de pila salvo un contexto formal acreditado.`);
    }
  }
  // Event-specific canon, not a ban on all university memories from 2005.
  if (/Mark Miller/.test(rules) && /2007/.test(rules)) {
    const parts = text.split(/\n\s*\*\s*\*\s*\*\s*\n/);
    for (const part of parts) {
      if (!/(?:te presento a Mark|present[óoa][^.!?\n]{0,100}\bMark\b)/i.test(part)) continue;
      if (/\b2005\b|(?:tenía|tenia) veinte años|proyectos de segundo curso|recuerdo de hace diecinueve años/i.test(part)) {
        issues.push('La presentación de Mark contradice el canon explícito de 2007 (Ethan 22; hace 17 años). Contrasta todas las referencias del flashback, sin alterar otros recuerdos universitarios.');
      }
    }
  }
  return [...new Set(issues)];
}

export function validateEditorialChecks(raw: unknown, reviewer: '2A' | '2B', manuscript: string, sources: string): EditorialCheck[] {
  if (!Array.isArray(raw)) throw new Error('Falta el contraste documentado del revisor.');
  const checks: EditorialCheck[] = [];
  for (const category of REVIEW_CATEGORIES[reviewer]) {
    const matches = raw.filter(c => c?.category === category);
    if (matches.length !== 1) throw new Error(`Falta un contraste único de ${category}.`);
    const c = matches[0];
    if (!['verified', 'issue', 'uncertain', 'not_applicable'].includes(c.status) ||
        typeof c.explanation !== 'string' || c.explanation.trim().length < 20 ||
        typeof c.manuscriptEvidence !== 'string' || typeof c.sourceEvidence !== 'string')
      throw new Error(`Contraste incompleto de ${category}.`);
    if (c.status === 'verified' || c.status === 'issue') {
      const manuscriptQuote = resolveEvidence(c.manuscriptEvidence, manuscript, 'M');
      if (!manuscriptQuote)
        throw new Error(`El contraste de ${category} no cita un pasaje real del manuscrito.`);
      const sourceQuote = resolveEvidence(c.sourceEvidence, sources, 'S');
      if (!sourceQuote)
        throw new Error(`El contraste de ${category} no cita una referencia suministrada.`);
      checks.push({ ...c, manuscriptEvidence: manuscriptQuote, sourceEvidence: sourceQuote });
    } else {
      checks.push(c);
    }
    if (c.status === 'not_applicable' && (category !== 'chronology' || /\b(?:19|20)\d{2}\b|\bhace \w+ años\b/i.test(manuscript)))
      throw new Error(`No se puede omitir el contraste de ${category} en este capítulo.`);
  }
  return checks;
}

export function enforceEditorialChecks(report: AuditReport, checks: EditorialCheck[], localIssues: string[]): AuditReport {
  if (checks.some(c => c.status === 'uncertain')) return { ...report, checks,
    controlVersion: EDITORIAL_CONTROL_VERSION, reviewState: 'uncertain', score: 1, passed: false, corrections: [],
    diagnosis: `Revisión pendiente por falta o contradicción de fuentes; no se reescribirá automáticamente. ${checks.filter(c => c.status === 'uncertain').map(c => c.explanation).join(' ')}\n${report.diagnosis}` };
  const corrections = [...new Set([...report.corrections, ...localIssues,
    ...checks.filter(c => c.status === 'issue' || c.status === 'uncertain').map(c => `${c.category}: ${c.explanation}`)])];
  return { ...report, checks, controlVersion: EDITORIAL_CONTROL_VERSION,
    corrections, score: corrections.length ? Math.min(report.score, 9) : report.score,
    passed: report.passed && corrections.length === 0 };
}

export function hasCurrentEditorialChecks(report?: AuditReport): boolean {
  return Boolean(report?.controlVersion === EDITORIAL_CONTROL_VERSION && report.checks?.length);
}
