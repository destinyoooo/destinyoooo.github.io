export const width = 640;
export const height = 384;
export const block = 16;
export const columns = width / block;
export const blocks = columns * (height / block);
export const messageSize = 32;
export const copies = blocks / messageSize;
export const threshold = 20;
export type Method = 'contrast' | 'lsb';

export const visitors = [
  { name: '访客 A', id: 'A7K9' },
  { name: '访客 B', id: 'B3M2' },
];

export function toBits(text: string) {
  return Array.from(text, c => c.charCodeAt(0).toString(2).padStart(8, '0')).join('');
}

function offset(index: number, x: number, y: number) {
  const left = index % columns * block;
  const top = Math.floor(index / columns) * block;
  return ((top + y) * width + left + x) * 4;
}

function diagonal(x: number, y: number) {
  return (x < block / 2) === (y < block / 2) ? 1 : -1;
}

export function embed(original: Uint8ClampedArray, bits: string, method: Method, strength: number) {
  const data = original.slice();
  for (let i = 0; i < blocks; i++) {
    const bit = Number(bits[i % messageSize]);
    if (method === 'lsb') {
      const center = offset(i, 8, 8);
      data[center] = (data[center] & 254) | bit;
      continue;
    }
    const delta = bit ? strength : -strength;
    for (let y = 0; y < block; y++) {
      for (let x = 0; x < block; x++) {
        const p = offset(i, x, y);
        const change = diagonal(x, y) * delta;
        for (let c = 0; c < 3; c++) data[p + c] += change;
      }
    }
  }
  return data;
}

// 两组各有 128 个像素。以 RGB 三通道的简单平均值近似亮度。
export function sample(data: Uint8ClampedArray, i: number, method: Method) {
  if (method === 'lsb') return data[offset(i, 8, 8)];
  let sum = 0;
  for (let y = 0; y < block; y++) {
    for (let x = 0; x < block; x++) {
      const p = offset(i, x, y);
      sum += diagonal(x, y) * (data[p] + data[p + 1] + data[p + 2]);
    }
  }
  return sum / (block * block / 2 * 3);
}

// 解码不读取原图、写入编号或访客选择。票数不足时保留未知位。
export function extract(data: Uint8ClampedArray, method: Method) {
  const ones = new Uint8Array(messageSize);
  const zeros = new Uint8Array(messageSize);
  let raw = '';
  for (let i = 0; i < blocks; i++) {
    const value = sample(data, i, method);
    const bit = method === 'lsb' ? value & 1 : value >= 1 ? 1 : value <= -1 ? 0 : null;
    if (bit === 1) ones[i % messageSize]++;
    if (bit === 0) zeros[i % messageSize]++;
    raw += bit ?? '?';
  }

  let bits = '';
  let text = '';
  for (let i = 0; i < messageSize; i++) {
    bits += ones[i] >= threshold ? '1' : zeros[i] >= threshold ? '0' : '?';
    if (bits.length % 8 === 0) {
      const byte = bits.slice(-8);
      const char = String.fromCharCode(parseInt(byte, 2));
      text += !byte.includes('?') && /^[A-Z0-9]$/.test(char) ? char : '?';
    }
  }
  return { raw, bits, text };
}
