import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/access-policy';
import { PosterWebhookService } from './poster-webhook.service';

/** Poster webhook requests a minute per IP address (below the app default of 100). */
export const POSTER_WEBHOOK_LIMIT = 60;

/**
 * Poster webhooks (UC-7): public, authenticated by the signature instead of a JWT. The body is read as `unknown`
 * and checked by hand: Poster's fields are not ours to whitelist, and the signature covers `data` exactly as sent.
 */
@Controller('v1/pos/poster/webhooks')
@Public()
@Throttle({ default: { limit: POSTER_WEBHOOK_LIMIT, ttl: 60_000 } })
export class PosterWebhookController {
  constructor(private readonly webhooks: PosterWebhookService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async receive(@Body() body: unknown): Promise<void> {
    await this.webhooks.receive(body);
  }
}
