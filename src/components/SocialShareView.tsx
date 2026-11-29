import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Share2 } from 'lucide-react';
import type { AirQualityData, UserAccount } from '../types';

interface SocialShareViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  currentRank: number | null;
}

type CardStyle = 'slate_dusk' | 'glacier_light' | 'pine_editorial';
type CardFormat = 'landscape' | 'square';

const CARD_THEMES: Record<
  CardStyle,
  {
    label: string;
    bgTop: string;
    bgBottom: string;
    ink: string;
    muted: string;
    accent: string;
    divider: string;
  }
> = {
  slate_dusk: {
    label: 'Slate Dusk',
    bgTop: '#0f172a',
    bgBottom: '#134e4a',
    ink: '#f8fafc',
    muted: '#cbd5e1',
    accent: '#5eead4',
    divider: 'rgba(255,255,255,0.16)',
  },
  glacier_light: {
    label: 'Glacier Light',
    bgTop: '#f8fafc',
    bgBottom: '#e2e8f0',
    ink: '#0f172a',
    muted: '#475569',
    accent: '#0d9488',
    divider: 'rgba(15,23,42,0.12)',
  },
  pine_editorial: {
    label: 'Pine Editorial',
    bgTop: '#052e16',
    bgBottom: '#14532d',
    ink: '#f0fdf4',
    muted: '#bbf7d0',
    accent: '#86efac',
    divider: 'rgba(240,253,244,0.16)',
  },
};

