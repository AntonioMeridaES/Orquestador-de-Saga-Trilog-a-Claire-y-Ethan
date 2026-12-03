import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_WRITER = 'gemini-4-hydrogen';
const MODEL_LITE = 'gemini-3.1-flash-lite';

interface TokenUsagePayload {
  model: string;
  thinkingLevel: string;
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

function extractUsageMetadata(
  response: {
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
      cachedContentTokenCount?: number;
      totalTokenCount?: number;
    };
  },
  model: string,
  thinkingLevel: string,
  routeLabel: string
): TokenUsagePayload {
  const meta = response?.usageMetadata;
  const promptTokens = Number(meta?.promptTokenCount) || 0;
  const outputTokens = Number(meta?.candidatesTokenCount) || 0;
  const thoughtsTokens = Number(meta?.thoughtsTokenCount) || 0;
  const cachedTokens = Number(meta?.cachedContentTokenCount) || 0;
  const totalTokens =
    Number(meta?.totalTokenCount) || promptTokens + outputTokens + thoughtsTokens;

  console.log(
    `[TOKENS] ${routeLabel} | ${model} (${thinkingLevel}) | in=${promptTokens} out=${outputTokens} think=${thoughtsTokens} cache=${cachedTokens} total=${totalTokens}`
  );

  return {
    model,
    thinkingLevel,
    promptTokens,
    outputTokens,
    thoughtsTokens,
    cachedTokens,
    totalTokens,
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'No se encontró GEMINI_API_KEY en el servidor. Configura tu clave en el panel Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function countWords(text: string): number {
  const trimmed = (text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

interface SeedPrefixItem {
  name: string;
  roleInDailyLife: string;
  appearances?: Array<{ bookNumber: number; chapterRef: string; sceneContext: string }>;
  easterEggs?: string[];
  spinOffHook?: string;
}

/**
 * Deterministic prompt prefix: ALWAYS places the Story Bible, prior Volume Chronicles,
 * and registered Shared Universe seeds at the very beginning of every API call so
 * Gemini's implicit token cache maximizes hit rate and guarantees continuity.
 */
function buildCachedPrefix(
  bible: string,
  chronicles: Array<{ fromBook: number; bookTitle: string; chronicleMarkdown: string }>,
  sharedUniverseSeeds: SeedPrefixItem[] = []
): string {
  const sortedChronicles = [...(chronicles || [])].sort((a, b) => a.fromBook - b.fromBook);
  let prefix = `=== BIBLIA ARGUMENTAL MAESTRA (CONTEXTO CANÓNICO INMUTABLE) ===\n${bible.trim()}\n=== FIN DE BIBLIA ARGUMENTAL ===\n`;

  if (sortedChronicles.length > 0) {
    prefix += `\n=== CRÓNICAS CONSOLIDADAS DE VOLÚMENES ANTERIORES (OBLIGATORIO RESPETAR) ===\n`;
    for (const c of sortedChronicles) {
      prefix += `\n--- CRÓNICA DEL LIBRO ${c.fromBook}: ${c.bookTitle} ---\n${c.chronicleMarkdown.trim()}\n`;
    }
    prefix += `=== FIN DE CRÓNICAS CONSOLIDADAS ===\n`;
  }

  if (sharedUniverseSeeds && sharedUniverseSeeds.length > 0) {
    prefix += `\n=== SEMILLERO DE UNIVERSO COMPARTIDO (PERSONAJES PARALELOS Y EASTER EGGS YA REGISTRADOS) ===\n`;
    for (const seed of sharedUniverseSeeds) {
      const apps = (seed.appearances || [])
        .map((a) => `L${a.bookNumber} (${a.chapterRef})`)
        .join(', ');
      const eggs = (seed.easterEggs || []).join(' · ');
      prefix += `- ${seed.name} (${seed.roleInDailyLife})${apps ? ` | Apariciones: ${apps}` : ''}${eggs ? ` | Easter eggs: ${eggs}` : ''}\n`;
    }
    prefix += `=== FIN DE SEMILLERO DE UNIVERSO COMPARTIDO ===\n`;
  }

  return prefix;
}

/**
 * Injects the Editor's global directives (`editorNotes`) and optional per-chapter feedback
 * directly into every agent's `systemInstruction` as mandatory editorial rules.
 */
function appendEditorDirectives(
  baseSystemInstruction: string,
  editorNotes?: string,
  chapterFeedback?: string
): string {
  const parts: string[] = [baseSystemInstruction.trim()];
  const globalClean = typeof editorNotes === 'string' ? editorNotes.trim() : '';
  const chapterClean = typeof chapterFeedback === 'string' ? chapterFeedback.trim() : '';

  if (globalClean) {
    parts.push(
      `\n=== DIRECTRICES Y FEEDBACK GLOBAL OBLIGATORIO DEL EDITOR ===\nAplica con rigor estas instrucciones de tono, estilo, ritmo y estructura en tu trabajo:\n${globalClean}\n=== FIN DE DIRECTRICES GLOBALES DEL EDITOR ===`
    );
  }
  if (chapterClean) {
    parts.push(
      `\n=== FEEDBACK ESPECÍFICO DEL EDITOR PARA ESTE CAPÍTULO (CUMPLIMIENTO OBLIGATORIO) ===\n${chapterClean}\n=== FIN DE FEEDBACK ESPECÍFICO ===`
    );
  }
  return parts.join('\n');
}

function makeSeedId(name: string, idx: number): string {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return `seed-${slug || idx}-${Date.now().toString(36)}-${idx}`;
}

async function generateWithRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const message = err instanceof Error ? err.message : String(err);
      // Return 429 immediately to client so 65s retry loop (up to 5 retries) runs with live UI countdown & zero proxy timeout
      if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
        throw err;
      }
      const isRetryable =
        message.includes('503') ||
        message.includes('500') ||
        message.includes('ECONNRESET') ||
        message.includes('fetch failed');
      if (!isRetryable || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
    }
  }
  throw lastError;
}

