import { ApiError, ThinkingLevel } from '@google/genai';
import { GeminiVisionAdapter, type GeminiClientLike } from './gemini-vision.adapter';
import { VisionResponseValidator } from '../../recognition/domain/vision-response.validator';
import { VisionDailyQuotaError, VisionRejectedError, VisionTransientError } from './vision.port';

type GenerateParams = Parameters<GeminiClientLike['models']['generateContent']>[0];

const input = {
  image: Buffer.from([1, 2, 3, 4]),
  mimeType: 'image/jpeg',
  menuNames: ['Круасан', 'Кава латте'],
  jobId: 'job-1',
};

function clientReturning(text: string, usage?: { promptTokenCount?: number; candidatesTokenCount?: number }) {
  const generateContent = jest.fn().mockResolvedValue({ text, usageMetadata: usage });
  const client: GeminiClientLike = { models: { generateContent } };
  return { client, generateContent };
}

function clientFailing(error: unknown) {
  const generateContent = jest.fn().mockRejectedValue(error);
  const client: GeminiClientLike = { models: { generateContent } };
  return { client, generateContent };
}

const apiError = (status: number, body: unknown) => new ApiError({ message: JSON.stringify(body), status });

const quotaBody = (quotaId: string) => ({
  error: {
    code: 429,
    status: 'RESOURCE_EXHAUSTED',
    message: 'quota',
    details: [
      {
        '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
        violations: [{ quotaId }],
      },
    ],
  },
});

