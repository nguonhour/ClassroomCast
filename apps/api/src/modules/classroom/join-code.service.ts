import { createHmac, randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// Format from the V1.0 student join screen (UI12): "Letters and numbers,
// like K7Q-42M. Not case-sensitive." The alphabet leaves out 0/O, 1/I and L
// so a code read off the board is hard to mistype. 31^6 ≈ 887 million codes.
// The join endpoint must still rate-limit guesses (API design: join class).
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const GROUP_LENGTH = 3;
const CODE_LENGTH = GROUP_LENGTH * 2;
const CODE_PATTERN = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);
const MIN_SECRET_LENGTH = 32;

// Validity period of a join code (D02, approved 2026-12-08): 120 minutes by
// default, and the teacher may choose another value when issuing or
// rotating. The 1-minute to 24-hour range is an assumption pending review.
export const DEFAULT_VALIDITY_MINUTES = 120;
export const MIN_VALIDITY_MINUTES = 1;
export const MAX_VALIDITY_MINUTES = 1440;

export interface IssuedJoinCode {
  /** Plaintext code to show the teacher once, such as `K7Q-42M`. Never store it. */
  code: string;
  /** Value for `ClassroomSession.joinCodeHash`. */
  hash: string;
  /** Value for `ClassroomSession.joinCodeExpiresAt`. */
  expiresAt: Date;
}

function isValidValidity(minutes: number): boolean {
  return (
    Number.isInteger(minutes) &&
    minutes >= MIN_VALIDITY_MINUTES &&
    minutes <= MAX_VALIDITY_MINUTES
  );
}

/**
 * Creates classroom join codes and the protected verifier stored in
 * `ClassroomSession.joinCodeHash`. The plaintext code is never stored.
 *
 * The verifier is HMAC-SHA256 keyed with `JOIN_CODE_SECRET`. A short code
 * hashed without a key could be recovered from a database copy by trying
 * every code; the key prevents that. The result is deterministic, so a
 * student's code is found through the `classroom_session_join_code_idx`
 * index.
 *
 * TODO(D02): active-code uniqueness is unresolved, so there is no unique
 * index. Callers that store a code check for an active classroom that
 * already uses it (see ClassroomCodeService).
 */
@Injectable()
export class JoinCodeService {
  private readonly secret: string;
  private readonly defaultValidityMinutes: number;

  constructor(config: ConfigService) {
    const secret = config.get<string>('JOIN_CODE_SECRET');
    if (!secret || secret.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `JOIN_CODE_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters`,
      );
    }
    this.secret = secret;

    const configured = config.get<string | number>(
      'JOIN_CODE_VALIDITY_MINUTES',
    );
    const validity =
      configured === undefined ? DEFAULT_VALIDITY_MINUTES : Number(configured);
    if (!isValidValidity(validity)) {
      throw new Error(
        `JOIN_CODE_VALIDITY_MINUTES must be a whole number from ${MIN_VALIDITY_MINUTES} to ${MAX_VALIDITY_MINUTES}`,
      );
    }
    this.defaultValidityMinutes = validity;
  }

  /**
   * A new code with its verifier and expiry. `validityMinutes` is the period
   * the teacher chose; without it the configured default applies.
   * Throws RangeError for a period outside 1 to 1440 whole minutes.
   */
  issue(
    now: Date,
    validityMinutes: number = this.defaultValidityMinutes,
  ): IssuedJoinCode {
    if (!isValidValidity(validityMinutes)) {
      throw new RangeError(
        `Join code validity must be a whole number of minutes from ${MIN_VALIDITY_MINUTES} to ${MAX_VALIDITY_MINUTES}`,
      );
    }
    const code = this.generate();
    return {
      code,
      hash: this.hashNormalized(code.replace('-', '')),
      expiresAt: new Date(now.getTime() + validityMinutes * 60_000),
    };
  }

  /** A new random code for display, such as `K7Q-42M`. */
  generate(): string {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += ALPHABET[randomInt(ALPHABET.length)];
    }
    return `${code.slice(0, GROUP_LENGTH)}-${code.slice(GROUP_LENGTH)}`;
  }

  /**
   * The canonical form of what a student typed (`K7Q42M`), or null when it
   * cannot be a join code. Case, spaces and separators are ignored.
   */
  normalize(input: string): string | null {
    const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return CODE_PATTERN.test(compact) ? compact : null;
  }

  /**
   * The verifier for `ClassroomSession.joinCodeHash`, or null when the input
   * cannot be a join code. Treat null the same as an unknown code.
   */
  hash(input: string): string | null {
    const code = this.normalize(input);
    return code === null ? null : this.hashNormalized(code);
  }

  private hashNormalized(code: string): string {
    return createHmac('sha256', this.secret).update(code).digest('hex');
  }
}
