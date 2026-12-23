import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  CardContent,
  StatusChip,
  type StatusTone,
} from '@/shared/ui';

export type GuestOutcomeKind =
  'rejected' | 'ended' | 'blocked' | 'removed' | 'full';

export interface GuestOutcomeCardProps {
  kind: GuestOutcomeKind;
  /** Optional click handler (e.g. resetting the join form); otherwise links to `actionTo`. */
  onAction?: () => void;
  actionTo?: string;
}

const OUTCOME_TONES: Record<GuestOutcomeKind, StatusTone> = {
  rejected: 'neutral',
  ended: 'neutral',
  blocked: 'danger',
  removed: 'danger',
  full: 'warning',
};

const OUTCOME_DEFAULT_TO: Record<GuestOutcomeKind, string> = {
  rejected: '/join',
  ended: '/join',
  blocked: '/',
  removed: '/join',
  full: '/join',
};

/**
 * UI35 / UI36 · Student outcome screen (StudentEnded.dc.html) — T13.59, T13.60, T13.62.
 * Shows clear status chip, plain-English explanation + next step, and privacy note.
 */
export function GuestOutcomeCard({
  kind,
  onAction,
  actionTo,
}: GuestOutcomeCardProps) {
  const copy = en.guestOutcomes[kind];
  const tone = OUTCOME_TONES[kind];
  const target = actionTo ?? OUTCOME_DEFAULT_TO[kind];
  const isAlert = kind === 'blocked' || kind === 'removed';
  const buttonVariant =
    kind === 'removed' || kind === 'full' ? 'primary' : 'secondary';

  return (
    <Card
      aria-labelledby="guest-outcome-heading"
      role={isAlert ? 'alert' : 'status'}
    >
      <CardContent className="flex flex-col items-center gap-3.5 px-6 py-8 text-center">
        <StatusChip label={copy.chip} tone={tone} />

        <h1
          className="text-[26px] leading-[34px] font-bold text-ink"
          id="guest-outcome-heading"
        >
          {copy.title}
        </h1>

        <p className="max-w-[440px] text-[15px] leading-[23px] text-ink-2">
          {copy.body}
        </p>

        <div className="pt-1">
          {onAction ? (
            <Button onClick={onAction} variant={buttonVariant}>
              {copy.action}
            </Button>
          ) : (
            <Button asChild variant={buttonVariant}>
              <Link to={target}>{copy.action}</Link>
            </Button>
          )}
        </div>

        <p className="pt-2 text-xs leading-relaxed text-ink-3">
          {en.guestOutcomes.privacyFooter}
        </p>
      </CardContent>
    </Card>
  );
}
