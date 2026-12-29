/** «Знижка до закриття» — `GET/PUT /v1/venue/closing-discount` (`docs/api/openapi.yaml`, PRD 6). Лише адміністратор. */
import { PricingError } from './pricing';

/** Крок розкладу: місцевий час закладу «ГГ:ХХ» і знижка від ціни меню, %. */
export interface ClosingStep {
  starts_at: string;
  percent: number;
}

export interface ClosingDiscount {
  enabled: boolean;
  steps: ClosingStep[];
}

/** Помилки — ті самі коди, що й у «Цінах лотів» (`PricingError`: VALIDATION, FORBIDDEN, NETWORK). */
export interface ClosingDiscountService {
  get(): Promise<ClosingDiscount>;
  save(value: ClosingDiscount): Promise<ClosingDiscount>;
}

export const CLOSING_STEPS_MAX = 3;
export const CLOSING_PERCENT_MIN = 10;
export const CLOSING_PERCENT_MAX = 70;

/** Тексти помилок під полями (погоджено Марією 2026-12-28). */
export const CLOSING_ERRORS = {
  time: 'Вкажіть час у форматі 20:00.',
  duplicate: 'Цей час уже є.',
  range: `Від ${CLOSING_PERCENT_MIN} до ${CLOSING_PERCENT_MAX} %.`,
  order: 'Пізніший крок має бути з більшою знижкою.',
} as const;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export interface StepErrors {
  starts_at: string | null;
  percent: string | null;
}

/** Перевірка кроків, як на сервері: текст помилки для кожного поля кожного кроку. */
export function validateSteps(steps: readonly ClosingStep[]): StepErrors[] {
  const errors: StepErrors[] = steps.map((step, i) => ({
    starts_at: !TIME.test(step.starts_at) ? CLOSING_ERRORS.time : steps.slice(0, i).some((s) => s.starts_at === step.starts_at) ? CLOSING_ERRORS.duplicate : null,
    percent: Number.isInteger(step.percent) && step.percent >= CLOSING_PERCENT_MIN && step.percent <= CLOSING_PERCENT_MAX ? null : CLOSING_ERRORS.range,
  }));
  if (errors.some((e) => e.starts_at || e.percent)) return errors;
  steps.forEach((step, i) => {
    const earlierBigger = steps.some((other) => minutes(other.starts_at) < minutes(step.starts_at) && other.percent >= step.percent);
    if (earlierBigger) errors[i] = { ...errors[i], percent: CLOSING_ERRORS.order };
  });
  return errors;
}

export const hasStepErrors = (errors: readonly StepErrors[]) => errors.some((e) => e.starts_at !== null || e.percent !== null);

/** «20:00» з поля: прибирає пробіли, «2000» → «20:00», «9:30» → «09:30». */
export function normalizeTime(v: string): string {
  const s = v.trim();
  const digits = /^(\d{1,2}):?(\d{2})$/.exec(s);
  return digits ? `${digits[1].padStart(2, '0')}:${digits[2]}` : s;
}

/** Заглушка: вимкнено, кроків немає; ті самі правила, що на сервері. */
export function createMockClosingDiscountService({ delayMs = 300, fail = false }: { delayMs?: number; fail?: boolean } = {}): ClosingDiscountService {
  let value: ClosingDiscount = { enabled: false, steps: [] };
  const wait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new PricingError('NETWORK')) : resolve()), delayMs));
  const copy = (v: ClosingDiscount): ClosingDiscount => ({ enabled: v.enabled, steps: v.steps.map((s) => ({ ...s })) });
  return {
    async get() {
      await wait();
      return copy(value);
    },
    async save(next) {
      await wait();
      if (next.steps.length > CLOSING_STEPS_MAX || hasStepErrors(validateSteps(next.steps))) throw new PricingError('VALIDATION');
      value = copy({ ...next, steps: [...next.steps].sort((a, b) => minutes(a.starts_at) - minutes(b.starts_at)) });
      return copy(value);
    },
  };
}
