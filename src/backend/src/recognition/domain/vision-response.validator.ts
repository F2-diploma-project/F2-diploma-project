export const MAX_VISION_ITEMS = 50;

export interface PhotoBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisionItem {
  name: string;
  quantity: number;
  confidence: number;
  box: PhotoBox | null;
}

export type VisionValidation =
  | { ok: true; items: VisionItem[] }
  | { ok: false; code: 'SCHEMA_INVALID' | 'EMPTY_RESULT' };

const INVALID: VisionValidation = { ok: false, code: 'SCHEMA_INVALID' };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const inRange = (v: unknown, min: number, max: number, minExclusive = false): v is number =>
  typeof v === 'number' && Number.isFinite(v) && (minExclusive ? v > min : v >= min) && v <= max;

function isBox(v: unknown): v is PhotoBox {
  if (!isRecord(v)) return false;
  const keys = Object.keys(v);
  return (
    keys.length === 4 &&
    inRange(v.x, 0, 1) &&
    inRange(v.y, 0, 1) &&
    inRange(v.width, 0, 1, true) &&
    inRange(v.height, 0, 1, true)
  );
}

function isItem(v: unknown): v is VisionItem {
  if (!isRecord(v)) return false;
  return (
    typeof v.name === 'string' &&
    v.name.length >= 1 &&
    v.name.length <= 200 &&
    typeof v.quantity === 'number' &&
    Number.isInteger(v.quantity) &&
    v.quantity >= 1 &&
    inRange(v.confidence, 0, 1) &&
    'box' in v &&
    (v.box === null || isBox(v.box))
  );
}

export class VisionResponseValidator {
  validate(raw: unknown): VisionValidation {
    let data = raw;
    if (typeof raw === 'string') {
      try {
        data = JSON.parse(raw);
      } catch {
        return INVALID;
      }
    }
    if (!Array.isArray(data) || data.length > MAX_VISION_ITEMS) return INVALID;
    if (data.length === 0) return { ok: false, code: 'EMPTY_RESULT' };
    if (!data.every(isItem)) return INVALID;
    return { ok: true, items: data };
  }
}
