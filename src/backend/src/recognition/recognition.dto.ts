import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import type { BundleSuggestion } from './domain/bundle-suggester';
import type { ItemBox, RecognitionItemRecord, RecognitionJobRecord } from './recognition.repository';

export interface RecognitionJobAcceptedResponse {
  job_id: string;
  status: 'queued';
}

export interface RecognitionItemResponse {
  id: string;
  position: number;
  name: string;
  quantity: number;
  confidence: number;
  review_status: string;
  lot_id: string | null;
  menu_item_id: string | null;
  box: ItemBox | null;
}

export interface RecognitionJobResponse {
  id: string;
  status: string;
  attempts: number;
  error_code: string | null;
  items: RecognitionItemResponse[];
  created_at: string;
  finished_at: string | null;
  bundle_suggestion: BundleSuggestion | null;
}

export function toItemResponse(item: RecognitionItemRecord): RecognitionItemResponse {
  return {
    id: item.id,
    position: item.position,
    name: item.name,
    quantity: item.quantity,
    confidence: item.confidence,
    review_status: item.reviewStatus,
    lot_id: item.lotId,
    menu_item_id: item.menuItemId,
    box: item.box,
  };
}

export function toJobResponse(job: RecognitionJobRecord & { bundleSuggestion?: BundleSuggestion | null }): RecognitionJobResponse {
  return {
    id: job.id,
    status: job.status,
    attempts: job.attempts,
    error_code: job.errorCode,
    items: job.items.map(toItemResponse),
    created_at: job.createdAt.toISOString(),
    finished_at: job.finishedAt?.toISOString() ?? null,
    bundle_suggestion: job.bundleSuggestion ?? null,
  };
}

export const REVIEW_DECISIONS = ['accept', 'reject'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/** Body of `POST .../items/{itemId}/review`; the corrections are for `accept` only (checked in the service). */
export class ReviewRequest {
  @IsIn(REVIEW_DECISIONS)
  decision!: ReviewDecision;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  @Matches(/\S/, { message: 'name must not be blank' })
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  quantity?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  base_price_minor?: number;
}
