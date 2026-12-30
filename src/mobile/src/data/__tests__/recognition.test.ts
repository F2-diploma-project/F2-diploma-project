import { createMockBackend } from '../mockStore';
import { checkImage, cropLayout, LOT_PHOTO_MAX_BYTES, MAX_IMAGE_BYTES, reviewReason } from '../recognition';

describe('перевірка фото перед завантаженням', () => {
  it('приймає JPEG і PNG до 10 МБ', () => {
    expect(checkImage({ uri: 'a', mimeType: 'image/jpeg', fileSize: 2_000_000 })).toBeNull();
    expect(checkImage({ uri: 'a', mimeType: 'image/png', fileSize: MAX_IMAGE_BYTES })).toBeNull();
  });
  it('відхиляє інші типи — за MIME, а не за іменем файлу', () => {
    expect(checkImage({ uri: 'photo.jpg', mimeType: 'image/heic', fileSize: 1000 })).toBe('TYPE');
    expect(checkImage({ uri: 'photo.png', mimeType: 'image/gif', fileSize: 1000 })).toBe('TYPE');
    expect(checkImage({ uri: 'photo.jpg', mimeType: null, fileSize: 1000 })).toBe('TYPE');
  });
  it('відхиляє файли понад 10 МБ', () => {
    expect(checkImage({ uri: 'a', mimeType: 'image/jpeg', fileSize: MAX_IMAGE_BYTES + 1 })).toBe('SIZE');
  });
  it('фото лота — та сама межа 5 МБ, що й на сервері', () => {
    expect(LOT_PHOTO_MAX_BYTES).toBe(5_242_880);
    expect(checkImage({ uri: 'a', mimeType: 'image/jpeg', fileSize: LOT_PHOTO_MAX_BYTES }, LOT_PHOTO_MAX_BYTES)).toBeNull();
    expect(checkImage({ uri: 'a', mimeType: 'image/jpeg', fileSize: LOT_PHOTO_MAX_BYTES + 1 }, LOT_PHOTO_MAX_BYTES)).toBe('SIZE');
  });
});

describe('фрагмент фото позиції', () => {
  it('рамка заповнює квадрат: масштаб за коротшою стороною рамки, по центру', () => {
    // Фото 1000×800, рамка 200×100 px починається з (100, 400) → квадрат 56: масштаб 56/100.
    const l = cropLayout({ x: 0.1, y: 0.5, width: 0.2, height: 0.125 }, 1000, 800, 56);
    expect(l.width).toBeCloseTo(560);
    expect(l.height).toBeCloseTo(448);
    expect(l.left).toBeCloseTo(-56 - (112 - 56) / 2);
    expect(l.top).toBeCloseTo(-224);
  });

  it('без розмірів фото — все фото, без зсуву', () => {
    expect(cropLayout({ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, 0, 0, 56)).toEqual({ width: 56, height: 56, left: 0, top: 0 });
  });
});


describe('заглушка розпізнавання: меню, набір, ціна у review', () => {
  async function finished() {
    const b = createMockBackend({ delayMs: 0 });
    const { job_id } = await b.recognition.createJob({ uri: 'x', mimeType: 'image/jpeg', fileSize: 1 });
    let job = await b.recognition.getJob(job_id);
    for (let i = 0; i < 5 && job.status !== 'needs_review'; i++) job = await b.recognition.getJob(job_id);
    return { b, job };
  }

  it('позиції з меню мають menu_item_id, одна очікує рішення без меню; набір має quantity', async () => {
    const { job } = await finished();
    const pending = job.items.filter((i) => i.review_status === 'pending_review');
    expect(pending).toHaveLength(1);
    expect(pending[0].menu_item_id).toBeNull();
    expect(job.items.filter((i) => i.menu_item_id !== null)).toHaveLength(3);
    expect(job.bundle_suggestion?.quantity).toBe(3);
  });

  it('review приймає base_price_minor і створює чернетку з цією ціною', async () => {
    const { b, job } = await finished();
    const item = job.items.find((i) => i.review_status === 'pending_review')!;
    const accepted = await b.recognition.review(job.id, item.id, 'accept', { base_price_minor: 2700 });
    const lot = (await b.lots.list('draft')).find((l) => l.id === accepted.lot_id);
    expect(lot?.base_price_minor).toBe(2700);
  });

  it('без base_price_minor ціна лишається як була (3500)', async () => {
    const { b, job } = await finished();
    const item = job.items.find((i) => i.review_status === 'pending_review')!;
    const accepted = await b.recognition.review(job.id, item.id, 'accept');
    const lot = (await b.lots.list('draft')).find((l) => l.id === accepted.lot_id);
    expect(lot?.base_price_minor).toBe(3500);
  });
});

describe('причина перевірки позиції (рішення Марії 2026-12-29)', () => {
  const item = (confidence: number, menu_item_id: string | null) => ({ confidence, menu_item_id });
  it('впевнено, але немає в меню → «Немає в меню», просимо ціну', () => {
    expect(reviewReason(item(0.85, null))).toEqual({ icon: 'menu_book', label: 'Немає в меню', hint: 'Перевірте назву й вкажіть ціну' });
    expect(reviewReason(item(0.7, null)).label).toBe('Немає в меню');
  });
  it('невпевнено, є в меню → «Не впевнені · N %», без ціни', () => {
    expect(reviewReason(item(0.58, 'm1'))).toEqual({ icon: 'help', label: 'Не впевнені · 58 %', hint: 'Перевірте назву й кількість' });
  });
  it('невпевнено й немає в меню → «Не впевнені», просимо й ціну', () => {
    expect(reviewReason(item(0.58, null))).toEqual({ icon: 'help', label: 'Не впевнені · 58 %', hint: 'Перевірте назву, кількість і вкажіть ціну' });
  });
});
