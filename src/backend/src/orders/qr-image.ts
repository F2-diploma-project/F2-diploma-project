import { toBuffer } from 'qrcode';

/** Error correction M (15 %) keeps a 43-character token at a small, phone-friendly version. */
const QR_OPTIONS = { type: 'png', errorCorrectionLevel: 'M', margin: 4, scale: 8 } as const;

/** PNG of a QR code with `text`, in base64 (contract `OrderQr.qr_image`). */
export async function renderQrPng(text: string): Promise<string> {
  const png = await toBuffer(text, QR_OPTIONS);
  return png.toString('base64');
}
