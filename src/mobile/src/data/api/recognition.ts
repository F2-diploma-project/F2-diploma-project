/** Розпізнавання фото вітрини (Snap & Sell) поверх клієнта API — той самий інтерфейс, що й у заглушки. */
import { Image } from 'react-native';
import type { PickedImage, RecognitionItem, RecognitionJob, RecognitionService } from '../recognition';
import { ApiRequestError, type ApiClient } from './client';

const jobPath = (id: string) => `/v1/venue/recognition-jobs/${encodeURIComponent(id)}`;

/** Код помилки для екрана: 400 і 413 — із фото щось не так, 429 — забагато спроб, решта (503, немає зв'язку) — `NETWORK`. */
function toUploadError(e: unknown): ApiRequestError {
  if (e instanceof ApiRequestError) {
    if (e.status === 400) return new ApiRequestError('INVALID_IMAGE', 400);
    if (e.status === 413) return new ApiRequestError('IMAGE_TOO_LARGE', 413);
    if (e.status === 429) return new ApiRequestError('TOO_MANY_REQUESTS', 429);
  }
  return new ApiRequestError('NETWORK', e instanceof ApiRequestError ? e.status : null);
}

export function createApiRecognitionService(client: ApiClient): RecognitionService {
  /** Фото, з якого запущено завдання, — лише в пам'яті (сервер віддає їх лише для показу на екранах). */
  const photos = new Map<string, string | number>();

  return {
    async createJob(image: PickedImage) {
      // Число — вбудоване тестове фото: його адресу дає сам React Native.
      const uri = typeof image.uri === 'number' ? Image.resolveAssetSource(image.uri)?.uri ?? '' : image.uri;
      const type = image.mimeType ?? 'image/jpeg';
      const form = new FormData();
      // У React Native файл у `FormData` — це об'єкт `{ uri, name, type }`.
      form.append('image', { uri, name: type === 'image/png' ? 'photo.png' : 'photo.jpg', type } as unknown as Blob);
      try {
        const { job_id } = await client.request<{ job_id: string }>('POST', '/v1/venue/recognition-jobs', form);
        photos.set(job_id, image.uri);
        return { job_id };
      } catch (e) {
        throw toUploadError(e);
      }
    },

    getJob(jobId) {
      return client.get<RecognitionJob>(jobPath(jobId));
    },

    review(jobId, itemId, decision, fix) {
      return client.request<RecognitionItem>('POST', `${jobPath(jobId)}/items/${encodeURIComponent(itemId)}/review`, { decision, ...fix });
    },

    photoOf(jobId) {
      return photos.get(jobId) ?? null;
    },
  };
}