function extractRawApiError(err: unknown): string {
  if (err instanceof Error) {
    const extra = err as Error & { status?: number | string; code?: number | string; details?: unknown };
    const parts: string[] = [];
    if (extra.status) parts.push(`status=${extra.status}`);
    if (extra.code) parts.push(`code=${extra.code}`);
    if (err.message) parts.push(err.message);
    if (extra.details) {
      try {
        parts.push(typeof extra.details === 'string' ? extra.details : JSON.stringify(extra.details));
      } catch {
        // ignore serialization issues
      }
    }
    return parts.join(' | ').trim() || String(err);
  }
  if (typeof err === 'object' && err !== null) {
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

function classifyQuotaScope(raw: string): string {
  if (/per_?day|PerDay|\bRPD\b|daily|RequestsPerDay|TokensPerDay|GenerateRequestsPerDay/i.test(raw)) {
    return 'RPD (Límite diario)';
  }
  if (/tokens_?per_?minute|TokensPerMinute|\bTPM\b|InputTokensPerMinute|input_?token/i.test(raw)) {
    return 'TPM (Tokens por minuto)';
  }
  if (/requests_?per_?minute|RequestsPerMinute|\bRPM\b|GenerateRequestsPerMinute/i.test(raw)) {
    return 'RPM (Peticiones por minuto)';
  }
  return 'RPM/TPM (Límite por minuto)';
}

function formatApiError(err: unknown): {
  status: number;
  message: string;
  retryable429?: boolean;
  quotaScope?: string;
  rawApiError: string;
} {
  const raw = extractRawApiError(err);
  if (raw.includes('GEMINI_API_KEY')) {
    return { status: 500, message: raw, rawApiError: raw };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Error de autenticación con Gemini API. Verifica tu clave en Settings > Secrets.',
      rawApiError: raw,
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    const quotaScope = classifyQuotaScope(raw);
    return {
      status: 429,
      retryable429: true,
      quotaScope,
      rawApiError: raw,
      message: `Error 429 [${quotaScope}]: ${raw}`,
    };
  }
  return {
    status: 500,
    message: `Error en Gemini API (${MODEL_WRITER}/${MODEL_LITE}): ${raw}`,
    rawApiError: raw,
  };
}

function sendApiError(res: express.Response, err: unknown): void {
  const formatted = formatApiError(err);
  res.status(formatted.status).json({
    error: formatted.message,
    retryable429: Boolean(formatted.retryable429),
    quotaScope: formatted.quotaScope,
    rawApiError: formatted.rawApiError,
  });
}

function parseJsonSafe<T>(rawText: string | undefined, fallbackLabel: string): T {
  const text = (rawText || '').trim();
  if (!text) {
    throw new Error(`El modelo devolvió una respuesta vacía en ${fallbackLabel}.`);
  }
  const cleaned = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const startIdx = cleaned.indexOf('{');
    const endIdx = cleaned.lastIndexOf('}');
    if (startIdx !== -1 && endIdx > startIdx) {
      return JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as T;
    }
    throw new Error(`No se pudo interpretar el JSON estructurado de ${fallbackLabel}.`);
  }
}

const LANGUAGE_GUIDES: Record<string, { label: string; marketStyle: string }> = {
  EN: {
    label: 'Inglés (EN - US/UK Contemporary Women’s Fiction)',
    marketStyle:
      'Literary commercial women’s fiction comparable to Emily Henry, Taylor Jenkins Reid, and Dolly Alderton. Crisp dialogue beats, natural contractions, authentic Boston & Seattle North American phrasing, sharp High School teen voice for Zoe, and warm Elementary-age cadence for Maya.',
  },
  FR: {
    label: 'Francés (FR - Roman contemporain féminin)',
    marketStyle:
      'Roman contemporain sensible et rythmé (style Virginie Grimaldi, Mélissa Da Costa, Agnès Martin-Lugand). Dialogues naturels avec tirets cadratins ou guillemets cohérents, subtilité psychologique, humour autodérisoire fluide pour Claire.',
  },
  PT: {
    label: 'Portugués (PT - Ficção feminina contemporânea)',
    marketStyle:
      'Ficção contemporânea madura com musicalidade natural, diálogos vivos e subtexto emocional profundo (padrão editorial internacional de romance contemporâneo adulto). Evitar espanholismos ou decalques sintáticos.',
  },
  IT: {
    label: 'Italiano (IT - Narrativa contemporanea femminile)',
    marketStyle:
      'Narrativa contemporanea intima, ritmo cinematografico e dialogo brillante con forte sottotesto emotivo (stile Anna Premoli / narrativa femminile letteraria contemporanea). Naturalezza colloquiale tra Claire, Zoe e Maya.',
  },
  DE: {
    label: 'Alemán (DE - Moderne Frauenliteratur)',
    marketStyle:
      'Hochwertige zeitgenössische Frauenliteratur mit feiner psychologischer Zeichnung, lebendigen Dialogen und klarer Perspektivführung (kein steifes Übersetzungsdeutsch, natürliche Alltagssprache für Claire, Ethan, Zoe und Maya).',
  },
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '30mb' }));

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  app.get('/api/health', (_req, res) => {
    const envBudget = Number(process.env.GEMINI_MONTHLY_BUDGET_EUR);
    res.json({
      ok: true,
      model: MODEL_WRITER,
      liteModel: MODEL_LITE,
      mode: 'ultra-economic',
      apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()),
      billingApiAvailable: false,
      defaultMonthlyBudgetEur:
        Number.isFinite(envBudget) && envBudget > 0 ? envBudget : 8.99,
    });
  });

  // ---------------------------------------------------------------------------
  // AGENTE 1 (FASE 1 - PASO 1): Escaleta Dimensionada de 44 Capítulos (~420 págs)
  // POV Claire: 22 · POV Ethan: 22 · Meta Fase 2: ~2.400–2.600 palabras/cap
  // Model: gemini-4-hydrogen | ThinkingLevel.MEDIUM | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/architect-escaleta', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        sharedUniverseSeeds = [],
        bookNumber,
        bookTitle,
        targetChapterCount = 44,
        previousEscaleta,
        auditFeedback,
        editorNotes = '',
      } = req.body;

      const clampedCount = Math.max(36, Math.min(44, Number(targetChapterCount) || 44));
      const halfClaire = Math.ceil(clampedCount / 2);
      const halfEthan = Math.floor(clampedCount / 2);

      const ai = getGeminiClient();
      const cachedPrefix = buildCachedPrefix(bible, chronicles, sharedUniverseSeeds);

      const cleanEditorNotes = typeof editorNotes === 'string' ? editorNotes.trim() : '';

      const editorCorrectionsSection = cleanEditorNotes
        ? `\n=== PRIORIDAD EDITOR HUMANO ===\nAplica con prioridad absoluta todas las Directrices y Correcciones del Editor indicadas en las instrucciones de sistema (prevalecen sobre cualquier borrador previo).\n`
        : '';

      const compactPrevEscaleta = previousEscaleta
        ? JSON.stringify(previousEscaleta).slice(0, 32000)
        : '';

      const revisionSection =
        previousEscaleta && (auditFeedback || cleanEditorNotes)
          ? `\n=== SOLICITUD DE REVISIÓN OBLIGATORIA ===
${
  auditFeedback
    ? `Tu propuesta anterior NO alcanzó 10/10 en ambas auditorías. Corrige ABSOLUTAMENTE TODOS los puntos señalados sin perder la coherencia general ni el conteo exacto de ${clampedCount} capítulos.
- Nota Agente 2A (Continuidad, POV y Ética): ${auditFeedback.agent2A?.score ?? '?'}/10
  Diagnóstico 2A: ${auditFeedback.agent2A?.diagnosis ?? ''}
  Correcciones 2A: ${(auditFeedback.agent2A?.corrections || []).join(' | ')}
