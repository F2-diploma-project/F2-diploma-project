import { ApiError, ThinkingLevel, Type } from '@google/genai';
import type { GenerateContentParameters, GenerateContentResponse } from '@google/genai';
import {
  VisionDailyQuotaError,
  VisionRejectedError,
  VisionTransientError,
  type VisionPort,
  type VisionRecognizeInput,
  type VisionRecognizeResult,
} from './vision.port';

export const GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_TOKENS = 2048;
const BOX_SCALE = 1000;

/** The slice of the @google/genai client the adapter needs; tests inject a stub. */
export interface GeminiClientLike {
  models: {
    generateContent(
      params: GenerateContentParameters,
    ): Promise<Pick<GenerateContentResponse, 'text' | 'usageMetadata'>>;
  };
}

// No maxItems: Gemini rejects it as "too many states". The 50-item cap is checked by VisionResponseValidator.
const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          quantity: { type: Type.INTEGER },
          confidence: { type: Type.NUMBER },
          box: {
            type: Type.OBJECT,
            nullable: true,
            properties: {
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              width: { type: Type.NUMBER },
              height: { type: Type.NUMBER },
            },
            required: ['x', 'y', 'width', 'height'],
          },
        },
        required: ['name', 'quantity', 'confidence'],
      },
    },
  },
  required: ['items'],
};

function buildPrompt(menuNames: string[]): string {
  return [
    'You see a photo of a food display. Find every distinct dish or product and count how many of each are visible.',
    'Return one entry per product with the total count in quantity; never list identical items as separate entries.',
    'Prefer a name from this menu when the item matches one; otherwise give a short plain name in Ukrainian:',
    ...menuNames.map((name) => `- ${name}`),
    'For each item return name, quantity (integer, at least 1), confidence (0 to 1) and box.',
    `box is the item's bounding rectangle with x, y, width, height on a 0 to ${String(BOX_SCALE)} scale relative to the whole photo (x and y are the top-left corner); use null when you cannot locate it.`,
    'Return JSON only.',
  ].join('\n');
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

function normaliseBox(box: unknown): unknown {
  if (box === null || typeof box !== 'object') return null;
  const { x, y, width, height } = box as Record<string, unknown>;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    ![x, y, width, height].every(Number.isFinite)
  ) {
    return null;
  }
  if (width <= 1 || height <= 1) return null;
  return {
    x: clamp01(x / BOX_SCALE),
    y: clamp01(y / BOX_SCALE),
    width: clamp01(width / BOX_SCALE),
    height: clamp01(height / BOX_SCALE),
  };
}

/**
 * Gemini answers with the schema object `{ items: [...] }`; the validator takes the plain item list.
 * Boxes move from the 0-1000 scale to 0-1, and an absent box becomes null (the schema leaves it optional).
 * Anything else passes through unchanged so the validator reports SCHEMA_INVALID.
 */
function normaliseRaw(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray((parsed as { items?: unknown }).items)) {
    return parsed;
  }
  return (parsed as { items: unknown[] }).items.map((item) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? { ...(item as Record<string, unknown>), box: normaliseBox((item as { box?: unknown }).box ?? null) }
      : item,
  );
}

function isDailyQuota(error: ApiError): boolean {
  try {
    const body = JSON.parse(error.message) as {
      error?: { details?: unknown[] };
    };
    for (const detail of body.error?.details ?? []) {
      const violations = (detail as { violations?: { quotaId?: unknown }[] }).violations ?? [];
      if (violations.some((v) => typeof v.quotaId === 'string' && /perday/i.test(v.quotaId))) return true;
    }
    return false;
  } catch {
    return /perday/i.test(error.message);
  }
}

/** Error messages never include the request, so neither the key nor the photo can leak through them. */
function classify(error: unknown): Error {
  if (
    error instanceof VisionTransientError ||
    error instanceof VisionDailyQuotaError ||
    error instanceof VisionRejectedError
  ) {
    return error;
  }
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return isDailyQuota(error)
        ? new VisionDailyQuotaError()
        : new VisionTransientError('Vision provider rate limit (per minute)');
    }
    if (error.status >= 500 || error.status === 408) {
      return new VisionTransientError(`Vision provider error ${String(error.status)}`);
    }
    return new VisionRejectedError(`Vision provider rejected the request with ${String(error.status)}`);
  }
  return new VisionTransientError('Vision provider is unreachable');
}

export class GeminiVisionAdapter implements VisionPort {
  constructor(private readonly client: GeminiClientLike) {}

  async recognize(input: VisionRecognizeInput): Promise<VisionRecognizeResult> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new VisionTransientError('Vision provider timed out'));
      }, GEMINI_TIMEOUT_MS);
    });

    try {
      const call = this.client.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: input.mimeType,
                  data: input.image.toString('base64'),
                },
              },
              { text: buildPrompt(input.menuNames) },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          temperature: 0,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          abortSignal: controller.signal,
        },
      });
      call.catch(() => undefined); // a late failure after the timeout must not become an unhandled rejection
      const response = await Promise.race([call, timeout]);
      const usage = response.usageMetadata;
      const raw = normaliseRaw(response.text);
      return usage
        ? {
            raw,
            usage: {
              promptTokens: usage.promptTokenCount ?? 0,
              candidatesTokens: usage.candidatesTokenCount ?? 0,
            },
          }
        : { raw };
    } catch (error) {
      throw classify(error);
    } finally {
      clearTimeout(timer);
    }
  }
}
