import { INestApplication } from '@nestjs/common';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { correlationId } from './common/correlation-id';
import { createValidationPipe } from './common/validation';

/** Cross-cutting HTTP setup shared by main.ts and the e2e tests. */
export function configureApp(app: INestApplication): void {
  // Only the Nginx reverse proxy in front of the API is trusted for X-Forwarded-For.
  (app.getHttpAdapter().getInstance() as { set: (name: string, value: unknown) => void }).set('trust proxy', 1);
  app.use(correlationId);
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
}