- Nota Agente 2B (Calidez Humana e Imprevisibilidad): ${auditFeedback.agent2B?.score ?? '?'}/10
  Diagnóstico 2B: ${auditFeedback.agent2B?.diagnosis ?? ''}
  Correcciones 2B: ${(auditFeedback.agent2B?.corrections || []).join(' | ')}`
    : `Revisa y actualiza la escaleta anterior aplicando con precisión TODAS las correcciones solicitadas por el editor humano, conservando intacto lo que no contradiga sus instrucciones y manteniendo el conteo exacto de ${clampedCount} capítulos.`
}

PROPUESTA ANTERIOR A MEJORAR:
${compactPrevEscaleta}
=== FIN DE REVISIÓN ===\n`
          : '';

      const taskPrompt = `${cachedPrefix}
=== TAREA DEL AGENTE 1: ARQUITECTO EDITORIAL E IMPREVISIBILIDAD HUMANA ===
Volumen activo: Libro ${bookNumber} — "${bookTitle}"
Cantidad EXACTA e INNEGOCIABLE de capítulos a dimensionar: ${clampedCount} capítulos (exactamente ${halfClaire} capítulos POV "Claire" y ${halfEthan} capítulos POV "Ethan", alternando estrictamente 1:1 desde el Capítulo 1 [Claire], Capítulo 2 [Ethan], ..., Capítulo ${clampedCount}).
Extensión objetivo por capítulo en Fase 2: ~2.400–2.600 palabras (volumen completo de ~420 páginas / ~105.000–115.000 palabras).

REQUISITOS INNEGOCIABLES:
1. AMBIENTACIÓN NORTEAMERICANA COHERENTE: Boston (Back Bay, South End, Charles River, High School de Zoe, Elementary School de Maya, estudio freelance de diseño gráfico de Claire, estudio de arquitectura técnica de Ethan) en los Libros 1, 2 y gran parte del 3; y desenlace luminoso años después en Seattle (Libro 3).
2. DUAL POV ESTRICTO: Tercera persona focalizada íntima alternando exclusivamente "Claire" (capítulos impares) y "Ethan" (capítulos pares). Cero head-hopping dentro de la misma escena.
3. SLOW BURN ÉTICO ABSOLUTO: Cero adulterio físico premeditado, cero villanización artificial de Hannah (Hannah es íntegra, práctica, organizada y centrada en su carrera). Respeta con precisión el arco del Libro ${bookNumber} según la Biblia Argumental (y el sacrificio consciente *Right person, wrong time* + simetría poética del café luminoso en Seattle si es Libro 3).
4. IMPREVISIBILIDAD HUMANA: En cada uno de los ${clampedCount} capítulos incluye una microhistoria cotidiana genuina, un imprevisto laboral freelance de Claire, un detalle realista de obra/planos de Ethan o una reacción orgánica, sarcástica o tierna de Zoe (16 en L1, ajustada según crónicas) y Maya (9 en L1, ajustada según crónicas).
5. SEMILLERO DE UNIVERSO COMPARTIDO (PERSONAJES PARALELOS Y EASTER EGGS): Crea e integra orgánicamente entre 4 y 6 personajes secundarios memorables de Boston/Seattle (por ejemplo: una familia o pareja inmigrante con su propia historia de superación, vecinos del edificio, clientes del estudio de diseño de Claire o baristas del café de Back Bay/South End), dejando «easter eggs» sutiles y escenas paralelas con entidad propia. Si ya existen personajes en el Semillero del prefijo, retómalos y hazlos evolucionar. Regístralos en \`parallelSeeds\`.
6. Redacta una **Introducción Editorial del Mini-Libro (miniBookOverviewEs)** de ~220–300 palabras en Markdown que presente los 3 actos, el pulso emocional y las claves de lectura del Libro ${bookNumber} (los 44 extractos narrativos de ~500–600 palabras por capítulo se redactarán inmediatamente después en lotes secuenciales).
${editorCorrectionsSection}${revisionSection}
Devuelve exclusivamente el JSON estructurado con EXACTAMENTE ${clampedCount} elementos en \`chapters\`.`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_WRITER,
          contents: taskPrompt,
          config: {
            systemInstruction: appendEditorDirectives(
              'Eres el Agente 1 (Arquitecto Editorial e Imprevisibilidad Humana) especializado en women’s fiction contemporánea (híbrido Alice Kellen + Elísabet Benavent) ambientada en Boston y Seattle. Planificas escaletas exactas de 44 capítulos (~420 páginas) con alternancia rigurosa 22 Claire / 22 Ethan. Responde únicamente en español literario impecable y JSON válido.',
              editorNotes
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            maxOutputTokens: 65536,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                miniBookOverviewEs: {
                  type: Type.STRING,
                  description:
                    'Prólogo editorial breve (220-300 palabras en Markdown) con el arco en 3 actos y el tono del volumen.',
                },
                totalChapters: {
                  type: Type.INTEGER,
                  description: `Número exacto de capítulos dimensionados (${clampedCount}).`,
                },
                chapters: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      number: { type: Type.INTEGER },
                      title: { type: Type.STRING },
                      pov: { type: Type.STRING, description: 'Exactamente "Claire" o "Ethan"' },
                      targetWords: {
                        type: Type.INTEGER,
                        description: 'Objetivo entre 2400 y 2600 palabras para alcanzar ~420 páginas',
                      },
                      timePlane: {
                        type: Type.STRING,
                        description: 'Ej: Presente (Boston), Presente + Flashback universitario, Elipsis +5 años (Seattle)',
                      },
                      synopsis: {
                        type: Type.STRING,
                        description: 'Resumen sólido del conflicto, emoción y avance narrativo del capítulo.',
                      },
                      microStory: {
                        type: Type.STRING,
                        description:
                          'Microhistoria cotidiana orgánica, imprevisto laboral freelance de Claire o reacción viva de Zoe/Maya.',
                      },
                      foreshadowingSeed: {
                        type: Type.STRING,
                        description: 'Pista sembrada hacia el desenlace del libro, la trilogía o el futuro spin-off.',
                      },
                      parallelCharacterNote: {
                        type: Type.STRING,
                        description:
                          'Opcional: cruce orgánico o easter egg de un personaje paralelo del universo compartido en este capítulo (o cadena vacía).',
                      },
                    },
                    required: [
                      'number',
                      'title',
                      'pov',
                      'targetWords',
                      'timePlane',
                      'synopsis',
                      'microStory',
                      'foreshadowingSeed',
                    ],
                  },
                },
                parallelSeeds: {
                  type: Type.ARRAY,
                  description:
                    'Entre 4 y 6 personajes secundarios memorables del Semillero de Universo Compartido sembrados en este volumen.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      roleInDailyLife: { type: Type.STRING },
                      chapterRef: { type: Type.STRING },
                      sceneContext: { type: Type.STRING },
                      easterEggs: { type: Type.ARRAY, items: { type: Type.STRING } },
                      spinOffHook: { type: Type.STRING },
                    },
                    required: [
                      'name',
                      'roleInDailyLife',
                      'chapterRef',
                      'sceneContext',
                      'easterEggs',
                      'spinOffHook',
                    ],
                  },
                },
              },
              required: ['miniBookOverviewEs', 'totalChapters', 'chapters', 'parallelSeeds'],
            },
          },
        })
      );

      const parsed = parseJsonSafe<{
        miniBookOverviewEs: string;
        totalChapters: number;
        chapters: Array<{
          number: number;
          title: string;
          pov: string;
          targetWords: number;
          timePlane: string;
          synopsis: string;
          microStory: string;
          foreshadowingSeed: string;
          parallelCharacterNote?: string;
        }>;
        parallelSeeds?: Array<{
          name: string;
          roleInDailyLife: string;
          chapterRef: string;
          sceneContext: string;
          easterEggs: string[];
          spinOffHook: string;
        }>;
      }>(response.text, 'Agente 1 (Escaleta 44 Capítulos)');

      const now = new Date().toISOString();
      const rawChapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];

      // Normalize strict 1:1 alternation (22 Claire / 22 Ethan) and 2,400–2,600 words target
      const normalizedChapters = rawChapters.slice(0, clampedCount).map((ch, idx) => {
        const expectedPov = idx % 2 === 0 ? ('Claire' as const) : ('Ethan' as const);
        return {
          number: idx + 1,
          title: ch.title || `Capítulo ${idx + 1}`,
          pov: expectedPov,
          targetWords: Math.max(2400, Math.min(2600, Number(ch.targetWords) || 2500)),
          timePlane: ch.timePlane || 'Presente (Boston)',
          synopsis: ch.synopsis || '',
          microStory: ch.microStory || '',
          foreshadowingSeed: ch.foreshadowingSeed || '',
          parallelCharacterNote: ch.parallelCharacterNote?.trim() || undefined,
        };
      });

      const normalizedSeeds = (parsed.parallelSeeds || [])
        .filter((s) => s && s.name?.trim())
        .map((s, idx) => ({
          id: makeSeedId(s.name, idx),
          name: s.name.trim(),
          roleInDailyLife: s.roleInDailyLife?.trim() || '',
          appearances: [
            {
              bookNumber: Number(bookNumber) as 1 | 2 | 3,
              chapterRef: s.chapterRef?.trim() || `Libro ${bookNumber}`,
              sceneContext: s.sceneContext?.trim() || '',
            },
          ],
          easterEggs: Array.isArray(s.easterEggs) ? s.easterEggs.filter(Boolean) : [],
          spinOffHook: s.spinOffHook?.trim() || '',
          sourceAgent: 'AGENT_1' as const,
          updatedAt: now,
        }));

      const usage = extractUsageMetadata(
        response,
        MODEL_WRITER,
        'medium',
        `architect-escaleta L${bookNumber}`
      );

      res.json({
        miniBookOverviewEs: parsed.miniBookOverviewEs || '',
        totalChapters: normalizedChapters.length,
        chapters: normalizedChapters,
        parallelSeeds: normalizedSeeds,
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AGENTE 1 (FASE 1 - PASO 2): Lote Secuencial de Mini-Libro (~500–600 pal./cap)
  // Genera extractos narrativos en prosa (~2 páginas por capítulo) en lotes para evitar timeouts
  // Model: gemini-4-hydrogen | ThinkingLevel.MEDIUM | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/minibook-batch', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        sharedUniverseSeeds = [],
        bookNumber,
        bookTitle,
        chaptersBatch = [],
        previousBatchTail = '',
        batchIndex = 1,
        totalBatches = 11,
        revisionNotes = '',
        editorNotes = '',
      } = req.body;

      if (!Array.isArray(chaptersBatch) || chaptersBatch.length === 0) {
        res.status(400).json({ error: 'El lote de capítulos para el Mini-Libro está vacío.' });
        return;
      }

      const ai = getGeminiClient();
      // Drastic TPM reduction: send ONLY Story Bible (+ prior chronicles if Book 2/3) + current batch Escaleta rows + brief closing summary of previous chapter
      const cachedPrefix = buildCachedPrefix(bible, chronicles, []);
      const compactPrevTail =
        typeof previousBatchTail === 'string' ? previousBatchTail.trim().slice(-320) : '';

      const batchSpec = chaptersBatch
        .map(
          (c: {
            number: number;
            title: string;
            pov: string;
            timePlane: string;
            synopsis: string;
            microStory: string;
            foreshadowingSeed: string;
            parallelCharacterNote?: string;
          }) =>
            `- Capítulo ${c.number}: "${c.title}" | POV EXCLUSIVO: ${c.pov} | Plano: ${c.timePlane}
  Sinopsis: ${c.synopsis}
  Microhistoria cotidiana / Zoe y Maya: ${c.microStory}
  Siembra: ${c.foreshadowingSeed}${c.parallelCharacterNote ? `\n  Universo Compartido / Easter Egg: ${c.parallelCharacterNote}` : ''}`
        )
        .join('\n\n');

      const cleanMiniEditorNotes = typeof editorNotes === 'string' ? editorNotes.trim() : '';

      const prompt = `${cachedPrefix}
=== TAREA DEL AGENTE 1: MINI-LIBRO NARRATIVO EN PROSA (LOTE ${batchIndex}/${totalBatches}) ===
Volumen activo: Libro ${bookNumber} — "${bookTitle}"
Debes escribir el **extracto narrativo en prosa del Mini-Libro** para CADA UNO de los ${chaptersBatch.length} capítulos de este lote.

REQUISITOS ESTRICTOS PARA CADA CAPÍTULO DEL LOTE:
1. EXTENSIÓN POR CAPÍTULO: Aproximadamente **500–600 palabras (~2 páginas editoriales)** de prosa narrativa literaria real (NO resúmenes esquemáticos ni listas con viñetas). Debe leerse como un Mini-Libro completo, vívido, con escenas concretas, diálogos con raya española (—) y subtexto emocional.
2. POV EXCLUSIVO EN TERCERA PERSONA FOCALIZADA ÍNTIMA: Si el capítulo es POV Claire, solo accedemos a la mente, percepciones y humor autocrítico de Claire; si es POV Ethan, solo a la mirada reflexiva y melancolía contenida de Ethan. CERO head-hopping.
3. TEXTURA HUMANA Y AMBIENTACIÓN REAL: Boston (Back Bay, South End, rutinas de High School de Zoe y Elementary School de Maya, encargos freelance de Claire, obra/estudio de Ethan) — y Seattle en el desenlace del Libro 3. Integra la microhistoria cotidiana y, si aplica, el easter egg del personaje paralelo.
4. ÉTICA SLOW BURN: Cero adulterio físico, cero villanización artificial de Hannah.
${cleanMiniEditorNotes ? `\n=== PRIORIDAD EDITOR HUMANO ===\nAplica con prioridad absoluta las Directrices del Editor indicadas en las instrucciones de sistema.\n` : ''}
${compactPrevTail ? `\n=== BREVE RESUMEN DE CIERRE DEL CAPÍTULO INMEDIATAMENTE ANTERIOR ===\n${compactPrevTail}\n` : ''}
${revisionNotes ? `\n=== AJUSTES SOLICITADOS POR LOS AUDITORES 2A/2B ===\n${revisionNotes}\n` : ''}
=== CAPÍTULOS A REDACTAR EN ESTE LOTE ===
${batchSpec}
=== FIN DEL LOTE ===

Devuelve exclusivamente JSON con el array \`excerpts\` conteniendo un objeto por cada capítulo del lote en orden numérico.`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_WRITER,
          contents: prompt,
          config: {
            systemInstruction: appendEditorDirectives(
              'Eres el Agente 1 en modo Narrador de Mini-Libro Editorial (women’s fiction contemporánea, estilo híbrido Alice Kellen + Elísabet Benavent). Redactas extractos narrativos en prosa literaria de ~500–600 palabras (~2 páginas) por capítulo con diálogo real, subtexto y POV focalizado impecable. Responde únicamente en JSON válido.',
              editorNotes
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            maxOutputTokens: 32768,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                excerpts: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      chapterNumber: { type: Type.INTEGER },
                      proseExcerpt: {
                        type: Type.STRING,
                        description:
                          'Extracto narrativo literario en prosa de ~500–600 palabras (~2 páginas) en español, sin encabezado redundante de título, usando rayas de diálogo (—).',
                      },
                    },
                    required: ['chapterNumber', 'proseExcerpt'],
                  },
                },
              },
              required: ['excerpts'],
            },
          },
        })
      );

      const parsed = parseJsonSafe<{
        excerpts: Array<{ chapterNumber: number; proseExcerpt: string }>;
      }>(response.text, `Agente 1 (Mini-Libro Lote ${batchIndex}/${totalBatches})`);

      const excerpts = (parsed.excerpts || []).map((item) => ({
        chapterNumber: Number(item.chapterNumber),
        proseExcerpt: (item.proseExcerpt || '').trim(),
        wordCount: countWords(item.proseExcerpt || ''),
      }));

      const usage = extractUsageMetadata(
        response,
        MODEL_WRITER,
        'low',
        `minibook-batch L${bookNumber} (${batchIndex}/${totalBatches})`
      );

      res.json({ excerpts, usage });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AGENTES 2A y 2B: Doble Auditoría de Continuidad y Calidez Humana
  // Model: gemini-4-hydrogen | ThinkingLevel.HIGH | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/audit-2a-2b', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        sharedUniverseSeeds = [],
        bookNumber,
        bookTitle,
        targetType = 'escaleta',
        priorChaptersSummary = '',
        subjectContent = '',
        chapterMeta,
        iteration = 1,
        editorNotes = '',
        chapterFeedback = '',
      } = req.body;

      const ai = getGeminiClient();
      const cachedPrefix = buildCachedPrefix(
        bible,
        chronicles,
        targetType === 'chapter-outline' || targetType === 'chapter-manuscript'
          ? []
          : sharedUniverseSeeds
      );

      const auditSchema = {
        type: Type.OBJECT,
        properties: {
          score: {
            type: Type.INTEGER,
            description: 'Puntuación estricta del 1 al 10. Solo otorga 10 si cumple todos los criterios sin fisuras.',
          },
          diagnosis: {
            type: Type.STRING,
            description: 'Diagnóstico editorial claro, concreto y accionable en español.',
          },
          corrections: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              'Lista de correcciones concretas para el escritor/arquitecto. Debe estar vacía solo si score === 10.',
          },
        },
        required: ['score', 'diagnosis', 'corrections'],
      };

      const pieceLabel =
        targetType === 'escaleta'
          ? 'Escaleta Dimensionada de 44 Capítulos (Fase 1 · Paso 1)'
          : targetType === 'minibook-dossier'
            ? 'Dossier Completo de Fase 1: Escaleta de 44 Capítulos + Mini-Libro Completo (~2 págs/cap)'
            : targetType === 'chapter-manuscript'
              ? `Manuscrito Completo de Fase 2 — Capítulo ${chapterMeta?.number}: "${chapterMeta?.title}" (POV exclusivo: ${chapterMeta?.pov}, meta ~2.400–2.600 palabras)`
              : `Esbozo Detallado del Capítulo ${chapterMeta?.number}: "${chapterMeta?.title}" (POV asignado: ${chapterMeta?.pov})`;

      const hasEditorDirectives = Boolean(
        (typeof editorNotes === 'string' && editorNotes.trim()) ||
          (typeof chapterFeedback === 'string' && chapterFeedback.trim())
      );

      const unifiedAuditPrompt = `${cachedPrefix}
=== CONTEXTO DEL LIBRO ACTIVO ===
Libro ${bookNumber}: "${bookTitle}"
Tipo de pieza auditada: ${pieceLabel}
Iteración de auditoría actual: ${iteration}.
${hasEditorDirectives ? `\n=== VERIFICACIÓN DEL EDITOR HUMANO ===\nVerifica el cumplimiento fiel de las Directrices y Feedback del Editor incluidos en las instrucciones de sistema.\n` : ''}
${priorChaptersSummary ? `\n=== BREVE RESUMEN DE CIERRE DEL CAPÍTULO INMEDIATAMENTE ANTERIOR ===\n${priorChaptersSummary.slice(0, 420)}\n` : ''}
=== MATERIAL A AUDITAR ===
${subjectContent}
=== FIN DE MATERIAL A AUDITAR ===

=== DOBLE AUDITORÍA EDITORIAL UNIFICADA (AGENTES 2A Y 2B EN UNA SOLA EVALUACIÓN) ===
Evalúa de forma independiente ambos dictámenes y devuélvelos en \`agent2A\` y \`agent2B\`:

1) AGENTE 2A — CONTINUIDAD, POV ESTRICTO Y ÉTICA:
- Continuidad exacta con la Biblia «Claire y Ethan», Crónicas (edades Zoe [16] y Maya [9], relación Ethan–Hannah, Boston [Back Bay/South End] y Seattle en el desenlace del Libro 3). Cero nombres ajenos al elenco canónico.
- POV único estricto por capítulo (tercera persona focalizada íntima alternando Claire/Ethan, sin head-hopping).
- Slow burn ético inquebrantable (cero adulterio físico premeditado, cero villanización artificial de Hannah).
- Coherencia estructural (~420 páginas = 44 capítulos de ~2.400–2.600 pal., o extractos de ~500–600 pal./cap en Mini-Libro).

2) AGENTE 2B — CALIDEZ HUMANA E IMPREVISIBILIDAD:
- Calidez emocional, subtexto y verdad psicológica (pulso híbrido Alice Kellen + Elísabet Benavent; evitar tramas mecánicas o clichés repetitivos).
- Imprevisibilidad cotidiana orgánica (microhistorias en Boston, trabajo freelance de Claire, obra/planos de Ethan, universo compartido).
- Autenticidad de Zoe (16, lúcida y sarcástica) y Maya (9, imaginativa y cable a tierra).
- Naturalidad en diálogos y fluidez narrativa.

Criterio justo de puntuación:
- Si hay fallos relevantes, puntúa entre 1 y 9 con correcciones concretas y concisas (máx. 4 puntos).
- Si cumple con solidez editorial lista para avanzar, otorga 10/10 (con \`corrections: []\`).`;

      const unifiedResponse = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_LITE,
          contents: unifiedAuditPrompt,
          config: {
            systemInstruction: appendEditorDirectives(
              'Eres el Comité Dual de Auditoría (Agente 2A de Continuidad/POV/Ética + Agente 2B de Calidez Humana e Imprevisibilidad) para la Trilogía «Claire y Ethan». Evalúas ambos ejes con rigor justo, diagnósticos breves y correcciones accionables en una única respuesta JSON.',
              editorNotes,
              chapterFeedback
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                agent2A: auditSchema,
                agent2B: auditSchema,
              },
              required: ['agent2A', 'agent2B'],
            },
          },
        })
      );

      const parsedBoth = parseJsonSafe<{
        agent2A: { score: number; diagnosis: string; corrections: string[] };
        agent2B: { score: number; diagnosis: string; corrections: string[] };
      }>(unifiedResponse.text, 'Auditoría Dual Unificada 2A/2B');

      const parsed2A = parsedBoth.agent2A || { score: 8, diagnosis: '', corrections: [] };
      const parsed2B = parsedBoth.agent2B || { score: 8, diagnosis: '', corrections: [] };

      const now = new Date().toISOString();
      const score2A = Math.max(1, Math.min(10, Math.round(Number(parsed2A.score) || 1)));
      const score2B = Math.max(1, Math.min(10, Math.round(Number(parsed2B.score) || 1)));

      const agent2A = {
        score: score2A,
        passed: score2A === 10,
        diagnosis: parsed2A.diagnosis || '',
        corrections: score2A === 10 ? [] : parsed2A.corrections || [],
        auditedAt: now,
      };
      const agent2B = {
        score: score2B,
        passed: score2B === 10,
        diagnosis: parsed2B.diagnosis || '',
        corrections: score2B === 10 ? [] : parsed2B.corrections || [],
        auditedAt: now,
      };

      const usage = extractUsageMetadata(
        unifiedResponse,
        MODEL_LITE,
        'low',
        `audit-2a-2b L${bookNumber} (${targetType})`
      );

      res.json({
        agent2A,
        agent2B,
        bothCertified: agent2A.passed && agent2B.passed,
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AGENTE 1 (FASE 2): Esbozo detallado de capítulo individual
  // Model: gemini-4-hydrogen | ThinkingLevel.MEDIUM | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/architect-chapter', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        sharedUniverseSeeds = [],
        bookNumber,
        bookTitle,
        priorChaptersSummary = '',
        escaletaEntry,
        previousOutline,
        auditFeedback,
        editorNotes = '',
        chapterFeedback = '',
      } = req.body;

      const ai = getGeminiClient();
      // Drastic TPM reduction: ONLY Story Bible (+ prior chronicles) + current chapter Escaleta row + brief closing summary of previous chapter
      const cachedPrefix = buildCachedPrefix(bible, chronicles, []);

      const cleanChapGlobalNotes = typeof editorNotes === 'string' ? editorNotes.trim() : '';
      const cleanChapFeedback = typeof chapterFeedback === 'string' ? chapterFeedback.trim() : '';

      const editorBlock =
        cleanChapGlobalNotes || cleanChapFeedback
          ? `\n=== PRIORIDAD EDITOR HUMANO ===\nAplica con prioridad absoluta todas las Directrices y Correcciones del Editor indicadas en las instrucciones de sistema (prevalecen sobre cualquier esbozo previo).\n`
          : '';

      const revisionBlock =
        previousOutline && (auditFeedback || cleanChapFeedback || cleanChapGlobalNotes)
          ? `\n=== REVISIÓN OBLIGATORIA ===
Esbozo anterior a corregir:
${previousOutline}
${
  auditFeedback
    ? `
Notas Agente 2A (${auditFeedback.agent2A?.score}/10): ${auditFeedback.agent2A?.diagnosis}
Correcciones 2A: ${(auditFeedback.agent2A?.corrections || []).join(' | ')}

Notas Agente 2B (${auditFeedback.agent2B?.score}/10): ${auditFeedback.agent2B?.diagnosis}
Correcciones 2B: ${(auditFeedback.agent2B?.corrections || []).join(' | ')}`
    : ''
}
=== FIN DE REVISIÓN ===\n`
          : '';

      const compactPriorSummary =
        typeof priorChaptersSummary === 'string' ? priorChaptersSummary.trim().slice(0, 420) : '';

      const prompt = `${cachedPrefix}
=== TAREA DEL AGENTE 1: ESBOZO DETALLADO DE CAPÍTULO ===
Libro ${bookNumber}: "${bookTitle}"
Capítulo ${escaletaEntry.number}: "${escaletaEntry.title}"
POV exclusivo obligatorio: ${escaletaEntry.pov} (tercera persona focalizada íntima, CERO head-hopping).
Plano temporal: ${escaletaEntry.timePlane}
Extensión objetivo para el escritor (Fase 2): ${escaletaEntry.targetWords || 2500} palabras (~2.400–2.600 palabras).
Sinopsis de escaleta: ${escaletaEntry.synopsis}
Microhistoria prevista: ${escaletaEntry.microStory}
Pista de siembra: ${escaletaEntry.foreshadowingSeed}
${escaletaEntry.parallelCharacterNote ? `Cruce de Universo Compartido previsto: ${escaletaEntry.parallelCharacterNote}` : ''}
${compactPriorSummary ? `=== BREVE RESUMEN DE CIERRE DEL CAPÍTULO INMEDIATAMENTE ANTERIOR ===\n${compactPriorSummary}\n` : ''}
${editorBlock}${revisionBlock}
Diseña un esbozo escénico detallado (5 a 7 beats claros en Markdown) para que el Agente 3A escriba un capítulo inolvidable de ~2.400–2.600 palabras:
- Apertura sensorial inmediata anclada estrictamente en el POV de ${escaletaEntry.pov} en Boston (o Seattle si corresponde al desenlace del Libro 3).
- Desarrollo orgánico de la microhistoria cotidiana, imprevisto freelance de Claire o interacción genuina con Zoe (High School) y Maya (Elementary School) sin caer en esquematismo.
- Universo Compartido y Easter Eggs: cuando encaje orgánicamente en la escena (café de Back Bay/South End, vecindario, clientes del estudio de diseño o familia inmigrante del barrio), siembra o retoma un cruce sutil con un personaje paralelo memorable; si este capítulo introduce o desarrolla uno, documéntalo en \`parallelSeed\`.
- Subtexto emocional, diálogos clave con lo no dicho, respeto absoluto al slow burn ético y trato humano hacia Hannah.
- Cierre con gancho emocional sutil y coherencia total con el resto de la trilogía.`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_WRITER,
          contents: prompt,
          config: {
            systemInstruction: appendEditorDirectives(
              'Eres el Agente 1 (Arquitecto e Imprevisibilidad Humana). Construyes esbozos escénicos profundos, cálidos, exactos en POV único (Claire o Ethan) y ricos en detalle cotidiano de Boston/Seattle y easter eggs del universo compartido para women’s fiction contemporánea (~2.400–2.600 palabras por capítulo). Responde únicamente en JSON.',
              editorNotes,
              chapterFeedback
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            maxOutputTokens: 16384,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                outline: {
                  type: Type.STRING,
                  description: 'Esbozo escénico completo en Markdown (5–7 beats, conflictos, subtexto, detalles sensoriales).',
                },
                microStory: { type: Type.STRING },
                foreshadowingSeed: { type: Type.STRING },
                parallelCharacterNote: {
                  type: Type.STRING,
                  description: 'Breve nota del cruce paralelo o easter egg en este capítulo (vacío si no aplica).',
                },
                parallelSeed: {
                  type: Type.OBJECT,
                  description:
                    'Si este capítulo introduce o desarrolla a un personaje secundario memorable del universo compartido, complétalo; si no, deja name vacío.',
                  properties: {
                    name: { type: Type.STRING },
                    roleInDailyLife: { type: Type.STRING },
                    sceneContext: { type: Type.STRING },
                    easterEggs: { type: Type.ARRAY, items: { type: Type.STRING } },
                    spinOffHook: { type: Type.STRING },
                  },
                  required: ['name', 'roleInDailyLife', 'sceneContext', 'easterEggs', 'spinOffHook'],
                },
              },
              required: ['title', 'outline', 'microStory', 'foreshadowingSeed'],
            },
          },
        })
      );

      const parsed = parseJsonSafe<{
        title: string;
        outline: string;
        microStory: string;
        foreshadowingSeed: string;
        parallelCharacterNote?: string;
        parallelSeed?: {
          name: string;
          roleInDailyLife: string;
          sceneContext: string;
          easterEggs: string[];
          spinOffHook: string;
        };
      }>(response.text, 'Agente 1 (Esbozo Capítulo)');

      const normalizedParallelSeed =
        parsed.parallelSeed && parsed.parallelSeed.name?.trim()
          ? {
              id: makeSeedId(parsed.parallelSeed.name, escaletaEntry.number),
              name: parsed.parallelSeed.name.trim(),
              roleInDailyLife: parsed.parallelSeed.roleInDailyLife?.trim() || '',
              appearances: [
                {
                  bookNumber: Number(bookNumber) as 1 | 2 | 3,
                  chapterRef: `Cap. ${escaletaEntry.number}`,
                  sceneContext: parsed.parallelSeed.sceneContext?.trim() || '',
                },
              ],
              easterEggs: Array.isArray(parsed.parallelSeed.easterEggs)
                ? parsed.parallelSeed.easterEggs.filter(Boolean)
                : [],
              spinOffHook: parsed.parallelSeed.spinOffHook?.trim() || '',
              sourceAgent: 'AGENT_1' as const,
              updatedAt: new Date().toISOString(),
            }
          : null;

      const usage = extractUsageMetadata(
        response,
        MODEL_WRITER,
        'low',
        `architect-chapter L${bookNumber} Cap.${escaletaEntry.number}`
      );

      res.json({
        title: parsed.title || escaletaEntry.title,
        pov: escaletaEntry.pov,
        outline: parsed.outline,
        microStory: parsed.microStory || escaletaEntry.microStory,
        foreshadowingSeed: parsed.foreshadowingSeed || escaletaEntry.foreshadowingSeed,
        parallelCharacterNote:
          parsed.parallelCharacterNote?.trim() || escaletaEntry.parallelCharacterNote || undefined,
        parallelSeed: normalizedParallelSeed,
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AGENTE 3A: Escritor Maestro en Español (SOLO esbozos certificados 10/10 en 2A y 2B)
  // Meta: ~2.400–2.600 palabras/capítulo (~420 páginas en 44 capítulos)
  // Model: gemini-4-hydrogen | ThinkingLevel.MEDIUM | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/write-chapter', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        bookNumber,
        bookTitle,
        priorChaptersSummary = '',
        chapter,
        criticNotes,
        editorNotes = '',
        chapterFeedback = '',
        previousChapterText = '',
        isEditorRevision = false,
      } = req.body;

      if (!chapter) {
        res.status(400).json({
          error: 'Faltan los datos del capítulo para redactar.',
        });
        return;
      }

      const cleanEditorNotes = typeof editorNotes === 'string' ? editorNotes.trim() : '';
      const cleanChapterFeedback = typeof chapterFeedback === 'string' ? chapterFeedback.trim() : '';
      const cleanCriticNotes = typeof criticNotes === 'string' ? criticNotes.trim() : '';
      const cleanPreviousText =
        typeof previousChapterText === 'string' ? previousChapterText.trim() : '';

      const ai = getGeminiClient();
      const cachedPrefix = buildCachedPrefix(bible, chronicles, []);
      const compactPriorSummary =
        typeof priorChaptersSummary === 'string' ? priorChaptersSummary.trim().slice(0, 420) : '';

      const criticBlock = cleanCriticNotes
        ? `\n=== NOTAS DEL AGENTE 4 (CRÍTICO LITERARIO) PARA REGENERACIÓN ===
Aplica estas mejoras estilísticas y narrativas con máxima precisión al reescribir el capítulo:
${cleanCriticNotes}
=== FIN DE NOTAS DEL CRÍTICO ===\n`
        : '';

      const editorCorrectionsBlock =
        cleanEditorNotes || cleanChapterFeedback
          ? `\n=== PRIORIDAD EDITOR HUMANO ===\nAplica con prioridad absoluta todas las Directrices Globales y el Feedback Específico del Editor indicados en las instrucciones de sistema (si contradicen el esbozo o el borrador previo, prevalece siempre el editor humano).\n`
          : '';

      const previousDraftBlock = cleanPreviousText
        ? `\n=== BORRADOR ANTERIOR DEL CAPÍTULO ${chapter.number} A CORREGIR ===
Toma este borrador existente como base, conserva lo que funciona bien y aplica de forma visible, completa y coherente todas las correcciones solicitadas arriba:
${cleanPreviousText.slice(0, 28000)}
=== FIN DE BORRADOR ANTERIOR ===\n`
        : '';

      const outlineSource =
        (typeof chapter.outline === 'string' && chapter.outline.trim()) ||
        (typeof chapter.synopsis === 'string' && chapter.synopsis.trim()) ||
        'Sigue la continuidad exacta de la Biblia Argumental y del borrador anterior.';

      const prompt = `${cachedPrefix}
=== TAREA DEL AGENTE 3A: ESCRITOR MAESTRO EN ESPAÑOL ===
Libro ${bookNumber}: "${bookTitle}"
Capítulo ${chapter.number}: "${chapter.title}"
POV EXCLUSIVO: ${chapter.pov} (tercera persona focalizada íntima; solo podemos acceder a los pensamientos, percepciones y recuerdos de ${chapter.pov}. CERO head-hopping).
Plano temporal: ${chapter.timePlane || 'Presente (Boston)'}
Extensión objetivo obligatoria: entre **2.400 y 2.600 palabras** de narrativa literaria completa (~420 páginas en 44 capítulos).

${compactPriorSummary ? `=== BREVE RESUMEN DE CIERRE DEL CAPÍTULO INMEDIATAMENTE ANTERIOR ===\n${compactPriorSummary}\n` : ''}
=== ESBOZO BASE DEL CAPÍTULO ===
${outlineSource}
=== FIN DE ESBOZO ===
${editorCorrectionsBlock}${criticBlock}${previousDraftBlock}
INSTRUCCIONES DE PROSA:
- Estilo híbrido Alice Kellen (ritmo ágil, lirismo sobrio, capítulos emotivos que se devoran) + Elísabet Benavent (introspección psicológica profunda, humor autocrítico de Claire, diálogos afilados cargados de subtexto).
- Ambientación norteamericana orgánica (Boston: Back Bay, South End, High School de Zoe, Elementary School de Maya; y Seattle en el cierre del Libro 3).
- Usa raya de diálogo española (—) correctamente puntuada.
- Mantén slow burn ético absoluto, cero adulterio físico premeditado, trato respetuoso y humano hacia Hannah.
- Entrega directamente el capítulo literario completo en Markdown (empezando por el encabezado del capítulo), sin notas metacomentario ni explicaciones fuera de la ficción.`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_WRITER,
          contents: prompt,
          config: {
            systemInstruction: appendEditorDirectives(
              'Eres el Agente 3A (Escritor Maestro en Español) de narrativa femenina contemporánea (women’s fiction). Escribes prosa literaria madura, cálida, ágil y psicológicamente verosímil de ~2.400–2.600 palabras respetando estrictamente la tercera persona focalizada íntima de Claire o Ethan. Cuando el editor humano proporciona correcciones específicas, aplicarlas con fidelidad total es tu máxima prioridad.',
              editorNotes,
              chapterFeedback
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            maxOutputTokens: 16384,
          },
        })
      );

      const text = (response.text || '').trim();
      const usage = extractUsageMetadata(
        response,
        MODEL_WRITER,
        'low',
        `write-chapter L${bookNumber} Cap.${chapter.number}`
      );
      res.json({
        text,
        wordCount: countWords(text),
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AGENTE 3B (LOTE MINI-LIBRO): Transcreación en lotes de los 44 extractos del Mini-Libro
  // Model: gemini-4-hydrogen | ThinkingLevel.LOW | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/transcreate-minibook-batch', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        sharedUniverseSeeds = [],
        bookNumber,
        bookTitle,
        targetLang,
        chaptersBatch = [],
        batchIndex = 1,
        totalBatches = 11,
        editorNotes = '',
      } = req.body;

      const langInfo = LANGUAGE_GUIDES[targetLang];
      if (!langInfo) {
        res.status(400).json({ error: `Idioma de destino no soportado: ${targetLang}` });
        return;
      }

      const ai = getGeminiClient();
      const cachedPrefix = buildCachedPrefix(bible, chronicles, []);

      const sourceBlock = chaptersBatch
        .map(
          (c: { number: number; title: string; pov: string; sourceEsExcerpt: string }) =>
            `--- CAPÍTULO ${c.number}: "${c.title}" (POV: ${c.pov}) ---\n${c.sourceEsExcerpt}`
        )
        .join('\n\n');

      const prompt = `${cachedPrefix}
=== TAREA DEL AGENTE 3B: TRANSCREACIÓN NATIVA DE MINI-LIBRO (LOTE ${batchIndex}/${totalBatches}) ===
Volumen: Libro ${bookNumber} — "${bookTitle}"
Idioma y mercado destino: ${langInfo.label}
Guía de estilo del mercado: ${langInfo.marketStyle}

REGLA DE ORO: PROHIBIDA LA TRADUCCIÓN LITERAL.
Transcrea nativamente cada uno de los ${chaptersBatch.length} extractos narrativos de este lote al estándar literario de women's fiction del mercado ${targetLang}:
- Adapta cadencia, diálogos (con puntuación nativa del idioma ${targetLang}), humor autocrítico y modismos.
- Conserva intactos los nombres propios (Claire, Ethan, Zoe, Maya, Hannah, Boston, Seattle), el POV focalizado íntimo y la extensión narrativa equivalente (~500–600 palabras por capítulo).

=== EXTRACTOS MAESTROS EN ESPAÑOL ===
${sourceBlock}
=== FIN DEL LOTE ===

Devuelve únicamente JSON con el array \`excerpts\` en orden numérico.`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_LITE,
          contents: prompt,
          config: {
            systemInstruction: appendEditorDirectives(
              `Eres el Agente 3B, transcreador literario nativo para el mercado ${langInfo.label}. Reescribes con alma nativa manteniendo fidelidad argumental y emocional absoluta. Responde únicamente en JSON válido.`,
              editorNotes
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                excerpts: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      chapterNumber: { type: Type.INTEGER },
                      proseExcerpt: { type: Type.STRING },
                    },
                    required: ['chapterNumber', 'proseExcerpt'],
                  },
                },
              },
              required: ['excerpts'],
            },
          },
        })
      );

      const parsed = parseJsonSafe<{
        excerpts: Array<{ chapterNumber: number; proseExcerpt: string }>;
      }>(response.text, `Agente 3B (Mini-Libro ${targetLang} Lote ${batchIndex}/${totalBatches})`);

      const usage = extractUsageMetadata(
        response,
        MODEL_LITE,
        'minimal',
        `transcreate-minibook L${bookNumber} ${targetLang} (${batchIndex}/${totalBatches})`
      );

      res.json({
        excerpts: (parsed.excerpts || []).map((item) => ({
          chapterNumber: Number(item.chapterNumber),
          proseExcerpt: (item.proseExcerpt || '').trim(),
          wordCount: countWords(item.proseExcerpt || ''),
        })),
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AGENTE 3B: Transcreador Multilingüe de Capítulo (EN, FR, PT, IT, DE)
  // Model: gemini-4-hydrogen | ThinkingLevel.LOW | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/transcreate', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        sharedUniverseSeeds = [],
        bookNumber,
        bookTitle,
        targetLang,
        contentType = 'chapter',
        sourceEsText,
        chapterTitle,
        pov,
        criticNotes,
        editorNotes = '',
      } = req.body;

      const langInfo = LANGUAGE_GUIDES[targetLang];
      if (!langInfo) {
        res.status(400).json({ error: `Idioma de destino no soportado: ${targetLang}` });
        return;
      }

      const ai = getGeminiClient();
      const cachedPrefix = buildCachedPrefix(bible, chronicles, []);

      const criticBlock = criticNotes
        ? `\n=== NOTAS DEL AGENTE 4 (CRÍTICO LITERARIO) PARA MEJORAR ESTA TRANSCREACIÓN ===
${criticNotes}
=== FIN DE NOTAS ===\n`
        : '';

      const prompt = `${cachedPrefix}
=== TAREA DEL AGENTE 3B: TRANSCREACIÓN LITERARIA NATIVA ===
Volumen: Libro ${bookNumber} — "${bookTitle}"
Idioma y mercado destino: ${langInfo.label}
Guía de estilo del mercado: ${langInfo.marketStyle}
Tipo de contenido: ${contentType === 'mini-book' ? 'Mini-Libro Editorial Completo (Fase 1)' : `Capítulo completo — "${chapterTitle || ''}" (POV exclusivo: ${pov || 'N/A'})`}

REGLA DE ORO: PROHIBIDA LA TRADUCCIÓN LITERAL.
Realiza una TRANSCREACIÓN LITERARIA nativa:
- Adapta cadencia, ritmo de frases, puntuación de diálogo nativa del idioma destino, humor autocrítico, modismos y subtexto al estándar editorial de women's fiction del mercado ${targetLang}.
- Conserva intactos los nombres propios (Claire, Ethan, Zoe, Maya, Hannah, Boston, Seattle), la continuidad de hechos, el POV focalizado íntimo y la carga emocional de cada escena.
${criticBlock}
=== TEXTO MAESTRO EN ESPAÑOL ===
${sourceEsText}
=== FIN DEL TEXTO MAESTRO ===

Devuelve únicamente el texto transcreado completo en ${targetLang} (en formato Markdown limpio, sin comentarios editoriales externos).`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_LITE,
          contents: prompt,
          config: {
            systemInstruction: appendEditorDirectives(
              `Eres el Agente 3B, transcreador literario nativo especializado en contemporary women's fiction para el mercado ${langInfo.label}. Nunca traduces literalmente: reescribes con alma nativa manteniendo fidelidad argumental y emocional absoluta.`,
              editorNotes
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          },
        })
      );

      const text = (response.text || '').trim();
      const firstHeadingMatch = text.match(/^#+\s+(.+)$/m);
      const usage = extractUsageMetadata(
        response,
        MODEL_LITE,
        'minimal',
        `transcreate L${bookNumber} ${targetLang}`
      );
      res.json({
        text,
        wordCount: countWords(text),
        translatedTitle: firstHeadingMatch ? firstHeadingMatch[1].trim() : undefined,
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AGENTE 4: Crítico Literario y QA Final
  // Model: gemini-4-hydrogen | ThinkingLevel.MEDIUM | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/critic-qa', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        sharedUniverseSeeds = [],
        bookNumber,
        bookTitle,
        language,
        chapterNumber,
        chapterTitle,
        pov,
        chapterText,
        sourceEsText,
        editorNotes = '',
      } = req.body;

      const ai = getGeminiClient();
      const cachedPrefix = buildCachedPrefix(bible, chronicles, []);

      const prompt = `${cachedPrefix}
=== TAREA DEL AGENTE 4: CRÍTICO LITERARIO Y QA FINAL ===
Libro ${bookNumber}: "${bookTitle}"
Capítulo ${chapterNumber}: "${chapterTitle}" | POV esperado: ${pov}
Idioma auditado: ${language}

Evalúa este capítulo ${language === 'ES' ? 'maestro en español' : `transcreado en ${language}`} con ojo de editor jefe internacional:
1. Calidad literaria, ritmo, subtexto emocional y fluidez nativa en ${language} (cero calcos o traducciones rígidas si no es ES).
2. Rigor de tercera persona focalizada íntima exclusiva de ${pov} (cero head-hopping).
3. Fidelidad a la Biblia Argumental «Claire y Ethan», ambientación auténtica en Boston/Seattle, ética slow burn (sin adulterio ni villanización de Hannah), y voces auténticas de Zoe y Maya.
4. Extensión y ritmo adecuados para publicación digital en Kindle Unlimited (~2.400–2.600 palabras por capítulo para ~420 páginas).
${sourceEsText && language !== 'ES' ? `\n=== REFERENCIA MAESTRA EN ESPAÑOL (extracto para contraste) ===\n${sourceEsText.slice(0, 6000)}\n` : ''}
=== TEXTO DEL CAPÍTULO A AUDITAR (${language}) ===
${chapterText}
=== FIN DEL TEXTO ===`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_LITE,
          contents: prompt,
          config: {
            systemInstruction: appendEditorDirectives(
              'Eres el Agente 4 (Crítico Literario y QA Final). Emitirás una nota del 1 al 10, un diagnóstico editorial claro en español y notas de revisión precisas listas para regenerar el capítulo si el editor lo solicita. Responde únicamente en JSON.',
              editorNotes
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                score: { type: Type.INTEGER, description: 'Puntuación del 1 al 10' },
                diagnosis: { type: Type.STRING, description: 'Diagnóstico editorial global en español' },
                strengths: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Fortalezas literarias destacadas',
                },
                issues: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Aspectos mejorables o alertas detectadas',
                },
                revisionNotes: {
                  type: Type.STRING,
                  description:
                    'Instrucciones concretas y accionables para regenerar este capítulo con el Agente 3A o 3B.',
                },
              },
              required: ['score', 'diagnosis', 'strengths', 'issues', 'revisionNotes'],
            },
          },
        })
      );

      const parsed = parseJsonSafe<{
        score: number;
        diagnosis: string;
        strengths: string[];
        issues: string[];
        revisionNotes: string;
      }>(response.text, 'Agente 4 (Crítico QA)');

      const usage = extractUsageMetadata(
        response,
        MODEL_LITE,
        'low',
        `critic-qa L${bookNumber} Cap.${chapterNumber} (${language})`
      );

      res.json({
        score: Math.max(1, Math.min(10, Math.round(Number(parsed.score) || 7))),
        diagnosis: parsed.diagnosis || '',
        strengths: parsed.strengths || [],
        issues: parsed.issues || [],
        revisionNotes: parsed.revisionNotes || '',
        auditedAt: new Date().toISOString(),
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AGENTE 5: Puente de Transición de Saga (Crónica Consolidada Inter-Volumen)
  // Model: gemini-4-hydrogen | ThinkingLevel.HIGH | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/bridge-chronicle', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        sharedUniverseSeeds = [],
        bookNumber,
        bookTitle,
        nextBookTitle,
        bookContentDigest,
        editorNotes = '',
      } = req.body;

      const ai = getGeminiClient();
      const cachedPrefix = buildCachedPrefix(bible, chronicles, sharedUniverseSeeds);

      const prompt = `${cachedPrefix}
=== TAREA DEL AGENTE 5: PUENTE DE TRANSICIÓN DE SAGA Y SEMILLERO DE UNIVERSO COMPARTIDO ===
Estás cerrando oficialmente el Libro ${bookNumber}: "${bookTitle}".
${nextBookTitle ? `Siguiente volumen a preparar: Libro ${bookNumber + 1} — "${nextBookTitle}".` : 'Este es el cierre definitivo de la trilogía (preparando el universo abierto para un futuro spin-off generacional de Zoe y Maya y novelas independientes del universo compartido).'}

=== MATERIAL PRODUCIDO DEL LIBRO ${bookNumber} ===
${bookContentDigest}
=== FIN DE MATERIAL PRODUCIDO ===

Sintetiza una **Crónica Consolidada de Continuidad** exhaustiva y precisa en español que se inyectará automáticamente como contexto canónico obligatorio al inicio de todos los prompts del siguiente volumen:
1. Hechos canónicos ocurridos y lugares/hitos establecidos en Boston (y Seattle si es el Libro 3), tanto en presente como en flashbacks.
2. Edades actualizadas y estado vital/escolar exacto de Zoe y Maya al cierre del Libro ${bookNumber}.
3. Evolución precisa de la relación Claire–Ethan y del desgaste/estado exacto de Ethan–Hannah.
4. Microhistorias recurrentes, objetos simbólicos y promesas/cabos abiertos que el siguiente libro debe retomar o resolver.
5. ÍNDICE DE PERSONAJES PARALELOS Y EASTER EGGS (SEMILLERO DE UNIVERSO COMPARTIDO): Identifica, audita y consolida TODOS los personajes secundarios memorables que se cruzaron de forma orgánica con Claire y Ethan en este volumen (familias o parejas inmigrantes con historias de superación, vecinos de Back Bay/South End, clientes del estudio freelance de diseño, trabajadores del café, etc.). Registra en \`parallelCharactersIndex\` sus nombres exactos, su rol cotidiano, en qué capítulos aparecen, los «easter eggs» sutiles sembrados y un gancho argumental sólido listo para escribir sus propias novelas independientes en el mismo universo. Incluye también un resumen de este índice al final de \`chronicleMarkdown\`.`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_WRITER,
          contents: prompt,
          config: {
            systemInstruction: appendEditorDirectives(
              'Eres el Agente 5 (Puente de Transición de Saga y Arquitecto de Universo Compartido para la Trilogía Claire y Ethan). Tu Crónica Consolidada garantiza continuidad milimétrica entre volúmenes y construye el Índice de Personajes Paralelos y Easter Eggs listo para futuras novelas independientes. Responde únicamente en JSON.',
              editorNotes
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                chronicleMarkdown: {
                  type: Type.STRING,
                  description:
                    'Crónica Consolidada completa en Markdown estructurado lista para inyectarse como contexto obligatorio.',
                },
                zoeAgeEnd: { type: Type.STRING, description: 'Edad y etapa vital actualizada de Zoe al cerrar el libro.' },
                mayaAgeEnd: { type: Type.STRING, description: 'Edad y etapa vital actualizada de Maya al cerrar el libro.' },
                ethanHannahStatus: {
                  type: Type.STRING,
                  description: 'Estado preciso de la relación entre Ethan y Hannah al cierre del libro.',
                },
                openThreads: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Cabos abiertos y semillas narrativas pendientes para el siguiente volumen.',
                },
                parallelCharactersIndex: {
                  type: Type.ARRAY,
                  description:
                    'Índice consolidado de personajes paralelos y easter eggs detectados en este libro, listos para novelas independientes.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      roleInDailyLife: { type: Type.STRING },
                      chapterRef: { type: Type.STRING },
                      sceneContext: { type: Type.STRING },
                      easterEggs: { type: Type.ARRAY, items: { type: Type.STRING } },
                      spinOffHook: { type: Type.STRING },
                    },
                    required: [
                      'name',
                      'roleInDailyLife',
                      'chapterRef',
                      'sceneContext',
                      'easterEggs',
                      'spinOffHook',
                    ],
                  },
                },
              },
              required: [
                'chronicleMarkdown',
                'zoeAgeEnd',
                'mayaAgeEnd',
                'ethanHannahStatus',
                'openThreads',
                'parallelCharactersIndex',
              ],
            },
          },
        })
      );

      const parsed = parseJsonSafe<{
        chronicleMarkdown: string;
        zoeAgeEnd: string;
        mayaAgeEnd: string;
        ethanHannahStatus: string;
        openThreads: string[];
        parallelCharactersIndex?: Array<{
          name: string;
          roleInDailyLife: string;
          chapterRef: string;
          sceneContext: string;
          easterEggs: string[];
          spinOffHook: string;
        }>;
      }>(response.text, 'Agente 5 (Puente de Transición)');

      const now = new Date().toISOString();
      const normalizedIndex = (parsed.parallelCharactersIndex || [])
        .filter((s) => s && s.name?.trim())
        .map((s, idx) => ({
          id: makeSeedId(s.name, idx),
          name: s.name.trim(),
          roleInDailyLife: s.roleInDailyLife?.trim() || '',
          appearances: [
            {
              bookNumber: Number(bookNumber) as 1 | 2 | 3,
              chapterRef: s.chapterRef?.trim() || `Libro ${bookNumber}`,
              sceneContext: s.sceneContext?.trim() || '',
            },
          ],
          easterEggs: Array.isArray(s.easterEggs) ? s.easterEggs.filter(Boolean) : [],
          spinOffHook: s.spinOffHook?.trim() || '',
          sourceAgent: 'AGENT_5' as const,
          updatedAt: now,
        }));

      const usage = extractUsageMetadata(
        response,
        MODEL_WRITER,
        'medium',
        `bridge-chronicle L${bookNumber}`
      );

      res.json({
        fromBook: bookNumber,
        bookTitle,
        chronicleMarkdown: parsed.chronicleMarkdown || '',
        zoeAgeEnd: parsed.zoeAgeEnd || '',
        mayaAgeEnd: parsed.mayaAgeEnd || '',
        ethanHannahStatus: parsed.ethanHannahStatus || '',
        openThreads: parsed.openThreads || [],
        parallelCharactersIndex: normalizedIndex,
        generatedAt: now,
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // FASE 3: Ensamblaje Final Editorial (Portada, Dedicatoria, Prólogo, Epílogo, Nota)
  // Model: gemini-4-hydrogen | ThinkingLevel.MEDIUM | NO legacy sampling params
  // ---------------------------------------------------------------------------
  app.post('/api/agents/assemble-frontmatter', async (req, res) => {
    try {
      const {
        bible,
        chronicles = [],
        bookNumber,
        bookTitle,
        bookSubtitle = '',
        chapterTitles = [],
        editorNotes = '',
      } = req.body;

      const ai = getGeminiClient();
      const cachedPrefix = buildCachedPrefix(bible, chronicles, []);

      const prompt = `${cachedPrefix}
=== TAREA DE FASE 3: ENSAMBLAJE EDITORIAL FINAL DEL LIBRO ${bookNumber} ===
Título: "${bookTitle}"
Subtítulo: "${bookSubtitle}"
Capítulos validados (${chapterTitles.length}):
${(chapterTitles as string[]).slice(0, 50).join('\n')}

Redacta en español literario impecable los elementos editoriales complementarios listos para maquetación y publicación:
1. \`tagline\`: Frase breve evocadora para la portada (máx. 18 palabras).
2. \`dedication\`: Dedicatoria cálida, elegante y literaria (2–4 líneas).
3. \`prologue\`: Introducción / Prólogo editorial o literario breve (~200–320 palabras) que abra el tono emocional del volumen sin hacer spoilers del desenlace.
4. \`epilogue\`: Propuesta de Epílogo breve de cierre (~250–380 palabras) coherente con la Biblia y el final del Libro ${bookNumber}.
5. \`authorNote\`: Nota de despedida y agradecimientos dirigida a los lectores (~120–180 palabras).

Devuelve exclusivamente JSON válido.`;

      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: MODEL_WRITER,
          contents: prompt,
          config: {
            systemInstruction: appendEditorDirectives(
              'Eres un editor literario senior especializado en women’s fiction contemporánea (Trilogía «Claire y Ethan»). Redactas textos de portada, dedicatorias, prólogos, epílogos y notas de autor elegantes y listas para publicación. Responde únicamente en JSON válido.',
              editorNotes
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                tagline: { type: Type.STRING },
                dedication: { type: Type.STRING },
                prologue: { type: Type.STRING },
                epilogue: { type: Type.STRING },
                authorNote: { type: Type.STRING },
              },
              required: ['tagline', 'dedication', 'prologue', 'epilogue', 'authorNote'],
            },
          },
        })
      );

      const parsed = parseJsonSafe<{
        tagline: string;
        dedication: string;
        prologue: string;
        epilogue: string;
        authorNote: string;
      }>(response.text, 'Fase 3 (Ensamblaje Editorial)');

      const usage = extractUsageMetadata(
        response,
        MODEL_WRITER,
        'low',
        `assemble-frontmatter L${bookNumber}`
      );

      res.json({
        tagline: parsed.tagline || '',
        dedication: parsed.dedication || '',
        prologue: parsed.prologue || '',
        epilogue: parsed.epilogue || '',
        authorNote: parsed.authorNote || '',
        usage,
      });
    } catch (err) {
      sendApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Vite Middleware (Dev) / Static Dist (Prod)
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // Prevent Vite HMR client from opening failing WebSocket connections in proxy environments
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.local');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + hash;
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use('/fonts', express.static(path.resolve(__dirname, 'public', 'fonts')));
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use('/fonts', express.static(path.join(distPath, 'fonts')));
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Orquestador de Saga (Claire y Ethan) escuchando en http://0.0.0.0:${PORT} (writer=${MODEL_WRITER}, lite=${MODEL_LITE}, modo=ultra-economic)`
    );
  });
}

startServer().catch((err) => {
  console.error('Error al iniciar el servidor:', err);
  process.exit(1);
});
