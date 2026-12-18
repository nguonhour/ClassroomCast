import { ConfigService } from '@nestjs/config';
import { TokenVerifier } from 'livekit-server-sdk';
import { LiveKitTokenService } from './livekit-token.service';

const BASE_ENV = {
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'replace-with-a-local-development-secret-32chars',
};

function createService(
  env: Record<string, string> = BASE_ENV,
): LiveKitTokenService {
  return new LiveKitTokenService(new ConfigService(env));
}

describe('LiveKitTokenService', () => {
  describe('issueTeacherPublishToken', () => {
    it('mints a verifiable short-lived LiveKit token with screen and audio publish permissions', async () => {
      const service = createService();
      const now = new Date('2026-12-08T08:00:00.000Z');

      const issued = await service.issueTeacherPublishToken({
        roomName: 'classroom-abc',
        participantIdentity: 'teacher:user-1',
        participantName: 'Dev Teacher',
        now,
      });

      expect(issued.livekitUrl).toBe('ws://localhost:7880');
      expect(issued.roomName).toBe('classroom-abc');
      expect(issued.participantIdentity).toBe('teacher:user-1');
      expect(issued.expiresAt).toEqual(new Date('2026-12-08T08:10:00.000Z'));

      const verifier = new TokenVerifier(
        BASE_ENV.LIVEKIT_API_KEY,
        BASE_ENV.LIVEKIT_API_SECRET,
      );
      const claims = await verifier.verify(issued.token);

      expect(claims.sub).toBe('teacher:user-1');
      expect(claims.name).toBe('Dev Teacher');
      expect(claims.video).toMatchObject({
        room: 'classroom-abc',
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: false,
      });
      expect(claims.video?.canPublishSources).toEqual([
        'screen_share',
        'screen_share_audio',
        'microphone',
      ]);
      expect(claims.video?.canPublishSources).not.toContain('camera');
      expect(claims.exp).toBeDefined();
      expect(claims.nbf).toBeDefined();
      expect((claims.exp ?? 0) - (claims.nbf ?? 0)).toBe(600);
    });

    it('uses LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS when configured', async () => {
      const service = createService({
        ...BASE_ENV,
        LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS: '300',
      });
      const now = new Date('2026-12-08T08:00:00.000Z');

      const issued = await service.issueTeacherPublishToken({
        roomName: 'classroom-abc',
        participantIdentity: 'teacher:user-1',
        now,
      });

      expect(issued.expiresAt).toEqual(new Date('2026-12-08T08:05:00.000Z'));
    });

    it('rejects empty roomName, empty participantIdentity, or out-of-range TTL', async () => {
      const service = createService();

      await expect(
        service.issueTeacherPublishToken({
          roomName: '   ',
          participantIdentity: 'teacher:user-1',
        }),
      ).rejects.toThrow(RangeError);

      await expect(
        service.issueTeacherPublishToken({
          roomName: 'classroom-abc',
          participantIdentity: '',
        }),
      ).rejects.toThrow(RangeError);

      await expect(
        service.issueTeacherPublishToken({
          roomName: 'classroom-abc',
          participantIdentity: 'teacher:user-1',
          ttlSeconds: 30,
        }),
      ).rejects.toThrow(RangeError);
    });
  });

  describe('issueStudentSubscribeToken', () => {
    it('mints a verifiable short-lived subscribe-only LiveKit token (canPublish: false)', async () => {
      const service = createService();
      const now = new Date('2026-12-08T08:00:00.000Z');

      const issued = await service.issueStudentSubscribeToken({
        roomName: 'room-cs101-live',
        participantIdentity: 'student:participant-1',
        participantName: 'Student A',
        now,
      });

      expect(issued.livekitUrl).toBe('ws://localhost:7880');
      expect(issued.roomName).toBe('room-cs101-live');
      expect(issued.participantIdentity).toBe('student:participant-1');
      expect(issued.expiresAt).toEqual(new Date('2026-12-08T08:05:00.000Z'));

      const verifier = new TokenVerifier(
        BASE_ENV.LIVEKIT_API_KEY,
        BASE_ENV.LIVEKIT_API_SECRET,
      );
      const claims = await verifier.verify(issued.token);

      expect(claims.sub).toBe('student:participant-1');
      expect(claims.name).toBe('Student A');
      expect(claims.video).toMatchObject({
        room: 'room-cs101-live',
        roomJoin: true,
        canPublish: false,
        canSubscribe: true,
        canPublishData: false,
      });
      expect(claims.video?.canPublishSources).toBeUndefined();
      expect((claims.exp ?? 0) - (claims.nbf ?? 0)).toBe(300);
    });

    it('uses LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS when configured', async () => {
      const service = createService({
        ...BASE_ENV,
        LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS: '180',
      });
      const now = new Date('2026-12-08T08:00:00.000Z');

      const issued = await service.issueStudentSubscribeToken({
        roomName: 'room-cs101-live',
        participantIdentity: 'student:participant-1',
        now,
      });

      expect(issued.expiresAt).toEqual(new Date('2026-12-08T08:03:00.000Z'));
    });

    it('rejects empty roomName, empty participantIdentity, or out-of-range TTL', async () => {
      const service = createService();

      await expect(
        service.issueStudentSubscribeToken({
          roomName: '',
          participantIdentity: 'student:participant-1',
        }),
      ).rejects.toThrow(RangeError);

      await expect(
        service.issueStudentSubscribeToken({
          roomName: 'room-cs101-live',
          participantIdentity: '   ',
        }),
      ).rejects.toThrow(RangeError);

      await expect(
        service.issueStudentSubscribeToken({
          roomName: 'room-cs101-live',
          participantIdentity: 'student:participant-1',
          ttlSeconds: 7200,
        }),
      ).rejects.toThrow(RangeError);
    });
  });

  describe('browser-facing LiveKit URL', () => {
    it('returns LIVEKIT_PUBLIC_URL in teacher and student grants when it is set', async () => {
      const service = createService({
        ...BASE_ENV,
        LIVEKIT_PUBLIC_URL: 'wss://192.0.2.10/livekit',
      });
      const now = new Date('2026-12-08T08:00:00.000Z');

      const teacher = await service.issueTeacherPublishToken({
        roomName: 'classroom-abc',
        participantIdentity: 'teacher:user-1',
        participantName: 'Dev Teacher',
        now,
      });
      const student = await service.issueStudentSubscribeToken({
        roomName: 'classroom-abc',
        participantIdentity: 'student:participant-1',
        participantName: 'Student A',
        now,
      });

      expect(teacher.livekitUrl).toBe('wss://192.0.2.10/livekit');
      expect(student.livekitUrl).toBe('wss://192.0.2.10/livekit');
    });

    it('falls back to LIVEKIT_URL when LIVEKIT_PUBLIC_URL is empty', async () => {
      const service = createService({ ...BASE_ENV, LIVEKIT_PUBLIC_URL: '' });

      const issued = await service.issueStudentSubscribeToken({
        roomName: 'classroom-abc',
        participantIdentity: 'student:participant-1',
        participantName: 'Student A',
        now: new Date('2026-12-08T08:00:00.000Z'),
      });

      expect(issued.livekitUrl).toBe('ws://localhost:7880');
    });
  });

  describe('configuration', () => {
    it('throws when required LiveKit env variables are missing', () => {
      expect(() => createService({})).toThrow(/LIVEKIT_URL/);
      expect(() =>
        createService({ LIVEKIT_URL: BASE_ENV.LIVEKIT_URL }),
      ).toThrow(/LIVEKIT_API_KEY/);
      expect(() =>
        createService({
          LIVEKIT_URL: BASE_ENV.LIVEKIT_URL,
          LIVEKIT_API_KEY: BASE_ENV.LIVEKIT_API_KEY,
        }),
      ).toThrow(/LIVEKIT_API_SECRET/);
    });

    it('throws when LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS is outside 60..3600', () => {
      expect(() =>
        createService({
          ...BASE_ENV,
          LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS: '10',
        }),
      ).toThrow(/LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS/);
      expect(() =>
        createService({
          ...BASE_ENV,
          LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS: '7200',
        }),
      ).toThrow(/LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS/);
    });

    it('throws when LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS is outside 60..3600', () => {
      expect(() =>
        createService({
          ...BASE_ENV,
          LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS: '15',
        }),
      ).toThrow(/LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS/);
      expect(() =>
        createService({
          ...BASE_ENV,
          LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS: '9000',
        }),
      ).toThrow(/LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS/);
    });
  });
});
