// 只用局部生成的像素做实验。固定种子，切换访客和压缩参数时使用同一幅底图。
export function drawLandscape(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas;
  let seed = 137;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }

  function gradient(top: number, bottom: number, ...colors: string[]) {
    const fill = ctx.createLinearGradient(0, top, 0, bottom);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  const horizon = 239;
  ctx.fillStyle = gradient(0, horizon, '#62b1b8', '#bde0cd', '#ffe2a5', '#ffab6f');
  ctx.fillRect(0, 0, width, height);
  const light = ctx.createRadialGradient(420, 149, 25, 420, 149, 175);
  light.addColorStop(0, '#ffe394');
  light.addColorStop(1, '#ffd99000');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width, horizon);
  ctx.fillStyle = '#fff7cd';
  ctx.beginPath();
  ctx.arc(420, 144, 39, 0, 2 * Math.PI);
  ctx.fill();

  for (let i = 0; i < 29; i++) {
    ctx.fillStyle = 'rgba(255,252,222,' + (.12 + random() * .33) + ')';
    ctx.beginPath();
    ctx.ellipse(random() * width, 38 + random() * 133, 6 + random() * 74, .3 + random() * 1.7, 0, 0, 2 * Math.PI);
    ctx.fill();
  }

  function pine(x: number, y: number, size: number) {
    ctx.fillRect(x - size * .018, y - size, size * .036, size);
    ctx.beginPath();
    for (const side of [-1, 1]) {
      ctx.moveTo(x, y - size);
      for (let branch = 1; branch < 14; branch++) {
        const length = size * (.02 + branch * .013) * (.6 + random() * .55);
        const base = y - size * (1 - branch * .061);
        ctx.lineTo(x + side * length, base + size * .065);
        ctx.lineTo(x + side * length * .35, base);
      }
      ctx.lineTo(x, y - size * .12);
    }
    ctx.fill();
  }

  function ridge(color: string, peaks: number[], roughness: number, trees = 0) {
    ctx.fillStyle = color;
    let noise = 0;
    for (let x = 0; x < width; x++) {
      const t = x * (peaks.length - 1) / width;
      const k = Math.floor(t);
      noise = noise * .91 + (random() - .5) * roughness;
      const y = peaks[k] + (peaks[k + 1] - peaks[k]) * (t - k) + noise;
      if (y >= horizon) continue;
      ctx.fillRect(x, y, 1, horizon - y);
      if (trees && random() < .64) pine(x, y + 2, trees * (.18 + random()));
    }
  }
  ridge('#a1b6a6', [118, 139, 96, 124, 150, 123, 166, 179, 145, 120, 152, 107, 88], 2.8);
  ridge('#6b9c94', [100, 132, 146, 167, 174, 198, 188, 162, 181, 155, 137], 2.2);
  ridge('#407e7e', [141, 148, 186, 196, 216, 229, 200, 188, 147, 130], 1.7, 5);
  ridge('#245b62', [144, 169, 206, 220, 240, 252, 218, 209, 168], 1.4, 11);
  ridge('#123e48', [176, 202, 221, 236, 255, 260, 249, 239, 223, 198], .9, 24);

  // 倒影沿水平方向轻微错开，近处波纹更宽。
  ctx.fillStyle = gradient(horizon, height, '#ffdaa1', '#77bdb4', '#256275');
  ctx.fillRect(0, horizon, width, height - horizon);
  ctx.globalAlpha = .65;
  for (let y = horizon; y < height; y++) {
    const d = y - horizon;
    const shift = (random() - .5) * (4 + d * .24);
    ctx.drawImage(ctx.canvas, 0, horizon - d - 1, width, 1, shift, y, width, 1);
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 1150; i++) {
    const d = random() * (height - horizon);
    const x = random() * width;
    ctx.fillStyle = Math.abs(x - 420) < 8 + d * .55 * random() ? '#fff3b4' : '#d4efe340';
    ctx.fillRect(x, horizon + d, random() * 19 + 1, random() + .2);
  }
  ctx.fillStyle = '#0b2c35';
  for (let x = 0; x < width; x++) {
    const y = 303 + Math.min(x * .39, (width - x) * .57) + 5 * Math.sin(x / 32) + random() * 5;
    if (y > height) continue;
    ctx.fillRect(x, y, 1, height - y);
    if (x % 6 === 0) pine(x, y + 6, (8 + random() * 96) * (height - y) / 75);
  }
  for (const [x, size] of [[14, 181], [48, 146], [103, 91], [597, 124], [624, 154]]) {
    pine(x, 342 + random() * 27, size);
  }
  ctx.strokeStyle = '#1d4650';
  for (const [x, y, s] of [[289, 87, 10], [309, 96, 7], [324, 77, 6], [342, 86, 4]]) {
    ctx.beginPath();
    ctx.moveTo(x - s, y - s * .4);
    ctx.quadraticCurveTo(x - s * .25, y - s * .4, x, y);
    ctx.quadraticCurveTo(x + s * .4, y - s * .65, x + s, y - s * .65);
    ctx.lineWidth = s * .17;
    ctx.stroke();
  }
}
