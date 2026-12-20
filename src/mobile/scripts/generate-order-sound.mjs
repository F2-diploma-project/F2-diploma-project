// Генерує короткий сигнал «нове замовлення» (assets/sounds/new-order.wav): два м'які тони з плавним згасанням.
// Без сторонніх бібліотек і чужих записів — жодних питань із ліцензією. Запуск: node scripts/generate-order-sound.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 22050;
const NOTES = [
  { freq: 880, start: 0, length: 0.16 },
  { freq: 1318.5, start: 0.12, length: 0.28 },
];
const total = Math.ceil(RATE * 0.42);
const samples = new Float64Array(total);
for (const { freq, start, length } of NOTES) {
  const from = Math.floor(start * RATE);
  const count = Math.floor(length * RATE);
  for (let i = 0; i < count && from + i < total; i++) {
    const t = i / RATE;
    const attack = Math.min(1, t / 0.01);
    const decay = Math.exp((-5 * t) / length);
    samples[from + i] += 0.35 * attack * decay * Math.sin(2 * Math.PI * freq * t);
  }
}

const data = Buffer.alloc(total * 2);
samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + data.length, 4);
header.write('WAVE', 8);
header.write('fmt ', 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(1, 22); // моно
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(data.length, 40);

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sounds', 'new-order.wav');
writeFileSync(out, Buffer.concat([header, data]));
console.log(`${out}: ${(total / RATE).toFixed(2)} с`);
