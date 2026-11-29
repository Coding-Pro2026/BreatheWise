/** Canvas renderer for the shareable progress card (pure drawing, no React). */

export type CardTheme = 'slate_dusk' | 'glacier_light' | 'pine_editorial';
export type CardFormat = 'landscape' | 'square';

export const CARD_THEMES: Record<CardTheme, { label: string; bgTop: string; bgBottom: string; ink: string; muted: string; accent: string; divider: string }> = {
  slate_dusk: { label: 'Slate dusk', bgTop: '#0f172a', bgBottom: '#134e4a', ink: '#f8fafc', muted: '#cbd5e1', accent: '#5eead4', divider: 'rgba(255,255,255,0.16)' },
  glacier_light: { label: 'Glacier light', bgTop: '#f8fafc', bgBottom: '#e2e8f0', ink: '#0f172a', muted: '#475569', accent: '#0d9488', divider: 'rgba(15,23,42,0.12)' },
  pine_editorial: { label: 'Pine', bgTop: '#052e16', bgBottom: '#14532d', ink: '#f0fdf4', muted: '#bbf7d0', accent: '#86efac', divider: 'rgba(240,253,244,0.16)' },
};

export const CARD_SIZE: Record<CardFormat, { width: number; height: number }> = {
  landscape: { width: 1200, height: 630 },
  square: { width: 1080, height: 1080 },
};

export interface ShareCardContent {
  identity: string;
  location: string;
  headline: string;
  metrics: Array<{ label: string; value: string }>;
  footer: string;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  let truncated = false;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) {
        truncated = true;
        break;
      }
    } else {
      line = test;
    }
  }
  if (!truncated && line) lines.push(line);
  if (truncated) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

export function drawShareCard(canvas: HTMLCanvasElement, theme: CardTheme, format: CardFormat, content: ShareCardContent): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not supported in this browser.');
  const { width, height } = CARD_SIZE[format];
  canvas.width = width;
  canvas.height = height;
  const p = CARD_THEMES[theme];
  const padX = 92;
  const maxW = width - padX * 2;

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, p.bgTop);
  grad.addColorStop(1, p.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = p.divider;
  ctx.lineWidth = 1;
  ctx.strokeRect(48, 48, width - 96, height - 96);

  let y = 120;
  ctx.fillStyle = p.accent;
  ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('BREATHEWISE  ·  CLEAN-AIR IMPACT', padX, y, maxW);

  y += 52;
  ctx.fillStyle = p.muted;
  ctx.font = '500 24px "DM Sans", system-ui, sans-serif';
  ctx.fillText(`${content.identity}  ·  ${content.location}`, padX, y, maxW);

  y += 74;
  ctx.fillStyle = p.ink;
  ctx.font = '700 46px "Plus Jakarta Sans", system-ui, sans-serif';
  for (const line of wrapLines(ctx, content.headline || 'Cutting winter smog one daily habit at a time.', maxW, format === 'landscape' ? 2 : 4)) {
    ctx.fillText(line, padX, y);
    y += 58;
  }

  const statsTop = format === 'landscape' ? 375 : 590;
  ctx.strokeStyle = p.divider;
  ctx.beginPath();
  ctx.moveTo(padX, statsTop - 36);
  ctx.lineTo(width - padX, statsTop - 36);
  ctx.stroke();

  const cols = format === 'landscape' ? 4 : 2;
  const colW = maxW / cols;
  content.metrics.slice(0, 4).forEach((m, i) => {
    const x = padX + (i % cols) * colW;
    const rowY = statsTop + Math.floor(i / cols) * 155;
    ctx.fillStyle = p.muted;
    ctx.font = `500 ${format === 'landscape' ? 18 : 20}px "DM Sans", system-ui, sans-serif`;
    ctx.fillText(m.label.toUpperCase(), x, rowY + (format === 'landscape' ? 10 : 14), colW - 16);
    ctx.fillStyle = p.ink;
    ctx.font = `600 ${format === 'landscape' ? 42 : 54}px "IBM Plex Mono", monospace`;
    ctx.fillText(m.value, x, rowY + (format === 'landscape' ? 66 : 80), colW - 16);
  });

  ctx.fillStyle = p.muted;
  ctx.font = '400 20px "DM Sans", system-ui, sans-serif';
  ctx.fillText(content.footer, padX, height - 86, maxW);
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not render the image.'))), 'image/png');
    } catch {
      reject(new Error('Could not render the image.'));
    }
  });
}
