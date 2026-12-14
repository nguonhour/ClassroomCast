import type { ClassroomRecord } from '@classroomcast/shared';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent } from '@/shared/ui';

export interface JoinCodePanelProps {
  classroom: ClassroomRecord;
  onRotateCode?: () => void;
}

export function buildJoinUrl(joinCode: string): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'http://localhost:5173';
  return joinCode
    ? `${origin}/join?code=${encodeURIComponent(joinCode)}`
    : `${origin}/join`;
}

export function buildShortJoinHost(): string {
  if (typeof window !== 'undefined' && window.location.host) {
    return `${window.location.host}/join`;
  }
  return `${en.brand.localHostFallback}/join`;
}

/**
 * Join code display (T13.31) + 100% offline SVG QR code generator (T13.32)
 * matching TeacherReady.dc.html (UI05).
 */
export function JoinCodePanel({ classroom, onRotateCode }: JoinCodePanelProps) {
  const [copied, setCopied] = useState(false);

  const joinUrl = buildJoinUrl(classroom.joinCode);
  const shortHost = buildShortJoinHost();
  const networkName = classroom.wifiSsid || classroom.scopeName;
  const isEnded = classroom.classroomState === 'ENDED';

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(classroom.joinCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts; ignore cleanly.
    }
  }

  return (
    <Card aria-labelledby="join-info-heading">
      <CardContent className="flex flex-wrap items-center gap-6">
        <div
          aria-label={`QR code that opens ${joinUrl}`}
          className="rounded-lg border border-line bg-surface p-3"
          role="img"
        >
          <QRCodeSVG
            bgColor="#FFFFFF"
            fgColor="#1B1F33"
            level="M"
            size={200}
            value={joinUrl}
          />
        </div>

        <div className="flex min-w-[240px] flex-1 flex-col gap-3.5">
          <h2
            className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase"
            id="join-info-heading"
          >
            {en.classroom.detail.howStudentsJoin}
          </h2>

          <div>
            <p className="text-[13px] text-ink-2">
              {en.classroom.detail.stepWifi}
            </p>
            <p className="font-mono text-lg font-bold text-ink">
              {networkName}
            </p>
          </div>

          <div>
            <p className="text-[13px] text-ink-2">
              {en.classroom.detail.stepOpen}
            </p>
            <p className="font-mono text-lg font-bold text-ink">{shortHost}</p>
          </div>

          <div>
            <p className="text-[13px] text-ink-2">
              {en.classroom.detail.stepCode}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              {classroom.joinCode ? (
                <span
                  className="font-mono text-[40px] leading-none font-bold tracking-[0.06em] text-ink sm:text-[56px] md:text-[72px]"
                  data-testid="join-code-value"
                >
                  {classroom.joinCode}
                </span>
              ) : (
                <span
                  className="text-sm font-medium text-ink-2"
                  data-testid="join-code-value"
                >
                  {en.classroom.detail.codeUnavailable}
                </span>
              )}

              <Button
                disabled={!classroom.joinCode}
                onClick={handleCopy}
                size="sm"
                variant="secondary"
              >
                {copied ? (
                  <>
                    <Check
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={2}
                    />
                    {en.classroom.detail.copiedCodeButton}
                  </>
                ) : (
                  <>
                    <Copy
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={2}
                    />
                    {en.classroom.detail.copyCodeButton}
                  </>
                )}
              </Button>

              {onRotateCode && !isEnded && (
                <Button onClick={onRotateCode} size="sm" variant="secondary">
                  <RefreshCw
                    aria-hidden="true"
                    className="size-4"
                    strokeWidth={2}
                  />
                  {en.classroom.detail.replaceCodeButton}
                </Button>
              )}
            </div>
          </div>

          <p className="text-xs leading-relaxed text-ink-3">
            {en.classroom.detail.qrCaptionPrefix}{' '}
            <span className="font-mono text-ink-2">
              {classroom.joinCode
                ? `${shortHost}?code=${classroom.joinCode}`
                : shortHost}
            </span>{' '}
            {classroom.joinCode
              ? en.classroom.detail.qrCaptionSuffix
              : en.classroom.detail.qrNoCodeCaptionSuffix}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
