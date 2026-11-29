/**
 * Triggers a file download from a Blob. The object URL is revoked after a delay because
 * revoking synchronously cancels the download in some browsers (notably Firefox).
 * Throws a readable error if the browser refuses (e.g. a sandboxed iframe without downloads).
 */
export function downloadBlob(blob: Blob, filename: string): void {
  let url: string | null = null;
  try {
    url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch {
    throw new Error('Your browser blocked the download. Open BreatheWise in its own tab and try again.');
  } finally {
    if (url) {
      const toRevoke = url;
      window.setTimeout(() => URL.revokeObjectURL(toRevoke), 4000);
    }
  }
}

export function downloadJson(data: unknown, filename: string): void {
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), filename);
}

/** Copies text to the clipboard, falling back to a hidden textarea when the async API is blocked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy path (e.g. permissions policy in iframes)
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
