/** The small part of the Express request/response API this service uses. */
export interface HttpRequest {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
  header(name: string): string | undefined;
  user?: unknown;
  apiClient?: unknown;
}

export interface HttpResponse {
  status(code: number): HttpResponse;
  json(body: unknown): void;
  setHeader(name: string, value: string | number): void;
}

export type NextFunction = () => void;
