export interface VisionRecognizeInput {
  image: Buffer;
  mimeType: string;
  menuNames: string[];
  jobId: string;
}

export interface VisionUsage {
  promptTokens: number;
  candidatesTokens: number;
}

export interface VisionRecognizeResult {
  raw: unknown;
  usage?: VisionUsage;
}

export interface VisionPort {
  recognize(input: VisionRecognizeInput): Promise<VisionRecognizeResult>;
}

export const VISION_PORT = Symbol('VISION_PORT');

/** Timeout, network failure, 5xx or a per-minute 429: BullMQ may retry the job. */
export class VisionTransientError extends Error {
  constructor(message = 'Vision provider is temporarily unavailable') {
    super(message);
    this.name = 'VisionTransientError';
  }
}

/** The provider's daily quota is spent (429 with a per-day quota id): retrying today is pointless. */
export class VisionDailyQuotaError extends Error {
  constructor(message = 'Vision provider daily quota is exhausted') {
    super(message);
    this.name = 'VisionDailyQuotaError';
  }
}

/** The provider refused the request (other 4xx): not retryable, reported as VISION_REJECTED. */
export class VisionRejectedError extends Error {
  constructor(message = 'Vision provider rejected the request') {
    super(message);
    this.name = 'VisionRejectedError';
  }
}
