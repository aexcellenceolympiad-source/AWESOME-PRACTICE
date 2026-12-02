import { GoogleGenAI, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';

const MODEL_FALLBACK_CHAIN = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
] as const;

// Cooldown map: `${keyIdx}:${model}` -> timestamp until which that slot is skipped
const slotCooldownUntil = new Map<string, number>();
// Cache dynamically discovered working models per key index
const discoveredModelsCache = new Map<number, { expiresAt: number; models: string[] }>();

function getConfiguredApiKeys(): string[] {
  const keys: string[] = [];
  const primary = process.env.GEMINI_API_KEY || '';
  const extraList = process.env.GEMINI_API_KEYS || '';
  const rawCombined = [
    ...primary.split(/[\s,]+/),
    ...extraList.split(/[\s,]+/),
    process.env.GEMINI_API_KEY_2 || '',
    process.env.GEMINI_API_KEY_3 || '',
    process.env.GEMINI_API_KEY_4 || '',
  ];
  for (const k of rawCombined) {
    const trimmed = k.trim();
    if (trimmed && !keys.includes(trimmed)) {
      keys.push(trimmed);
    }
  }
  return keys;
}

export function hasConfiguredEngineKey(): boolean {
  return getConfiguredApiKeys().length > 0;
}

function getErrorRawMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return 'Unknown engine error';
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  const raw = getErrorRawMessage(err);
  return (
    /"code"\s*:\s*429/i.test(raw) ||
    /\b429\b/.test(raw) ||
    /RESOURCE_EXHAUSTED/i.test(raw) ||
    /Quota exceeded/i.test(raw) ||
    /rate-limit/i.test(raw)
  );
}

function isModelNotFoundError(err: unknown): boolean {
  const raw = getErrorRawMessage(err);
  return (
    /NOT_FOUND/i.test(raw) ||
    /"code"\s*:\s*404/i.test(raw) ||
    /\b404\b/.test(raw) ||
    /not found for API version/i.test(raw) ||
    /not supported for generateContent/i.test(raw)
  );
}

function isAuthKeyError(err: unknown): boolean {
  const raw = getErrorRawMessage(err);
  return /PERMISSION_DENIED|API_KEY_INVALID|API key not valid|API key expired|\b403\b/i.test(raw);
}

function parseRetryDelaySeconds(raw: string): number | null {
  const secMatch = raw.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (secMatch) return Number(secMatch[1]);

  const humanMatch = raw.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (humanMatch) {
    const hrs = Number(humanMatch[1] || 0);
    const mins = Number(humanMatch[2] || 0);
    const secs = Number(humanMatch[3] || 0);
    return Math.ceil(hrs * 3600 + mins * 60 + secs);
  }
  return null;
}

function formatDurationHuman(totalSeconds: number): string {
  if (totalSeconds >= 3600) {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.round((totalSeconds % 3600) / 60);
    return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  }
  if (totalSeconds >= 60) {
    const mins = Math.ceil(totalSeconds / 60);
    return `${mins} min`;
  }
  return `${Math.max(1, Math.ceil(totalSeconds))}s`;
}

function extractInnerErrorMessage(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return trimmed;
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: string; status?: string; code?: number };
      message?: string;
    };
    const inner = parsed?.error?.message || parsed?.message;
    if (inner && typeof inner === 'string') {
      const codePrefix = parsed?.error?.code ? `(${parsed.error.code}) ` : '';
      return `${codePrefix}${inner}`;
    }
  } catch {
    const msgMatch = trimmed.match(/"message"\s*:\s*"([^"]+)"/);
    if (msgMatch?.[1]) return msgMatch[1];
  }
  return trimmed;
}

