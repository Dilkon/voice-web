// Иконки PWA без зависимостей: тёмный фон, жёлтая рамка зоны субтитров и «строки текста».
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size) {
  const px = (x, y) => {
    const u = x / size, v = y / size;
    const inZone = u > 0.12 && u < 0.88 && v > 0.56 && v < 0.82;
    const border = inZone && (u < 0.15 || u > 0.85 || v < 0.59 || v > 0.79);
    if (border) return [255, 235, 59];
    const line1 = v > 0.635 && v < 0.675 && u > 0.22 && u < 0.78;
    const line2 = v > 0.715 && v < 0.745 && u > 0.30 && u < 0.70;
    if (line1 || line2) return [224, 224, 224];
    // «звуковые волны» над рамкой
    const dx = u - 0.5, dy = v - 0.47;
    const r = Math.sqrt(dx * dx + dy * dy);
    if (dy < -0.02 && Math.abs(dx) < -dy * 1.2 && [0.12, 0.2, 0.28].some(R => Math.abs(r - R) < 0.018)) return [67, 160, 71];
    return [10, 10, 10];
  };
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) raw.set(px(x, y), y * (size * 3 + 1) + 1 + x * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const s of [180, 192, 512]) writeFileSync(`public/icons/icon-${s}.png`, png(s));
console.log('icons ok');
