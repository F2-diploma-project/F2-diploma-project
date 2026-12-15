import { GoogleGenAI } from '@google/genai';
import { FakeVisionAdapter } from './fake-vision.adapter';
import { GeminiVisionAdapter, GEMINI_TIMEOUT_MS } from './gemini-vision.adapter';
import type { VisionPort } from './vision.port';

export interface VisionFactoryConfig {
  VISION_PROVIDER: 'fake' | 'gemini';
  GEMINI_API_KEY: string | undefined;
}

/**
 * Gemini is used only when VISION_PROVIDER=gemini AND a key is set (NFR-FREE-5).
 * Without a key the Worker refuses to start; there is no silent fallback to the fake provider.
 */
export function createVisionPort(config: VisionFactoryConfig): VisionPort {
  if (config.VISION_PROVIDER !== 'gemini') return new FakeVisionAdapter([]);
  if (!config.GEMINI_API_KEY) {
    throw new Error('VISION_PROVIDER=gemini requires GEMINI_API_KEY');
  }
  const client = new GoogleGenAI({
    apiKey: config.GEMINI_API_KEY,
    // attempts: 1 turns the SDK's built-in retries off; retries belong to BullMQ.
    httpOptions: { timeout: GEMINI_TIMEOUT_MS, retryOptions: { attempts: 1 } },
  });
  return new GeminiVisionAdapter(client);
}
