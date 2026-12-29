import { drawLandscape } from './watermark-scene';
import {
  block, blocks, columns, embed, extract, height, messageSize, sample, toBits, visitors, width, type Method,
} from './watermark';

const root = document.querySelector<HTMLElement>('.wm')!;
const canvas = root.querySelector('canvas')!;
const display = canvas.getContext('2d')!;
const buffer = document.createElement('canvas');
buffer.width = width;
buffer.height = height;
const ctx = buffer.getContext('2d', { willReadFrequently: true })!;
drawLandscape(ctx);
const original = ctx.getImageData(0, 0, width, height).data;

const identifier = root.querySelector<HTMLInputElement>('#identifier')!;
const strength = root.querySelector<HTMLInputElement>('#strength')!;
const quality = root.querySelector<HTMLInputElement>('#quality')!;
const mask = root.querySelector<HTMLInputElement>('#mask')!;
const marker = root.querySelector<HTMLElement>('.marker')!;
const decoded = root.querySelector<HTMLElement>('#decoded')!;
const match = root.querySelector<HTMLElement>('#match')!;
const tally = root.querySelector<HTMLElement>('#tally')!;
const raw = root.querySelector<HTMLElement>('#raw')!;
const bars = root.querySelector<HTMLElement>('.bits')!;
const success = root.querySelector<HTMLElement>('#success')!;
const explain = root.querySelector<HTMLElement>('#explain')!;
const contrastHelp = explain.textContent;
const lsbHelp = '每个 16 × 16 像素块取中心像素的红色通道。对照写入前后的二进制数，最后一位就是写入的比特。';

const initialSelection = 6 * columns + 25;
let method: Method = 'contrast';
let format = 'jpeg';
let view = 2;
let selection = initialSelection;
let revision = 0;
let marked = original;
let restored = original;

function press(group: string, value: string) {
  root.querySelectorAll<HTMLButtonElement>('[data-' + group + ']').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset[group] === value));
  });
}

function inspect() {
  const x = selection % columns;
  const y = Math.floor(selection / columns);
  marker.style.left = x * block / width * 100 + '%';
  marker.style.top = y * block / height * 100 + '%';
  root.querySelector('#location')!.textContent = '(' + (x * block + 8) + ', ' + (y * block + 8) + ')';
  root.querySelector('#metric')!.textContent = method === 'lsb' ? 'R 通道' : '对角亮度差';
  const stages = [original, marked, restored];
  root.querySelectorAll('.reading').forEach((el, i) => {
    const value = sample(stages[i], selection, method);
    if (method === 'lsb') {
      const binary = value.toString(2).padStart(8, '0');
      const last = document.createElement('b');
      last.textContent = binary.slice(-1);
      el.replaceChildren(binary.slice(0, -1), last);
    } else {
      el.textContent = (value > 0 ? '+' : '') + value.toFixed(2);
    }
  });
}

function preview() {
  const hint = root.querySelector('#view-hint')!;
  if (view === 3) {
    // 写入差异与压缩噪声分开观察。LSB 只改一个点，用整块显示该点的变化。
    const diff = original.slice();
    const single = method === 'lsb';
    const size = single ? block : 1;
    for (let y = 0; y < height; y += size) {
      for (let x = 0; x < width; x += size) {
        const pos = single ? ((y + 8) * width + x + 8) * 4 : (y * width + x) * 4;
        const delta = marked[pos] - original[pos];
        const d = delta * (single ? 90 : 24);
        for (let r = y; r < y + size; r++) {
          for (let c = x; c < x + size; c++) {
            const p = (r * width + c) * 4;
            diff[p] = 128 - d;
            diff[p + 1] = 128 + d;
            diff[p + 2] = 128;
          }
        }
      }
    }
    display.putImageData(new ImageData(diff, width, height), 0, 0);
    hint.textContent = single ? '中心 R 值变化铺满每块，绿增、紫减' : '写入前后 R 值变化，绿增、紫减';
  } else {
    const pixels = [original, marked, restored][view];
    display.putImageData(new ImageData(pixels, width, height), 0, 0);
    hint.textContent = view === 2 && mask.checked && restored !== original
      ? '编码前已遮挡 160 × 96 像素' : '点选图像，查看局部变化';
  }
  inspect();
}

function report(id: string) {
  const result = extract(restored, method);
  const record = visitors.find(visitor => visitor.id === result.text);
  const source = toBits(id);
  const complete = !!id && result.bits === source;
  success.hidden = !complete;
  decoded.textContent = result.text;
  match.textContent = record ? '匹配到' + record.name : result.text.includes('?') ? '无法确认编号' : '无对应记录';
  let correct = 0;
  let unknown = 0;
  bars.hidden = !id;
  bars.querySelectorAll('i').forEach((bar, i) => {
    const bit = result.bits[i];
    const same = bit === source[i];
    if (same) correct++;
    if (bit === '?') unknown++;
    bar.className = bit === '?' ? '' : same ? 'correct' : 'wrong';
  });
  if (!id) {
    tally.textContent = '未写入编号，无法核对正误。';
    raw.textContent = '背景中有 ' + (messageSize - unknown) + ' 位达到投票门槛';
    return;
  }
  const hits = Array.from(result.raw).filter((bit, i) => bit === source[i % messageSize]).length;
  const missed = messageSize - correct - unknown;
  tally.textContent = '读对 ' + correct + ' 位 · 读错 ' + missed + ' 位 · 未知 ' + unknown + ' 位';
  raw.textContent = '投票前读对 ' + hits + ' / ' + blocks + ' 块';
}