export function SocialShareView({ user, airQuality, currentRank }: SocialShareViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [style, setStyle] = useState<CardStyle>('slate_dusk');
  const [format, setFormat] = useState<CardFormat>('landscape');
  const [headline, setHeadline] = useState('Cutting winter smog one daily habit at a time.');
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [fontsReady, setFontsReady] = useState(false);

  // Redraw once web fonts finish loading so the PNG never ships with fallback fonts
  useEffect(() => {
    let active = true;
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts) {
      setFontsReady(true);
      return;
    }
    Promise.all([
      fonts.load('700 46px "Plus Jakarta Sans"'),
      fonts.load('500 24px "DM Sans"'),
      fonts.load('600 42px "IBM Plex Mono"'),
    ])
      .catch(() => undefined)
      .then(() => fonts.ready)
      .finally(() => {
        if (active) setFontsReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const publicIdentity = user.privacy.anonymousMode ? user.anonymousHandle : user.displayName;
  const locationLine = user.privacy.shareNeighborhoodOnCard
    ? `${user.profile.neighborhood}, ${user.profile.city}`
    : user.profile.city;

  const postCaption = `${headline} Logged ${user.completedChallengesCount} clean-air actions (${user.points.toLocaleString()} pts, ${user.co2SavedKg.toFixed(1)} kg CO₂e avoided${
    currentRank && user.privacy.leaderboardOptIn ? `, #${currentRank} in our clean-air community` : ''
  }) with BreatheWise in ${locationLine}. #CleanAirWinter #UrbanAirQuality #BreatheWise`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = format === 'landscape' ? 1200 : 1080;
    const height = format === 'landscape' ? 630 : 1080;
    canvas.width = width;
    canvas.height = height;

    const palette = CARD_THEMES[style];
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, palette.bgTop);
    grad.addColorStop(1, palette.bgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle geometric architectural grid lines
    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 1;
    ctx.strokeRect(48, 48, width - 96, height - 96);

    const padX = 92;
    let y = 120;

    // Top brand kicker
    ctx.fillStyle = palette.accent;
    ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('BREATHEWISE  ·  WINTER CLEAN-AIR IMPACT REPORT', padX, y);

    y += 52;
    ctx.fillStyle = palette.muted;
    ctx.font = '500 24px "DM Sans", system-ui, sans-serif';
    ctx.fillText(`${publicIdentity}  ·  ${locationLine}`, padX, y, width - padX * 2);

    // Main wrapped headline
    y += 74;
    ctx.fillStyle = palette.ink;
    ctx.font = '700 46px "Plus Jakarta Sans", system-ui, sans-serif';
    const maxLineWidth = width - padX * 2;
    const maxLines = format === 'landscape' ? 2 : 4;
    const words = (headline.trim() || 'Cutting winter smog one daily habit at a time.').split(/\s+/);
    const lines: string[] = [];
    let line = '';
    let truncated = false;
    for (let i = 0; i < words.length; i++) {
      const test = line ? `${line} ${words[i]}` : words[i];
      if (ctx.measureText(test).width > maxLineWidth && line) {
        lines.push(line);
        line = words[i];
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
      // Add an ellipsis to the last visible line so cut-off text is obvious
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxLineWidth) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = `${last.trimEnd()}…`;
    }
    for (const l of lines) {
      ctx.fillText(l, padX, y);
      y += 58;
    }

    // Horizontal divider
    const statsTop = format === 'landscape' ? 375 : 590;
    ctx.strokeStyle = palette.divider;
    ctx.beginPath();
    ctx.moveTo(padX, statsTop - 36);
    ctx.lineTo(width - padX, statsTop - 36);
    ctx.stroke();

    // 4 Metrics Row (or 2x2 for square)
    const metrics = [
      { label: 'CLEAN-AIR POINTS', value: user.points.toLocaleString() },
      { label: 'CO₂E AVOIDED', value: `${user.co2SavedKg.toFixed(1)} kg` },
      { label: 'ACTIVE STREAK', value: `${user.streakDays} days` },
      {
        label: 'COMMUNITY STANDING',
        value: user.privacy.leaderboardOptIn && currentRank ? `#${currentRank}` : `${user.completedChallengesCount} actions`,
      },
    ];

    if (format === 'landscape') {
      const colW = (width - padX * 2) / 4;
      metrics.forEach((m, idx) => {
        const x = padX + idx * colW;
        ctx.fillStyle = palette.muted;
        ctx.font = '500 18px "DM Sans", system-ui, sans-serif';
        ctx.fillText(m.label, x, statsTop + 10, colW - 16);
        ctx.fillStyle = palette.ink;
        ctx.font = '600 42px "IBM Plex Mono", monospace';
        ctx.fillText(m.value, x, statsTop + 66, colW - 16);
      });
    } else {
      const colW = (width - padX * 2) / 2;
      metrics.forEach((m, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const x = padX + col * colW;
        const rowY = statsTop + row * 155;
        ctx.fillStyle = palette.muted;
        ctx.font = '500 20px "DM Sans", system-ui, sans-serif';
        ctx.fillText(m.label, x, rowY + 14, colW - 16);
        ctx.fillStyle = palette.ink;
        ctx.font = '600 54px "IBM Plex Mono", monospace';
        ctx.fillText(m.value, x, rowY + 80, colW - 16);
      });
    }

    // Bottom footer caption
    const footerY = height - 86;
    ctx.fillStyle = palette.muted;
    ctx.font = '400 20px "DM Sans", system-ui, sans-serif';
    const aqNote = airQuality
      ? `Today in ${airQuality.city}: US AQI ${airQuality.current.usAqi} (${airQuality.riskLevel}) · PM2.5 ${airQuality.current.pm25} µg/m³`
      : 'Tracked with BreatheWise Urban Air Quality Assistant';
    ctx.fillText(aqNote, padX, footerY, width - padX * 2);
  }, [style, format, headline, user, airQuality, currentRank, publicIdentity, locationLine, fontsReady]);

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) {
        setShareFeedback('Could not render the PNG. Please try again.');
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `breathewise-impact-${format}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setShareFeedback('Downloaded high-resolution PNG card ready for Instagram, X, or LinkedIn.');
    }, 'image/png');
  };

  const handleNativeShare = async () => {
    setShareFeedback(null);
    const canvas = canvasRef.current;
    if (!navigator.share) {
      await handleCopyCaption();
      setShareFeedback('Caption copied. Use the PNG download or platform buttons below to post.');
      return;
    }

    try {
      if (canvas && navigator.canShare) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (blob) {
          const file = new File([blob], 'breathewise-impact.png', { type: 'image/png' });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              title: 'My BreatheWise Clean-Air Impact',
              text: postCaption,
              files: [file],
            });
            setShareFeedback('Shared impact card via device share sheet.');
            return;
          }
        }
      }
      await navigator.share({
        title: 'My BreatheWise Clean-Air Impact',
        text: postCaption,
      });
      setShareFeedback('Shared update via device share sheet.');
    } catch {
      // User dismissed share sheet
    }
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(postCaption);
      setCopiedCaption(true);
      window.setTimeout(() => setCopiedCaption(false), 2000);
    } catch {
      setShareFeedback('Copy blocked by browser permissions. Select the text box below manually.');
    }
  };

  const xShareHref = `https://twitter.com/intent/tweet?text=${encodeURIComponent(postCaption)}`;
  const linkedInShareHref = `https://www.linkedin.com/feed/?shareActive=true&mini=true&text=${encodeURIComponent(postCaption)}`;
  const whatsappShareHref = `https://api.whatsapp.com/send?text=${encodeURIComponent(postCaption)}`;

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Social Progress Card Studio
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Generate privacy-safe impact graphics to inspire neighbors and friends across X, LinkedIn,
          Instagram, and WhatsApp.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Live Canvas Preview */}
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Live High-DPI Card Preview ({format === 'landscape' ? '1200×630' : '1080×1080'})</span>
            <span>
              Privacy: {user.privacy.anonymousMode ? 'Anonymous handle' : 'Display name'} ·{' '}
              {user.privacy.shareNeighborhoodOnCard ? 'Neighborhood visible' : 'City only'}
            </span>
          </div>

          <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-2">
            <canvas
              ref={canvasRef}
              className={`w-full h-auto rounded ${format === 'square' ? 'max-w-[440px]' : ''}`}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Download PNG Post</span>
            </button>

            <button
              type="button"
              onClick={handleNativeShare}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <Share2 className="w-4 h-4" />
              <span>Share via Device</span>
            </button>
          </div>

          {shareFeedback && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400">{shareFeedback}</p>
          )}
        </div>

        {/* Customization & Platform Links */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              Card Theme
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(CARD_THEMES) as CardStyle[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStyle(key)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                    style === key
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {CARD_THEMES[key].label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              Aspect Ratio
            </label>
            <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setFormat('landscape')}
                className={`py-2 text-xs font-medium rounded-md transition-colors ${
                  format === 'landscape'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Landscape (X / LinkedIn)
              </button>
              <button
                type="button"
                onClick={() => setFormat('square')}
                className={`py-2 text-xs font-medium rounded-md transition-colors ${
                  format === 'square'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Square (Instagram / WhatsApp)
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Custom Headline
            </label>
            <input
              type="text"
              maxLength={96}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Ready-to-Post Caption
              </label>
              <button
                type="button"
                onClick={handleCopyCaption}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline"
              >
                {copiedCaption ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCaption ? 'Copied' : 'Copy Caption'}</span>
              </button>
            </div>
            <textarea
              readOnly
              rows={4}
              value={postCaption}
              className="w-full px-3 py-2 text-xs leading-relaxed bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-300"
            />
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Publish Directly
            </p>
            <div className="grid grid-cols-3 gap-2">
              <a
                href={xShareHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <span>X / Twitter</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={linkedInShareHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <span>LinkedIn</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={whatsappShareHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <span>WhatsApp</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
