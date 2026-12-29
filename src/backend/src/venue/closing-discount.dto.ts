import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsString, ValidateNested } from 'class-validator';
import { CLOSING_STEPS_MAX } from '../lots/domain/closing-discount';
import type { ClosingDiscountSettings } from './closing-discount.repository';

export class ClosingStepInput {
  @IsString()
  starts_at!: string;

  @IsInt()
  percent!: number;
}

/** «Знижка до закриття» (PRD 6): the whole schedule; the times and percents are checked by `stepIssues`. */
export class PutClosingDiscountRequest {
  @IsBoolean()
  enabled!: boolean;

  @IsArray()
  @ArrayMaxSize(CLOSING_STEPS_MAX)
  @ValidateNested({ each: true })
  @Type(() => ClosingStepInput)
  steps!: ClosingStepInput[];
}

/** `ClosingDiscount` schema of docs/api/openapi.yaml. */
export interface ClosingDiscountResponse {
  enabled: boolean;
  steps: { starts_at: string; percent: number }[];
}

export function toClosingDiscountResponse(settings: ClosingDiscountSettings): ClosingDiscountResponse {
  return {
    enabled: settings.enabled,
    steps: settings.steps.map((step) => ({ starts_at: step.startsAt, percent: step.percent })),
  };
}
