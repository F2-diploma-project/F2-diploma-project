/** Розпізнавання фото вітрини (Snap & Sell) поверх клієнта API — той самий інтерфейс, що й у заглушки. */
import { Image, Platform } from 'react-native';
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

/** Байти фото за адресою (`file://` з камери чи галереї, `http://` вбудованого тестового фото). */
export type ReadFile = (uri: string) => Promise<Uint8Array>;

const readWithFetch: ReadFile = async (uri) => new Uint8Array(await (await fetch(uri)).arrayBuffer());

/** `web` — браузер (`expo start --web`): там `FormData` приймає лише справжній `Blob`, а не частину з `bytes()`. */
export function createApiRecognitionService(
  client: ApiClient,
  { readFile = readWithFetch, web = Platform.OS === 'web' }: { readFile?: ReadFile; web?: boolean } = {},
): RecognitionService {
  /** Фото, з якого запущено завдання, — лише в пам'яті (сервер віддає їх лише для показу на екранах). */
  const photos = new Map<string, string | number>();

  return {
    async createJob(image: PickedImage) {
      // Число — вбудоване тестове фото: його адресу дає сам React Native.
      const uri = typeof image.uri === 'number' ? Image.resolveAssetSource(image.uri)?.uri ?? '' : image.uri;
      const type = image.mimeType ?? 'image/jpeg';
      const form = new FormData();
      // `fetch` з Expo (SDK 58) не приймає частину `{ uri }`: файл — це частина з `name`, `type` і `bytes()`.
      const name = type === 'image/png' ? 'photo.png' : 'photo.jpg';
      try {
        if (web) {
          form.append('image', new Blob([(await readFile(uri)) as BlobPart], { type }), name);
        } else {
          const part = { name, type, bytes: () => readFile(uri) };
          form.append('image', part as unknown as Blob);
        }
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
