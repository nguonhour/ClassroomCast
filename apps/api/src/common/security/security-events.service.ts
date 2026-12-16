import { Injectable, Logger } from '@nestjs/common';

export type SecurityEvent =
  | { event: 'auth.login.failed' }
  | { event: 'auth.login.rate_limited' }
  | { event: 'auth.refresh.reuse_detected' }
  | {
      event: 'auth.session.revoked';
      method: 'refresh' | 'access' | 'session_management';
    }
  | {
      event: 'security.jwt.rejected';
      reason:
        | 'invalid_issuer'
        | 'invalid_audience'
        | 'invalid_algorithm'
        | 'invalid_token_purpose';
    }
  | {
      event: 'security.request_origin.rejected';
      reason: 'missing_origin' | 'untrusted_origin' | 'unsafe_fetch_site';
    };

@Injectable()
export class SecurityEventsService {
  private readonly logger = new Logger('SecurityEvent');

  record(event: SecurityEvent): void {
    this.logger.warn(
      JSON.stringify({
        occurredAt: new Date().toISOString(),
        ...event,
      }),
    );
  }
}