export function sanitizeEngineError(err: unknown): string {
  const raw = getErrorRawMessage(err);
  const extracted = extractInnerErrorMessage(raw);

  if (!hasConfiguredEngineKey()) {
    return 'Question engine is not configured on the server (GEMINI_API_KEY missing).';
  }

  if (isQuotaExceededError(err)) {
    const delaySec = parseRetryDelaySeconds(raw);
    const waitNote = delaySec ? ` (next reset in ~${formatDurationHuman(delaySec)})` : '';
    return `Daily Free Tier generation limit reached${waitNote}. Tip: Use 15-25 MCQs per test, enable billing on your server key, or publish immediately via Manual JSON Import.`;
  }

  if (isAuthKeyError(err) || /\b400\b.*API.?key/i.test(extracted)) {
    return 'Server question-engine key (GEMINI_API_KEY) is invalid, expired, or restricted. Please update GEMINI_API_KEY in server environment variables.';
  }

  if (isModelNotFoundError(err)) {
    return 'Configured question-generation model endpoint was not found on this API key. Check Diagnose Engine in Settings.';
  }

  if (/503|UNAVAILABLE|overloaded|high demand|try again later/i.test(extracted)) {
    return 'Question engine is temporarily busy due to high upstream demand. Click Generate Now to retry.';
  }

  if (/timeout|timed out|ETIMEDOUT|ECONNRESET|fetch failed|network|aborted/i.test(extracted)) {
    return 'Question engine connection timed out. Please retry Generate Now.';
  }

  if (/JSON|SyntaxError|Unexpected token|Unterminated string/i.test(extracted)) {
    return 'Question engine returned a partial response. Please retry Generate Now.';
  }

  // Strip any provider/model/URL references so zero AI brand names appear in UI
  const cleaned = extracted
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/gemini[\w.-]*/gi, 'question-engine')
    .replace(/\bgoogle\b/gi, 'upstream')
    .replace(/\bAIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned.startsWith('{') || cleaned.length > 260) {
    return 'Question engine experienced a temporary service error. Please run Diagnose Engine in Settings or use Manual JSON Import.';
  }
  return cleaned;
}

export class EngineError extends Error {
  statusCode: number;
  isQuota: boolean;

  constructor(message: string, statusCode = 500, isQuota = false) {
    super(message);
    this.name = 'EngineError';
    this.statusCode = statusCode;
    this.isQuota = isQuota;
  }
}

async function withHardTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function discoverAvailableModelsForKey(keyIdx: number, apiKey: string): Promise<string[]> {
  const cached = discoveredModelsCache.get(keyIdx);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.models;
  }

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const allNames = (data.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((name) => {
        if (!name || !name.startsWith('gemini-')) return false;
        // Skip banned legacy 1.5/2.0 models and non-text media/embedding models
        if (/^gemini-(1\.|2\.0|pro$|embedding)|image|tts|audio|live|veo|lyria|robotics/i.test(name)) {
          return false;
        }
        return true;
      });

    // Prefer fast text models first
    const ranked = [
      ...allNames.filter((n) => /flash/i.test(n) && !/thinking|preview-0\d/i.test(n)),
      ...allNames.filter((n) => /flash/i.test(n)),
      ...allNames.filter((n) => !/flash/i.test(n)),
    ];
    const unique = Array.from(new Set(ranked));
    discoveredModelsCache.set(keyIdx, {
      expiresAt: Date.now() + 15 * 60 * 1000,
      models: unique,
    });
    return unique;
  } catch {
    return [];
  }
}

