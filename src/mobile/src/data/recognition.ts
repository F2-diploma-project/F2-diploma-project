/** Типи й правила Snap & Sell — відповідають `docs/api/openapi.yaml` (Recognition). */

export type RecognitionJobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'needs_review';
export type RecognitionErrorCode =
  | 'TENANT_MISMATCH'
  | 'IMAGE_MISSING'
  | 'IMAGE_CORRUPT'
  | 'VISION_REJECTED'
  | 'SCHEMA_INVALID'
  | 'EMPTY_RESULT'
  | 'RETRIES_EXHAUSTED'
  | 'DAILY_LIMIT_REACHED';
export type ReviewStatus = 'auto_accepted' | 'pending_review' | 'accepted' | 'rejected';

/** Де на фото вітрини знайдено позицію — частки ширини й висоти фото (0…1), як `PhotoBox` в API. */
export interface PhotoBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecognitionItem {
  id: string;
  position: number;
  name: string;
  quantity: number;
  confidence: number;
  review_status: ReviewStatus;
  lot_id: string | null;
  /** Позиція меню, з якою зіставлено страву; `null` — страви немає в меню. */
  menu_item_id: string | null;
  box?: PhotoBox | null;
}

/** Пропозиція набору (`BundleSuggestion` в API); сам набір створюється через `POST /v1/venue/lots` з `bundle_items`. */
export interface BundleSuggestion {
  name: string;
  items: { name: string; quantity: number }[];
  /** Кількість наборів — мінімум за складовими. */
  quantity: number;
  price_minor: number;
  regular_price_minor: number;
}

export interface RecognitionJob {
  id: string;
  status: RecognitionJobStatus;
  attempts: number;
  error_code: RecognitionErrorCode | null;
  items: RecognitionItem[];
  created_at: string;
  finished_at: string | null;
  bundle_suggestion?: BundleSuggestion | null;
}

export interface PickedImage {
  /** Адреса знімка; число — вбудоване тестове фото (лише режим розробки). */
  uri: string | number;
  mimeType?: string | null;
  fileSize?: number | null;
}

export interface RecognitionService {
  createJob(image: PickedImage): Promise<{ job_id: string }>;
  getJob(jobId: string): Promise<RecognitionJob>;
  review(jobId: string, itemId: string, decision: 'accept' | 'reject', fix?: { name?: string; quantity?: number; base_price_minor?: number }): Promise<RecognitionItem>;
  /** Фото, з якого запущено завдання (для показу на екранах). */
  photoOf(jobId: string): string | number | null;
}

/** Межі з API: JPEG або PNG, не більше 10 485 760 байт. */
/** Поріг упевненості, з якого сервер сам створює чернетку (SRS-FUN-07); нижче — позиція йде в «Перевірте». */
export const AUTO_ACCEPT_CONFIDENCE = 0.7;

/**
 * Чому позицію треба перевірити (рішення Марії 2026-12-29): впевнено впізнана страва поза меню — «Немає в меню» з проханням
 * вказати ціну; невпевнена — «Не впевнені · N %», а якщо її ще й немає в меню — просимо й ціну.
 */
export function reviewReason(item: Pick<RecognitionItem, 'confidence' | 'menu_item_id'>): { icon: 'menu_book' | 'help'; label: string; hint: string } {
  const notInMenu = item.menu_item_id === null;
  if (item.confidence >= AUTO_ACCEPT_CONFIDENCE && notInMenu) return { icon: 'menu_book', label: 'Немає в меню', hint: 'Перевірте назву й вкажіть ціну' };
  const label = `Не впевнені · ${Math.round(item.confidence * 100)} %`;
  return { icon: 'help', label, hint: notInMenu ? 'Перевірте назву, кількість і вкажіть ціну' : 'Перевірте назву й кількість' };
}

export const MAX_IMAGE_BYTES = 10_485_760;
/** Фото лота (і сюрпризу) — та сама межа, що й на сервері (`SURPRISE_PHOTO_MAX_BYTES`). */
export const LOT_PHOTO_MAX_BYTES = 5_242_880;
const ALLOWED = ['image/jpeg', 'image/png'];

export type ImageProblem = 'TYPE' | 'SIZE' | null;

/**
 * Перевірка перед завантаженням: тип за MIME від системи (не за іменем файлу) і розмір.
 * Сервер додатково перевіряє сигнатуру файлу.
 */
export function checkImage(image: PickedImage, maxBytes: number = MAX_IMAGE_BYTES): ImageProblem {
  if (!image.mimeType || !ALLOWED.includes(image.mimeType.toLowerCase())) return 'TYPE';
  if (image.fileSize != null && image.fileSize > maxBytes) return 'SIZE';
  return null;
}

export const IMAGE_PROBLEM_TEXT: Record<Exclude<ImageProblem, null>, string> = {
  TYPE: 'Підходять лише фото JPEG або PNG.',
  SIZE: 'Фото завелике — до 10 МБ. Зробіть знімок камерою застосунку.',
};

/** Чи завдання вже має результат. */
export const isFinished = (s: RecognitionJobStatus) => s === 'completed' || s === 'needs_review' || s === 'failed';

/**
 * Як показати фрагмент фото в квадраті `size`: рамка позиції заповнює квадрат (за коротшою стороною) і стоїть по центру.
 * Повертає розмір і зсув усього фото всередині квадрата. Без розмірів фото — показуємо фото цілком.
 */
export function cropLayout(box: PhotoBox, photoWidth: number, photoHeight: number, size: number) {
  if (!photoWidth || !photoHeight) return { width: size, height: size, left: 0, top: 0 };
  const boxW = box.width * photoWidth;
  const boxH = box.height * photoHeight;
  const scale = size / Math.min(boxW, boxH);
  return {
    width: photoWidth * scale,
    height: photoHeight * scale,
    left: -box.x * photoWidth * scale + (size - boxW * scale) / 2,
    top: -box.y * photoHeight * scale + (size - boxH * scale) / 2,
  };
}
