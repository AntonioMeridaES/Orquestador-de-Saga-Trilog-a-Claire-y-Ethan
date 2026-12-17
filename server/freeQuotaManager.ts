import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildQuotaSnapshot, checkQuotaPlan, FREE_MODEL_LIMITS, nextQuotaReset,
  type FreeModel, type QuotaObservation, type QuotaPlan } from '../src/services/freeQuota';

interface Event {
  id: string; kind: 'start' | 'finish'; model: FreeModel; timestamp: string;
  estimatedInputTokens?: number; failed?: boolean; dailyBlocked?: boolean;
  promptTokens?: number; outputTokens?: number; thoughtsTokens?: number; totalTokens?: number;
}
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal?.throwIfAborted();
  const abort = () => { clearTimeout(timer); reject(signal?.reason || new Error('Cancelado')); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
  signal?.addEventListener('abort', abort, { once: true });
});

/** Durable local metering. It cannot observe requests sent by other applications to Google. */
export function createFreeQuotaManager(root = process.cwd(), runtime: {
  now?: () => number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
} = {}) {
  const clock = runtime.now || Date.now;
  const pause = runtime.sleep || sleep;
  const directory = path.join(root, 'data');
  const eventFile = path.join(directory, 'gemini-quota-events.jsonl');
  const legacyFile = path.join(directory, 'gemini-usage.jsonl');
  const trackedResponses = new WeakSet<object>();
  const queues = new Map<string, Promise<void>>();
  const read = (file: string): any[] => fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : [];
  const append = (event: Event) => {
    fs.mkdirSync(directory, { recursive: true });
    fs.appendFileSync(eventFile, JSON.stringify(event) + '\n', 'utf8');
  };
  const observations = (): QuotaObservation[] => {
    const byId = new Map<string, QuotaObservation>();
    for (const event of read(eventFile) as Event[]) {
      if (event.kind === 'start') byId.set(event.id, {
        id: event.id, model: event.model, startedAt: event.timestamp,
        estimatedInputTokens: event.estimatedInputTokens || 0,
      });
      else if (byId.has(event.id)) Object.assign(byId.get(event.id)!, {
        failed: event.failed, dailyBlocked: event.dailyBlocked, promptTokens: event.promptTokens,
        outputTokens: event.outputTokens, thoughtsTokens: event.thoughtsTokens, totalTokens: event.totalTokens,
      });
    }
    // Older successful calls are imported once logically; new usage records have a tracking marker.
    const legacy = read(legacyFile).filter(o => !o.coveredByQuotaMeter).map((o, i) => ({
      id: `legacy-${i}`, model: o.model, startedAt: o.timestamp, estimatedInputTokens: o.promptTokens || 0,
      promptTokens: o.promptTokens, outputTokens: o.outputTokens, thoughtsTokens: o.thoughtsTokens, totalTokens: o.totalTokens,
    }));
    return [...byId.values(), ...legacy];
  };
  const snapshot = () => buildQuotaSnapshot(observations(), clock());

  async function generate<T extends { usageMetadata?: any }>(params: any, call: () => Promise<T>): Promise<T> {
    const model = String(params.model || '').replace(/^models\//, '') as FreeModel;
    if (!FREE_MODEL_LIMITS[model]) throw new Error('Modelo sin cuota gratuita configurada; no se ha enviado ninguna petición.');
    const signal = params.config?.abortSignal as AbortSignal | undefined;
    // Conservative local estimate; no additional countTokens request is needed.
    const input = Math.ceil(JSON.stringify({ contents: params.contents, system: params.config?.systemInstruction,
      schema: params.config?.responseSchema }).length / 2);
    if (input > FREE_MODEL_LIMITS[model].tpm) throw new Error('El contexto supera el límite TPM configurado; no se ha enviado ninguna petición.');
    const previous = queues.get(model) || Promise.resolve();
    let release!: () => void;
    queues.set(model, new Promise<void>(resolve => { release = resolve; }));
    let id = '';
    try {
      await previous;
      while (true) {
        signal?.throwIfAborted();
        const now = clock();
        const records = observations();
        const current = buildQuotaSnapshot(records, now).models.find(m => m.model === model)!;
        if (!current.remainingToday) throw new Error(`429 RPD: cuota diaria local de ${current.label} agotada. Reinicio: ${new Date(nextQuotaReset(now)).toISOString()}.`);
        const recent = records.filter(o => o.model === model && Date.parse(o.startedAt) > now - 60000 && Date.parse(o.startedAt) <= now);
        let delay = Math.max(0, Date.parse(current.nextRequestAt) - now);
        if (recent.length >= current.rpm || current.inputTokensLastMinute + input > current.tpm) {
          delay = Math.max(delay, Math.min(...recent.map(o => Date.parse(o.startedAt))) + 61000 - now);
        }
        if (!delay) break;
        await pause(delay, signal);
      }
      id = randomUUID();
      append({ id, kind: 'start', model, timestamp: new Date(clock()).toISOString(), estimatedInputTokens: input });
    } finally { release(); }
    try {
      const response = await call();
      const u = response.usageMetadata;
      append({ id, kind: 'finish', model, timestamp: new Date(clock()).toISOString(),
        promptTokens: u?.promptTokenCount, outputTokens: u?.candidatesTokenCount,
        thoughtsTokens: u?.thoughtsTokenCount, totalTokens: u?.totalTokenCount });
      trackedResponses.add(response);
      return response;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      append({ id, kind: 'finish', model, timestamp: new Date(clock()).toISOString(), failed: true,
        dailyBlocked: /429|RESOURCE_EXHAUSTED/i.test(message) && /per.?day|RequestsPerDay|\bRPD\b|daily/i.test(message) });
      throw error;
    }
  }
  return { generate, snapshot, wasTracked: (response: object) => trackedResponses.has(response),
    check: (plan: QuotaPlan) => { const quota = snapshot(); return { ...checkQuotaPlan(quota, plan), quota }; } };
}
