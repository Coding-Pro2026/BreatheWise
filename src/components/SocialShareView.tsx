import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Loader2, Share2 } from 'lucide-react';
import { canvasToPng, CARD_THEMES, drawShareCard, type CardFormat, type CardTheme } from '../lib/shareCard';
import { copyText, downloadBlob } from '../lib/download';
import { errorMessage } from '../lib/errors';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Field, Input, Textarea } from './ui/field';
import { Alert, PageHeader } from './ui/feedback';
import { SegmentedControl } from './ui/segmented-control';
import { useToast } from './ui/toast';
import type { AirQualityData, UserAccount } from '../types';

interface SocialShareViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  currentRank: number | null;
}

const DEFAULT_HEADLINE = 'Cutting winter smog one daily habit at a time.';

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
}

export function SocialShareView({ user, airQuality, currentRank }: SocialShareViewProps) {
  const toast = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [theme, setTheme] = useState<CardTheme>('slate_dusk');
  const [format, setFormat] = useState<CardFormat>('landscape');
  const [headline, setHeadline] = useState(DEFAULT_HEADLINE);
  const [fontsReady, setFontsReady] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'download' | 'share' | null>(null);
  const [copied, setCopied] = useState(false);

  const identity = user.privacy.anonymousMode ? user.anonymousHandle : user.displayName;
  const location = user.privacy.shareNeighborhoodOnCard ? `${user.profile.neighborhood}, ${user.profile.city}` : user.profile.city;
  const showRank = user.privacy.leaderboardOptIn && currentRank !== null;
  const caption = `${headline.trim() || DEFAULT_HEADLINE} ${plural(user.completedChallengesCount, 'clean-air action')}, ${plural(user.points, 'point')} and ${user.co2SavedKg.toFixed(
    1
  )} kg CO₂e avoided${showRank ? `, #${currentRank} in the BreatheWise community` : ''} in ${location}. #CleanAir #BreatheWise`;
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  // Redraw once web fonts load so the PNG never uses fallback fonts
  useEffect(() => {
    let active = true;
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts) {
      setFontsReady(true);
      return;
    }
    Promise.all(['700 46px "Plus Jakarta Sans"', '500 24px "DM Sans"', '600 42px "IBM Plex Mono"'].map((f) => fonts.load(f).catch(() => [])))
      .then(() => fonts.ready)
      .catch(() => undefined)
      .finally(() => {
        if (active) setFontsReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: fontsReady is a deliberate trigger — redraw once web fonts finish loading
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      drawShareCard(canvas, theme, format, {
        identity,
        location,
        headline,
        metrics: [
          { label: 'Clean-air points', value: user.points.toLocaleString() },
          { label: 'CO₂e avoided', value: `${user.co2SavedKg.toFixed(1)} kg` },
          { label: 'Day streak', value: plural(user.streakDays, 'day') },
          { label: showRank ? 'Community rank' : 'Actions logged', value: showRank ? `#${currentRank}` : String(user.completedChallengesCount) },
        ],
        footer: airQuality
          ? `Today in ${airQuality.city}: US AQI ${airQuality.current.usAqi} (${airQuality.riskLevel}) · PM2.5 ${airQuality.current.pm25} µg/m³`
          : 'Tracked with BreatheWise, the urban air quality assistant',
      });
      setRenderError(null);
    } catch (err) {
      setRenderError(errorMessage(err, 'Could not draw the card.'));
    }
  }, [theme, format, headline, identity, location, user, airQuality, currentRank, showRank, fontsReady]);

  const download = async () => {
    if (!canvasRef.current) return;
    setBusy('download');
    try {
      downloadBlob(await canvasToPng(canvasRef.current), `breathewise-impact-${format}.png`);
      toast.success('Image downloaded.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not download the image.'));
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    if (!canvasRef.current) return;
    setBusy('share');
    try {
      const file = new File([await canvasToPng(canvasRef.current)], 'breathewise-impact.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: 'My BreatheWise impact', text: caption, files: [file] });
      } else {
        await navigator.share({ title: 'My BreatheWise impact', text: caption });
      }
    } catch (err) {
      // AbortError = the user closed the share sheet, which is not a failure
      if (!(err instanceof DOMException && err.name === 'AbortError')) toast.error(errorMessage(err, 'Sharing failed. Try downloading the image instead.'));
    } finally {
      setBusy(null);
    }
  };

  const copyCaption = async () => {
    if (await copyText(caption)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error('Copy was blocked by the browser. Select the caption text and copy it manually.');
    }
  };

  const links = [
    { label: 'X', href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(caption)}` },
    { label: 'LinkedIn', href: `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(caption)}` },
    { label: 'WhatsApp', href: `https://wa.me/?text=${encodeURIComponent(caption)}` },
  ];

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Community" title="Share progress" description="Create a privacy-safe image of your clean-air impact to inspire friends and neighbors." />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <Card aria-labelledby="preview-title" className="xl:col-span-7">
          <CardHeader>
            <div>
              <CardTitle id="preview-title">Preview</CardTitle>
              <CardDescription>
                Shown as {user.privacy.anonymousMode ? 'your anonymous handle' : 'your name'} ·{' '}
                {user.privacy.shareNeighborhoodOnCard ? 'neighborhood visible' : 'city only'}. Change this in Privacy &amp; Display.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {renderError && <Alert tone="danger">{renderError}</Alert>}
            <div className="flex items-center justify-center rounded-xl bg-slate-100 p-3 dark:bg-slate-950">
              <canvas
                ref={canvasRef}
                role="img"
                aria-label={`Share card: ${identity}, ${user.points} points, ${user.co2SavedKg.toFixed(1)} kg CO₂e avoided, ${user.streakDays} day streak.`}
                className={cn('h-auto w-full rounded-lg shadow-sm', format === 'square' && 'max-w-[420px]')}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={download} disabled={busy !== null}>
                {busy === 'download' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                Download PNG
              </Button>
              {canNativeShare && (
                <Button onClick={share} disabled={busy !== null}>
                  {busy === 'share' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Share2 className="h-4 w-4" aria-hidden="true" />}
                  Share…
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card aria-labelledby="customize-title" className="xl:col-span-5">
          <CardHeader>
            <div>
              <CardTitle id="customize-title">Customize</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300">Theme</p>
              <SegmentedControl
                label="Card theme"
                value={theme}
                onChange={setTheme}
                options={(Object.keys(CARD_THEMES) as CardTheme[]).map((k) => ({ value: k, label: CARD_THEMES[k].label }))}
              />
            </div>
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300">Format</p>
              <SegmentedControl
                label="Card format"
                value={format}
                onChange={setFormat}
                options={[
                  { value: 'landscape', label: 'Landscape' },
                  { value: 'square', label: 'Square' },
                ]}
              />
            </div>
            <Field label="Headline" hint={`${headline.length}/96`}>
              {(p) => <Input {...p} maxLength={96} value={headline} onChange={(e) => setHeadline(e.target.value)} />}
            </Field>
            <Field label="Caption">
              {(p) => <Textarea {...p} readOnly rows={4} value={caption} className="text-[13px]" onFocus={(e) => e.currentTarget.select()} />}
            </Field>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <Button size="sm" onClick={copyCaption} aria-live="polite">
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy caption'}
              </Button>
              {links.map((l) => (
                <a
                  key={l.label}
                  href={l.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  {l.label}
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
