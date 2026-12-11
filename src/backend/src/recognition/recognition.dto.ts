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
}

function toItemResponse(item: RecognitionItemRecord): RecognitionItemResponse {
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

export function toJobResponse(job: RecognitionJobRecord): RecognitionJobResponse {
  return {
    id: job.id,
    status: job.status,
    attempts: job.attempts,
    error_code: job.errorCode,
    items: job.items.map(toItemResponse),
    created_at: job.createdAt.toISOString(),
    finished_at: job.finishedAt?.toISOString() ?? null,
  };
}
