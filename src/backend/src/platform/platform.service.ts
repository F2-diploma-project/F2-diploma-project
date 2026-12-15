import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { PlatformVenueRecord, platformVenuesRepository } from './venues.repository';

/** What the platform operator does across venues. Every action that changes data goes to the security log. */
@Injectable()
export class PlatformService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  listVenues(): Promise<PlatformVenueRecord[]> {
    return platformVenuesRepository.list(this.pool);
  }
}
