import { randomUUID } from 'node:crypto';
import { HttpRequest, HttpResponse, NextFunction } from './http-types';

export const CORRELATION_ID_HEADER = 'X-Correlation-Id';
const CORRELATION_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/** Keeps a well-formed client correlation id, otherwise generates one, and returns it on every response. */
export function correlationId(request: HttpRequest, response: HttpResponse, next: NextFunction): void {
  const incoming = request.header(CORRELATION_ID_HEADER);
  const id = incoming !== undefined && CORRELATION_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  response.setHeader(CORRELATION_ID_HEADER, id);
  next();
}
