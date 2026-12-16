import { createHmac } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { SecurityEventsService } from '../../common/security/security-events.service';
import { ParticipantSessionService } from './participant-session.service';
import {
  PARTICIPANT_JWT_AUDIENCE,
  PARTICIPANT_JWT_ISSUER,
  PARTICIPANT_SESSION_TOKEN_PURPOSE,
} from '../../common/security/jwt-security';

describe('ParticipantSessionService token purpose isolation', () => {
  const rootSecret = 'participant-session-test-root-secret-32chars';
  const jwt = new JwtService({ secret: rootSecret });
  const securityEvents = new SecurityEventsService();
  const service = new ParticipantSessionService(
    jwt,
    new ConfigService({ STAFF_JWT_SECRET: rootSecret }),
    securityEvents,
  );

  it('accepts participant tokens and rejects staff-key or wrong-purpose tokens', () => {
    const claims = {
      participantId: 'participant-id',
      classroomSessionId: 'classroom-id',
    };
    const issued = service.issue(claims);
    expect(service.verify(issued.token)).toEqual(claims);

    const staffSignedToken = jwt.sign(
      {
        sub: claims.participantId,
        cid: claims.classroomSessionId,
        token_use: PARTICIPANT_SESSION_TOKEN_PURPOSE,
      },
      {
        algorithm: 'HS256',
        issuer: PARTICIPANT_JWT_ISSUER,
        audience: PARTICIPANT_JWT_AUDIENCE,
        expiresIn: '5m',
      },
    );
    expect(service.verify(staffSignedToken)).toBeNull();

    const participantKey = createHmac('sha256', rootSecret)
      .update('classroomcast:participant-session')
      .digest('base64url');
    const wrongPurposeToken = jwt.sign(
      {
        sub: claims.participantId,
        cid: claims.classroomSessionId,
        token_use: 'staff_access',
      },
      {
        secret: participantKey,
        algorithm: 'HS256',
        issuer: PARTICIPANT_JWT_ISSUER,
        audience: PARTICIPANT_JWT_AUDIENCE,
        expiresIn: '5m',
      },
    );
    const record = jest
      .spyOn(securityEvents, 'record')
      .mockImplementation(() => undefined);
    try {
      expect(service.verify(wrongPurposeToken)).toBeNull();
      expect(record).toHaveBeenCalledWith({
        event: 'security.jwt.rejected',
        reason: 'invalid_token_purpose',
      });
    } finally {
      record.mockRestore();
    }
  });
});
