/** Draws an original comic page with vertical Japanese lettering, plus the text regions OCR would report. */
const BUBBLES = [
  // cx, cy: bubble centre. columns: right to left, as Japanese is read.
  { cx: 560, cy: 190, rx: 120, ry: 150, size: 34, columns: ['ずっと前から', '君のことを', '探していた'], en: "I've been searching for you for a very long time." },
  { cx: 160, cy: 230, rx: 78, ry: 140, size: 32, columns: ['本当に来たの'], en: 'You really came?' },
  { cx: 590, cy: 640, rx: 105, ry: 150, size: 34, columns: ['ここは危ない', '早く逃げろ', '！'], en: "It's dangerous here! Hurry up and run!" },
  { cx: 130, cy: 640, rx: 70, ry: 120, size: 30, columns: ['嫌だ'], en: 'No way!' },
  { cx: 290, cy: 650, rx: 70, ry: 150, size: 30, columns: ['一緒に帰ろう'], en: "Let's go home together." },
  // Drawn straight onto the artwork, with the usual outline.
  { cx: 345, cy: 330, bare: true, size: 34, columns: ['止まって', 'ください'], en: 'Please stop!' },
];
export const COMIC = { width: 760, height: 1000 };

export const comicTranslations = Object.fromEntries(BUBBLES.map((b) => [b.columns.join(''), b.en]));

/** One region per column, the way Vision reports loosely spaced vertical text. */
export const comicParagraphs = BUBBLES.flatMap((b) =>
  columnBoxes(b).map(({ text, x, y, w, h }) => ({ text, x, y, w, h })),
);

function columnBoxes({ cx, cy, size, columns }) {
  const pitch = size * 1.35;
  const top = cy - (Math.max(...columns.map((c) => c.length)) * size) / 2;
  const right = cx + ((columns.length - 1) * pitch) / 2;
  return columns.map((text, i) => ({
    text,
    x: Math.round(right - i * pitch - size / 2),
    y: Math.round(top),
    w: size,
    h: text.length * size,
  }));
}

/** @param page any Playwright page */
export async function drawComic(page) {
  const data = await page.evaluate(
    ({ bubbles, width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      const panel = (x, y, w, h, angle) => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        ctx.fillStyle = '#d9d9de';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#8d8d96';
        for (let r = 0; r < h / 6; r++) {
          for (let c = 0; c < w / 6; c++) {
            const size = 2.6 * (r / (h / 6));
            ctx.beginPath();
            ctx.arc(x + c * 6 + (r % 2) * 3, y + r * 6, size, 0, 7);
            ctx.fill();
          }
        }
        ctx.strokeStyle = '#33333a';
        for (let i = 0; i < 46; i++) {
          const a = angle + i * 0.137;
          ctx.lineWidth = 1 + (i % 4);
          ctx.beginPath();
          ctx.moveTo(x + w / 2 + Math.cos(a) * w * 0.42, y + h / 2 + Math.sin(a) * h * 0.42);
          ctx.lineTo(x + w / 2 + Math.cos(a) * w, y + h / 2 + Math.sin(a) * w);
          ctx.stroke();
        }
        // A simple figure, so there is art next to the bubbles.
        ctx.fillStyle = '#26262c';
        ctx.beginPath();
        ctx.arc(x + w * 0.5, y + h * 0.62, 62, 0, 7);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(x + w * 0.5, y + h * 1.08, 130, 150, 0, 0, 7);
        ctx.fill();
        ctx.restore();
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#111';
        ctx.strokeRect(x, y, w, h);
      };
      panel(24, 24, width - 48, 430, 0);
      panel(24, 478, width - 48, 498, 1);
      for (const b of bubbles) {
        if (!b.bare) {
          ctx.beginPath();
          ctx.ellipse(b.cx, b.cy, b.rx, b.ry, 0, 0, 7);
          ctx.fillStyle = '#fff';
          ctx.fill();
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#111';
          ctx.stroke();
        }
        ctx.lineWidth = b.bare ? 7 : 0.01;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#fff';
        ctx.fillStyle = '#111';
        ctx.font = `${b.size - 2}px "WenQuanYi Zen Hei", "Noto Sans CJK JP", "Yu Gothic", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const box of b.boxes) {
          [...box.text].forEach((ch, i) => {
            const at = [box.x + b.size / 2, box.y + b.size * (i + 0.5)];
            ctx.strokeText(ch, ...at);
            ctx.fillText(ch, ...at);
          });
        }
      }
      return canvas.toDataURL('image/png').split(',')[1];
    },
    { bubbles: BUBBLES.map((b) => ({ ...b, boxes: columnBoxes(b) })), ...COMIC },
  );
  return Buffer.from(data, 'base64');
}
