import { GoogleGenAI, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';

const MODEL_FALLBACK_CHAIN = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

// Cooldown map: `${keyIdx}:${model}` -> timestamp until which that slot is skipped
const slotCooldownUntil = new Map<string, number>();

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
    return 'Question engine is not configured on the server.';
  }

  if (isQuotaExceededError(err)) {
    const delaySec = parseRetryDelaySeconds(raw);
    const waitNote = delaySec ? ` (next reset in ~${formatDurationHuman(delaySec)})` : '';
    return `Daily Free Tier generation limit reached${waitNote}. Tip: Use 15-25 MCQs per test, enable billing on your server key, or publish immediately via Manual JSON Import.`;
  }

  if (/PERMISSION_DENIED|API_KEY_INVALID|API key not valid|\b403\b|\b400\b.*API.?key/i.test(extracted)) {
    return 'Server question-engine key is invalid or restricted. Please verify GEMINI_API_KEY in server environment variables.';
  }

  if (/NOT_FOUND|\b404\b/i.test(extracted)) {
    return 'Question-generation model endpoint was unavailable. Please retry in a moment.';
  }

  if (/503|UNAVAILABLE|overloaded|high demand|try again later/i.test(extracted)) {
    return 'Question engine is temporarily busy due to high server demand. Retrying automatically — or click Generate Now in 30 seconds.';
  }

  if (/timeout|timed out|ETIMEDOUT|ECONNRESET|fetch failed|network|aborted/i.test(extracted)) {
    return 'Question engine connection timed out. Try smaller batches (10-20 MCQs) or retry in a few seconds.';
  }

  if (/JSON|SyntaxError|Unexpected token|Unterminated string/i.test(extracted)) {
    return 'Question engine returned a partial response. Please retry Generate Now (smaller batches enabled automatically).';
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
    return 'Question engine experienced a temporary service error. Please retry Generate Now or use Manual JSON Import.';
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
    throw new EngineError('Question engine is not configured on the server.', 503, false);
  }

  const perAttemptTimeoutMs = Math.max(4000, options?.perAttemptTimeoutMs ?? 30000);
  const maxTotalMs = Math.max(perAttemptTimeoutMs, options?.maxTotalMs ?? 75000);
  const models = options?.modelChain && options.modelChain.length > 0 ? options.modelChain : MODEL_FALLBACK_CHAIN;
  const startedAt = Date.now();
  let lastError: unknown = null;
  let allQuotaExhausted = true;
  let triedAny = false;

  for (let keyIdx = 0; keyIdx < apiKeys.length; keyIdx++) {
    if (Date.now() - startedAt >= maxTotalMs) {
      break;
    }

    for (const model of models) {
      const elapsed = Date.now() - startedAt;
      if (elapsed >= maxTotalMs) {
        break;
      }

      const remainingTotal = maxTotalMs - elapsed;
      const effectiveTimeout = Math.max(4000, Math.min(perAttemptTimeoutMs, remainingTotal));

      const slotKey = `${keyIdx}:${model}`;
      const cooledUntil = slotCooldownUntil.get(slotKey) ?? 0;
      if (cooledUntil > Date.now()) {
        continue;
      }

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
        console.error(`[EngineSlot ${slotKey}] failed:`, getErrorRawMessage(err).slice(0, 400));
        if (isQuotaExceededError(err)) {
          const delaySec = parseRetryDelaySeconds(getErrorRawMessage(err));
          // Cap in-memory cooldown at 15 minutes so key upgrades/resets recover naturally
          const cooldownMs = delaySec && delaySec <= 90 ? Math.max(15000, delaySec * 1000) : 15 * 60 * 1000;
          slotCooldownUntil.set(slotKey, Date.now() + cooldownMs);
          continue;
        }
        allQuotaExhausted = false;
        // On non-quota errors (e.g. 503 overload, 400 config quirk, timeout), try next fallback model/key
        continue;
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