async function update() {
  const ticket = ++revision;
  const id = identifier.disabled ? '' : identifier.value.toUpperCase();
  const valid = identifier.disabled || /^[A-Za-z0-9]{4}$/.test(identifier.value);
  press('id', identifier.disabled ? '' : id || '-');
  press('method', method);
  press('format', format);
  press('view', String(view));
  explain.textContent = method === 'lsb' ? lsbHelp : contrastHelp;
  root.querySelector<HTMLElement>('#strength-row')!.hidden = method === 'lsb';
  root.querySelector<HTMLElement>('#lsb-note')!.hidden = method !== 'lsb';
  strength.disabled = !id;
  quality.disabled = format === 'png';
  root.querySelector('output[for="strength"]')!.textContent = id ? '±' + strength.value : '关';
  root.querySelector('output[for="quality"]')!.textContent = quality.disabled ? '无损' : quality.value;
  identifier.setAttribute('aria-invalid', String(!valid));

  function clearResult(message: string) {
    marked = restored = original;
    preview();
    success.hidden = true;
    decoded.textContent = '—';
    match.textContent = '';
    tally.textContent = message;
    bars.hidden = true;
  }
  raw.textContent = '';
  if (!valid) {
    clearResult('请输入 4 位英文字母或数字。');
    return;
  }

  const pixels = id ? embed(original, toBits(id), method, strength.valueAsNumber) : original;
  ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
  if (mask.checked) {
    // 遮挡发生在水印写入之后、保存图片之前，提取时看不到被覆盖的像素。
    ctx.fillStyle = '#17262e';
    ctx.fillRect(width - 160, 0, 160, 96);
  }
  const type = 'image/' + format;
  try {
    const blob = await new Promise<Blob | null>(resolve => {
      buffer.toBlob(resolve, type, quality.valueAsNumber / 100);
    });
    if (ticket !== revision) return;
    if (!blob || blob.type !== type) throw new Error(type);
    const bitmap = await createImageBitmap(blob);
    // 滑块连续变化时，旧帧的解码可能比新帧更晚完成。
    if (ticket !== revision) {
      bitmap.close();
      return;
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    marked = pixels;
    restored = ctx.getImageData(0, 0, width, height).data;
    report(id);
    preview();
  } catch {
    if (ticket === revision) clearResult('浏览器无法完成图片编解码，请更换格式重试。');
  }
}

root.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button => {
  button.addEventListener('click', () => {
    view = Number(button.dataset.view);
    press('view', String(view));
    preview();
  });
});
root.querySelectorAll<HTMLButtonElement>('[data-id]').forEach(button => {
  button.addEventListener('click', () => {
    identifier.value = button.dataset.id!;
    identifier.disabled = !identifier.value;
    update();
  });
});
root.querySelectorAll<HTMLButtonElement>('[data-method]').forEach(button => {
  button.addEventListener('click', () => {
    method = button.dataset.method as Method;
    update();
  });
});
root.querySelectorAll<HTMLButtonElement>('[data-format]').forEach(button => {
  button.addEventListener('click', () => {
    format = button.dataset.format!;
    update();
  });
});
root.querySelector('#restore')!.addEventListener('click', () => {
  method = 'contrast';
  format = 'jpeg';
  view = 2;
  selection = initialSelection;
  mask.checked = false;
  identifier.disabled = false;
  for (const input of [identifier, strength, quality]) input.value = input.defaultValue;
  update();
});
for (const input of [identifier, strength, quality]) input.addEventListener('input', update);
mask.addEventListener('change', () => {
  view = 2;
  update();
});

canvas.addEventListener('click', event => {
  const bounds = canvas.getBoundingClientRect();
  const x = Math.min(columns - 1, Math.floor((event.clientX - bounds.left) * columns / bounds.width));
  const y = Math.min(height / block - 1, Math.floor((event.clientY - bounds.top) * height / block / bounds.height));
  selection = y * columns + x;
  inspect();
});
canvas.addEventListener('keydown', event => {
  const x = selection % columns;
  const y = Math.floor(selection / columns);
  switch (event.key) {
    case 'ArrowLeft': if (x > 0) selection--; break;
    case 'ArrowRight': if (x < columns - 1) selection++; break;
    case 'ArrowUp': if (y > 0) selection -= columns; break;
    case 'ArrowDown': if (y < height / block - 1) selection += columns; break;
    default: return;
  }
  event.preventDefault();
  inspect();
});
update();
