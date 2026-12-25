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
