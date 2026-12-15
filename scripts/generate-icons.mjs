import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const OUT_DIR = join(process.cwd(), 'public', 'icons');
mkdirSync(OUT_DIR, { recursive: true });

// Master SVG logo for docs & crisp reference
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0ea5e9"/>
      <stop offset="100%" stop-color="#0f766e"/>
    </linearGradient>
    <linearGradient id="wave" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#e0f2fe"/>
      <stop offset="100%" stop-color="#ccfbf1"/>
    </linearGradient>
  </defs>
  <rect x="6" y="6" width="116" height="116" rx="28" fill="url(#bg)"/>
  <path d="M64 24 L98 38 V62 C98 85 83 101 64 108 C45 101 30 85 30 62 V38 Z"
        fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="4" stroke-linejoin="round"/>
  <path d="M32 66 C44 54, 54 54, 64 64 C74 74, 84 74, 96 62"
        fill="none" stroke="url(#wave)" stroke-width="9" stroke-linecap="round"/>
  <path d="M38 82 C48 73, 56 73, 64 81 C72 89, 80 89, 90 79"
        fill="none" stroke="rgba(224,242,254,0.68)" stroke-width="6" stroke-linecap="round"/>
</svg>
`;
writeFileSync(join(OUT_DIR, 'icon.svg'), SVG);

// Pure-Node PNG encoder with 4x supersampling so icons are crisp at 16/32/48/128 without external native deps
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function samplePixel(nx, ny) {
  // Rounded square mask [0.05..0.95], radius 0.22
  const half = 0.45;
  const r = 0.22;
  const dx = Math.max(0, Math.abs(nx - 0.5) - (half - r));
  const dy = Math.max(0, Math.abs(ny - 0.5) - (half - r));
  const dist = Math.hypot(dx, dy) - r;
  if (dist > 0) return [0, 0, 0, 0];

  // Smooth ocean-teal gradient background
  const t = Math.max(0, Math.min(1, (nx + ny) * 0.5));
  let cr = 14 + (15 - 14) * t;
  let cg = 165 + (118 - 165) * t;
  let cb = 233 + (110 - 233) * t;

  // Inner serene shield ring highlight
  const sx = Math.abs(nx - 0.5);
  const shieldDist = Math.abs(
    Math.max(sx / 0.30, (ny - 0.20) / 0.62) - 1,
  );
  if (ny >= 0.22 && ny <= 0.84 && sx <= 0.31 && shieldDist < 0.055) {
    const a = 0.22;
    cr = cr * (1 - a) + 255 * a;
    cg = cg * (1 - a) + 255 * a;
    cb = cb * (1 - a) + 255 * a;
  }

  // Primary calm sine wave
  if (nx >= 0.24 && nx <= 0.76) {
    const phase = ((nx - 0.24) / 0.52) * Math.PI * 2;
    const waveY = 0.49 - Math.sin(phase) * 0.075;
    const d1 = Math.abs(ny - waveY);
    if (d1 < 0.048) {
      return [240, 249, 255, 255];
    }
    // Secondary softer wave below
    const waveY2 = 0.64 - Math.sin(phase) * 0.055;
    const d2 = Math.abs(ny - waveY2);
    if (nx >= 0.28 && nx <= 0.72 && d2 < 0.033) {
      const a = 0.76;
      cr = cr * (1 - a) + 224 * a;
      cg = cg * (1 - a) + 242 * a;
      cb = cb * (1 - a) + 254 * a;
    }
  }

  return [Math.round(cr), Math.round(cg), Math.round(cb), 255];
}

function renderIcon(size) {
  const ss = 4;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const [pr, pg, pb, pa] = samplePixel((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size);
          r += pr * (pa / 255);
          g += pg * (pa / 255);
          b += pb * (pa / 255);
          a += pa;
        }
      }
      const samples = ss * ss;
      const outA = a / samples;
      const idx = (y * size + x) * 4;
      if (outA > 0) {
        const alphaFrac = outA / 255;
        buf[idx] = Math.min(255, Math.round(r / samples / alphaFrac));
        buf[idx + 1] = Math.min(255, Math.round(g / samples / alphaFrac));
        buf[idx + 2] = Math.min(255, Math.round(b / samples / alphaFrac));
        buf[idx + 3] = Math.round(outA);
      }
    }
  }
  return encodePng(size, size, buf);
}

for (const size of [16, 32, 48, 128]) {
  writeFileSync(join(OUT_DIR, `icon-${size}.png`), renderIcon(size));
}

console.log('Generated CalmWeb icons (SVG + 16, 32, 48, 128 PNG)');
