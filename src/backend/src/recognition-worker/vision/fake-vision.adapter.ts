import type {
  VisionPort,
  VisionRecognizeInput,
  VisionRecognizeResult,
  VisionUsage,
} from './vision.port';

export type FakeVisionStep =
  | { raw: unknown; usage?: VisionUsage; delayMs?: number }
  | { error: Error; delayMs?: number };

/** Scriptable Vision stand-in: step N answers call N. Never talks to a real service. */
export class FakeVisionAdapter implements VisionPort {
  readonly calls: VisionRecognizeInput[] = [];

  constructor(private readonly script: FakeVisionStep[]) {}

  async recognize(input: VisionRecognizeInput): Promise<VisionRecognizeResult> {
    const step = this.script[this.calls.length];
    this.calls.push({ ...input, image: Buffer.from(input.image), menuNames: [...input.menuNames] });

    if (!step) {
      throw new Error(`FakeVisionAdapter: no scripted response for call #${String(this.calls.length)}`);
    }
    if (step.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, step.delayMs));
    }
    if ('error' in step) {
      throw step.error;
    }
    return step.usage ? { raw: step.raw, usage: step.usage } : { raw: step.raw };
  }
}
