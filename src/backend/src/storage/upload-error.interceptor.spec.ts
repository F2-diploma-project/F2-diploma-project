import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { lastValueFrom, throwError } from 'rxjs';
import { ApiError } from '../common/api-error';
import { MAX_IMAGE_BYTES, UploadErrorInterceptor, uploadErrorInterceptor } from './upload-error.interceptor';

async function errorOf(interceptor: UploadErrorInterceptor, error: Error): Promise<unknown> {
  const context = {} as Parameters<UploadErrorInterceptor['intercept']>[0];
  try {
    await lastValueFrom(interceptor.intercept(context, { handle: () => throwError(() => error) }));
  } catch (caught) {
    return caught;
  }
  throw new Error('expected an error');
}

describe('UploadErrorInterceptor', () => {
  it('reports the limit it was given: 10 MB by default, 5 MB for surprise photos (TC-4.4)', async () => {
    const byDefault = await errorOf(new UploadErrorInterceptor(), new PayloadTooLargeException());
    expect((byDefault as ApiError).getResponse()).toMatchObject({ code: 'IMAGE_TOO_LARGE', details: { max_bytes: MAX_IMAGE_BYTES } });
    const surprise = await errorOf(uploadErrorInterceptor(5_242_880), new PayloadTooLargeException());
    expect((surprise as ApiError).getResponse()).toMatchObject({ code: 'IMAGE_TOO_LARGE', details: { max_bytes: 5_242_880 } });
  });

  it('turns any other multipart problem into INVALID_IMAGE and passes API errors through', async () => {
    const other = await errorOf(new UploadErrorInterceptor(), new BadRequestException('Unexpected field'));
    expect((other as ApiError).getResponse()).toMatchObject({ code: 'INVALID_IMAGE' });
    const notFound = ApiError.notFound();
    expect(await errorOf(new UploadErrorInterceptor(), notFound)).toBe(notFound);
  });
});