describe('GeminiVisionAdapter request', () => {
  it('sends one photo, a schema without maxItems, minimal thinking, token cap, menu names and no tools', async () => {
    const { client, generateContent } = clientReturning('{"items":[]}');
    await new GeminiVisionAdapter(client).recognize(input);

    const params = (generateContent.mock.calls[0] as [GenerateParams])[0];
    expect(params.model).toBe('gemini-3.5-flash-lite');
    const parts = (params.contents as { parts: Record<string, unknown>[] }[])[0]?.parts ?? [];
    const images = parts.filter((p) => 'inlineData' in p);
    expect(images).toHaveLength(1);
    expect(images[0]?.inlineData).toEqual({
      mimeType: 'image/jpeg',
      data: input.image.toString('base64'),
    });
    const prompt = parts
      .filter((p) => typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('\n');
    expect(prompt).toContain('Круасан');
    expect(prompt).toContain('Кава латте');
    expect(prompt).toContain('1000');
    // Рішення Марії 2026-12-28: однакові вироби — один рядок із кількістю; назви поза меню — українською.
    expect(prompt).toMatch(/one entry per product with the total count/i);
    expect(prompt).toMatch(/in Ukrainian/i);

    const config = (params.config ?? {}) as Record<string, unknown>;
    expect(config.responseMimeType).toBe('application/json');
    expect(config.temperature).toBe(0);
    expect(config.maxOutputTokens).toBe(2048);
    expect(config.thinkingConfig).toEqual({
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
    expect(config).not.toHaveProperty('tools');
    expect(config).not.toHaveProperty('toolConfig');
    expect(JSON.stringify(config.responseSchema)).not.toContain('maxItems');
    expect(config.responseSchema).toBeDefined();
  });

  it('returns usage from the response metadata', async () => {
    const { client } = clientReturning('{"items":[]}', {
      promptTokenCount: 120,
      candidatesTokenCount: 30,
    });
    const result = await new GeminiVisionAdapter(client).recognize(input);
    expect(result.usage).toEqual({ promptTokens: 120, candidatesTokens: 30 });
  });

  it('does not log the key or the photo bytes', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      jest.spyOn(console, m).mockImplementation(),
    );
    const { client } = clientReturning('{"items":[]}');
    await new GeminiVisionAdapter(client).recognize(input);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    spies.forEach((s) => {
      s.mockRestore();
    });
  });
});

describe('GeminiVisionAdapter box normalisation', () => {
  const run = async (box: unknown) => {
    const { client } = clientReturning(
      JSON.stringify({
        items: [{ name: 'Круасан', quantity: 1, confidence: 0.9, box }],
      }),
    );
    const result = await new GeminiVisionAdapter(client).recognize(input);
    return (result.raw as { box: unknown }[])[0]?.box;
  };

  it('converts the 0-1000 scale to 0-1', async () => {
    const box = (await run({
      x: 643,
      y: 18,
      width: 302,
      height: 222,
    })) as Record<string, number>;
    expect(box.x).toBeCloseTo(0.643);
    expect(box.y).toBeCloseTo(0.018);
    expect(box.width).toBeCloseTo(0.302);
    expect(box.height).toBeCloseTo(0.222);
  });

  it('clamps values to [0, 1]', async () => {
    const box = (await run({
      x: -5,
      y: 10,
      width: 1200,
      height: 500,
    })) as Record<string, number>;
    expect(box).toEqual({ x: 0, y: 0.01, width: 1, height: 0.5 });
  });

  it('turns a degenerate box into null', async () => {
    expect(await run({ x: 0, y: 0, width: 1, height: 1 })).toBeNull();
    expect(await run({ x: 10, y: 10, width: 1, height: 300 })).toBeNull();
  });

  it('keeps a null box null', async () => {
    expect(await run(null)).toBeNull();
  });

  it('turns a missing box into null', async () => {
    const { client } = clientReturning(JSON.stringify({ items: [{ name: 'Круасан', quantity: 1, confidence: 0.9 }] }));
    const result = await new GeminiVisionAdapter(client).recognize(input);
    expect(result.raw).toEqual([{ name: 'Круасан', quantity: 1, confidence: 0.9, box: null }]);
  });

  it('hands the validator a plain item list it accepts (live Gemini shape)', async () => {
    // Shape seen from gemini-3.5-flash-lite on 2026-12-11: an object with items, box on a 0-1000 scale or absent.
    const { client } = clientReturning(
      JSON.stringify({
        items: [
          { name: 'Круасан', quantity: 1, confidence: 0.95, box: { x: 120, y: 300, width: 350, height: 280 } },
          { name: 'Кава', quantity: 1, confidence: 0.9 },
        ],
      }),
    );
    const result = await new GeminiVisionAdapter(client).recognize(input);
    expect(Array.isArray(result.raw)).toBe(true);
    const validation = new VisionResponseValidator().validate(result.raw);
    expect(validation.ok).toBe(true);
  });

  it('passes unparseable output through as raw text for the validator', async () => {
    const { client } = clientReturning('not json');
    const result = await new GeminiVisionAdapter(client).recognize(input);
    expect(result.raw).toBe('not json');
  });
});

describe('GeminiVisionAdapter errors', () => {
  it('maps 500 to a transient error', async () => {
    const { client } = clientFailing(apiError(500, { error: { code: 500, message: 'boom' } }));
    await expect(new GeminiVisionAdapter(client).recognize(input)).rejects.toBeInstanceOf(VisionTransientError);
  });

  it('maps a network failure to a transient error', async () => {
    const { client } = clientFailing(new TypeError('fetch failed'));
    await expect(new GeminiVisionAdapter(client).recognize(input)).rejects.toBeInstanceOf(VisionTransientError);
  });

  it('maps 429 per-minute to a transient error', async () => {
    const { client } = clientFailing(apiError(429, quotaBody('GenerateRequestsPerMinutePerProjectPerModel')));
    await expect(new GeminiVisionAdapter(client).recognize(input)).rejects.toBeInstanceOf(VisionTransientError);
  });

  it('maps 429 per-day to the daily quota error', async () => {
    const { client } = clientFailing(apiError(429, quotaBody('GenerateRequestsPerDayPerProjectPerModel')));
    await expect(new GeminiVisionAdapter(client).recognize(input)).rejects.toBeInstanceOf(VisionDailyQuotaError);
  });

  it('maps 400 to a rejected error', async () => {
    const { client } = clientFailing(apiError(400, { error: { code: 400, message: 'bad' } }));
    await expect(new GeminiVisionAdapter(client).recognize(input)).rejects.toBeInstanceOf(VisionRejectedError);
  });

  it('maps a wrong API key (400 INVALID_ARGUMENT) to a rejected error, so it is not retried', async () => {
    const body = { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } };
    const { client } = clientFailing(apiError(400, body));
    await expect(new GeminiVisionAdapter(client).recognize(input)).rejects.toBeInstanceOf(VisionRejectedError);
  });

  it('maps a revoked key or a disabled API (403 PERMISSION_DENIED) to a rejected error', async () => {
    const { client } = clientFailing(apiError(403, { error: { code: 403, message: 'Permission denied', status: 'PERMISSION_DENIED' } }));
    await expect(new GeminiVisionAdapter(client).recognize(input)).rejects.toBeInstanceOf(VisionRejectedError);
  });

  it('maps a call longer than 10 s to a transient error', async () => {
    jest.useFakeTimers();
    try {
      const generateContent = jest.fn().mockReturnValue(new Promise(() => undefined));
      const adapter = new GeminiVisionAdapter({ models: { generateContent } });
      const outcome = adapter.recognize(input).then(
        () => 'resolved',
        (e: unknown) => e,
      );
      await jest.advanceTimersByTimeAsync(10_001);
      expect(await outcome).toBeInstanceOf(VisionTransientError);
    } finally {
      jest.useRealTimers();
    }
  });

  it('never puts the photo into an error message', async () => {
    const { client } = clientFailing(apiError(500, { error: { message: 'x' } }));
    const error = (await new GeminiVisionAdapter(client).recognize(input).catch((e: unknown) => e)) as Error;
    expect(error.message).not.toContain(input.image.toString('base64'));
  });
});
