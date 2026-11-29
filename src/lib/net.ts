/**
 * AbortSignal that fires after `ms`. Uses AbortSignal.timeout where available and falls back to
 * AbortController for older browsers (e.g. Safari < 16), where AbortSignal.timeout is missing.
 */
export function timeoutSignal(ms: number): AbortSignal {
  const native = (AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal }).timeout;
  if (typeof native === 'function') return native.call(AbortSignal, ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException('The request timed out.', 'TimeoutError')), ms);
  return controller.signal;
}
