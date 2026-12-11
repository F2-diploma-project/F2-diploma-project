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