export async function generateContentWithFallback(
  buildParams: (model: string) => Omit<GenerateContentParameters, 'model'>,
  options?: {
    perAttemptTimeoutMs?: number;
    maxTotalMs?: number;
    modelChain?: readonly string[];
  }
): Promise<GenerateContentResponse> {
  const apiKeys = getConfiguredApiKeys();
  if (apiKeys.length === 0) {
    throw new EngineError('Question engine is not configured on the server (GEMINI_API_KEY missing).', 503, false);
  }

  const perAttemptTimeoutMs = Math.max(4000, options?.perAttemptTimeoutMs ?? 30000);
  const maxTotalMs = Math.max(perAttemptTimeoutMs, options?.maxTotalMs ?? 75000);
  const baseModels = options?.modelChain && options.modelChain.length > 0 ? options.modelChain : MODEL_FALLBACK_CHAIN;
  const startedAt = Date.now();
  let lastError: unknown = null;
  let allQuotaExhausted = true;
  let triedAny = false;

  for (let keyIdx = 0; keyIdx < apiKeys.length; keyIdx++) {
    if (Date.now() - startedAt >= maxTotalMs) {
      break;
    }

    const triedOnKey = new Set<string>();
    const candidateModels: string[] = [...baseModels];

    const runSlot = async (model: string): Promise<GenerateContentResponse | null> => {
      if (triedOnKey.has(model)) return null;
      triedOnKey.add(model);

      const elapsed = Date.now() - startedAt;
      if (elapsed >= maxTotalMs) return null;

      const slotKey = `${keyIdx}:${model}`;
      const cooledUntil = slotCooldownUntil.get(slotKey) ?? 0;
      if (cooledUntil > Date.now()) {
        return null;
      }

      const remainingTotal = maxTotalMs - elapsed;
      const effectiveTimeout = Math.max(4000, Math.min(perAttemptTimeoutMs, remainingTotal));

      const ai = new GoogleGenAI({
        apiKey: apiKeys[keyIdx],
        httpOptions: {
          timeout: effectiveTimeout,
          retryOptions: { attempts: 1 },
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      triedAny = true;
      try {
        const params = buildParams(model);
        return await withHardTimeout(
          ai.models.generateContent({
            ...params,
            model,
          }),
          effectiveTimeout + 1500
        );
      } catch (err) {
        lastError = err;
        console.error(`[EngineSlot ${slotKey}] failed:`, getErrorRawMessage(err).slice(0, 450));
        if (isQuotaExceededError(err)) {
          const delaySec = parseRetryDelaySeconds(getErrorRawMessage(err));
          const cooldownMs = delaySec && delaySec <= 90 ? Math.max(15000, delaySec * 1000) : 15 * 60 * 1000;
          slotCooldownUntil.set(slotKey, Date.now() + cooldownMs);
          return null;
        }
        allQuotaExhausted = false;
        if (isModelNotFoundError(err)) {
          // Cache missing/unavailable model ID for 30 mins so future calls skip it in 0ms
          slotCooldownUntil.set(slotKey, Date.now() + 30 * 60 * 1000);
        } else if (isAuthKeyError(err)) {
          slotCooldownUntil.set(slotKey, Date.now() + 10 * 60 * 1000);
        }
        return null;
      }
    };

    for (const model of candidateModels) {
      const result = await runSlot(model);
      if (result) return result;
      if (lastError && isAuthKeyError(lastError)) break;
    }

    // If static chain didn't succeed and key isn't invalid, dynamically discover live generateContent models
    if ((!lastError || !isAuthKeyError(lastError)) && Date.now() - startedAt < maxTotalMs) {
      const discovered = await discoverAvailableModelsForKey(keyIdx, apiKeys[keyIdx]);
      for (const model of discovered.slice(0, 3)) {
        const result = await runSlot(model);
        if (result) return result;
      }
    }
  }

  if (!triedAny) {
    throw new EngineError(
      'Daily Free Tier generation limit reached on all configured server slots. Please try again later, enable billing on your server key, or use Manual JSON Import.',
      429,
      true
    );
  }

  const isQuota = allQuotaExhausted || isQuotaExceededError(lastError);
  throw new EngineError(sanitizeEngineError(lastError), isQuota ? 429 : 502, isQuota);
}

export async function diagnoseQuestionEngine(): Promise<{
  ok: boolean;
  keyCount: number;
  latencyMs: number;
  message: string;
  discoveredModels: string[];
}> {
  const keys = getConfiguredApiKeys();
  if (keys.length === 0) {
    return {
      ok: false,
      keyCount: 0,
      latencyMs: 0,
      message: 'GEMINI_API_KEY is not set in server environment variables.',
      discoveredModels: [],
    };
  }

  const startedAt = Date.now();
  const discovered = await discoverAvailableModelsForKey(0, keys[0]);
  try {
    const response = await generateContentWithFallback(
      () => ({
        contents: 'Reply strictly with the word OK.',
      }),
      {
        perAttemptTimeoutMs: 12000,
        maxTotalMs: 25000,
      }
    );
    return {
      ok: Boolean((response.text ?? '').trim()),
      keyCount: keys.length,
      latencyMs: Date.now() - startedAt,
      message: 'Question engine is online and responding cleanly.',
      discoveredModels: discovered.slice(0, 8),
    };
  } catch (err) {
    return {
      ok: false,
      keyCount: keys.length,
      latencyMs: Date.now() - startedAt,
      message: sanitizeEngineError(err),
      discoveredModels: discovered.slice(0, 8),
    };
  }
}
