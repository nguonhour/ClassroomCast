export type CaptureSourceOption = 'screen' | 'window' | 'tab';

export interface SystemAudioCapability {
  supportsSystemAudio: boolean;
  supportsTabAudio: boolean;
}

export type MicCaptureErrorKind = 'denied' | 'notFound' | 'unavailable';

/**
 * Best-effort browser/OS capability detection for system & tab audio capture
 * matching V1.0 ScreenShare.dc.html (T16.43).
 *
 * TODO(D09): finalize the exact supported OS/browser/source matrix after
 * Kit A hardware testing.
 */
export function detectSystemAudioCapability(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): SystemAudioCapability {
  if (!userAgent) {
    return { supportsSystemAudio: true, supportsTabAudio: true };
  }

  const isFirefox = /firefox/i.test(userAgent);
  const isChromium = /chrome|chromium|edg/i.test(userAgent);
  const isSafari = /safari/i.test(userAgent) && !isChromium;
  const isMac = /macintosh|mac os x/i.test(userAgent);

  if (isFirefox || isSafari) {
    return { supportsSystemAudio: false, supportsTabAudio: false };
  }
  if (isChromium && isMac) {
    return { supportsSystemAudio: false, supportsTabAudio: true };
  }
  return { supportsSystemAudio: true, supportsTabAudio: true };
}

/**
 * Returns a plain-English browser and OS label for the UI07 ScreenShare
 * compatibility sidebar (e.g. "Chrome on Windows", "Safari on Mac").
 */
export function detectBrowserLabel(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): string {
  if (!userAgent) return 'Desktop browser';

  const isEdge = /edg\//i.test(userAgent);
  const isFirefox = /firefox/i.test(userAgent);
  const isChrome = /chrome|chromium/i.test(userAgent) && !isEdge;
  const isSafari = /safari/i.test(userAgent) && !isChrome && !isEdge;
  const isMac = /macintosh|mac os x/i.test(userAgent);
  const isWindows = /windows/i.test(userAgent);
  const osLabel = isWindows ? 'Windows' : isMac ? 'Mac' : 'Linux / desktop';

  if (isFirefox) return `Firefox on ${osLabel}`;
  if (isSafari) return isMac ? 'Safari on Mac' : 'Safari';
  if (isEdge) return `Edge on ${osLabel}`;
  if (isChrome) return `Chrome on ${osLabel}`;
  return `Desktop browser on ${osLabel}`;
}

/**
 * Returns true when `getDisplayMedia({ audio: true })` failed because the
 * browser/OS rejected the audio constraint rather than user cancellation.
 */
export function isSystemAudioConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = 'name' in error ? String(error.name) : '';
  return (
    name === 'NotSupportedError' ||
    name === 'OverconstrainedError' ||
    name === 'TypeError'
  );
}

/** Classifies `getUserMedia({ audio: true })` failures into plain-English buckets (T16.42, T16.54). */
export function classifyMicError(error: unknown): MicCaptureErrorKind {
  if (error && typeof error === 'object') {
    const name = 'name' in error ? String(error.name) : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'denied';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'notFound';
    }
  }
  return 'unavailable';
}
