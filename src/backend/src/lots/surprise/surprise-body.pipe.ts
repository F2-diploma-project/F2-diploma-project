import { Injectable, PipeTransform } from '@nestjs/common';
import { createValidationPipe } from '../../common/validation';
import { CreateLotRequest, UpdateLotRequest } from '../lots.dto';
import { CreateSurpriseRequest, SURPRISE_UPDATE_FIELDS, UpdateSurpriseRequest } from './surprise.dto';

export type CreateBody = { kind: 'lot'; body: CreateLotRequest } | { kind: 'surprise'; body: CreateSurpriseRequest };
export type UpdateBody = { kind: 'lot'; body: UpdateLotRequest } | { kind: 'surprise'; body: UpdateSurpriseRequest };

const validation = createValidationPipe();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Picks the DTO for `POST /v1/venue/lots` by `is_surprise` and validates with the same rules and error shape as the
 * global pipe (the parameter is typed as a plain object, so the global pipe leaves it alone). A plain lot keeps its
 * DTO unchanged; `is_surprise: false` is accepted and dropped.
 */
@Injectable()
export class CreateLotBodyPipe implements PipeTransform<unknown, Promise<CreateBody>> {
  async transform(value: unknown): Promise<CreateBody> {
    if (isRecord(value) && value.is_surprise === true) {
      const body = (await validation.transform(value, { type: 'body', metatype: CreateSurpriseRequest })) as CreateSurpriseRequest;
      return { kind: 'surprise', body };
    }
    const plain = isRecord(value) && value.is_surprise === false ? withoutSurpriseFlag(value) : value;
    const body = (await validation.transform(plain, { type: 'body', metatype: CreateLotRequest })) as CreateLotRequest;
    return { kind: 'lot', body };
  }
}

function withoutSurpriseFlag(value: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...value };
  delete copy.is_surprise;
  return copy;
}

/**
 * `PATCH /v1/venue/lots/{id}`: a body with a surprise-only field is validated as `UpdateSurpriseRequest`, any other as
 * the unchanged `UpdateLotRequest`. Neither DTO knows `is_surprise` or `is_bundle`, so the type of a lot cannot change.
 */
@Injectable()
export class UpdateLotBodyPipe implements PipeTransform<unknown, Promise<UpdateBody>> {
  async transform(value: unknown): Promise<UpdateBody> {
    if (isRecord(value) && SURPRISE_UPDATE_FIELDS.some((field) => field in value)) {
      const body = (await validation.transform(value, { type: 'body', metatype: UpdateSurpriseRequest })) as UpdateSurpriseRequest;
      return { kind: 'surprise', body };
    }
    const body = (await validation.transform(value, { type: 'body', metatype: UpdateLotRequest })) as UpdateLotRequest;
    return { kind: 'lot', body };
  }
}
