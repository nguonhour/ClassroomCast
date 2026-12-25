import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TokenVerifier } from 'livekit-server-sdk';
import type { PrismaService } from '../../common/database/prisma.service';
import { LiveKitTokenService } from '../../adapters/livekit/livekit-token.service';
import { MediaTokenService } from './media-token.service';
import type { RealtimeServer } from '../realtime/realtime.server';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TEACHER_ID = '33333333-3333-4333-8333-333333333333';

const LIVEKIT_ENV = {
  LIVEKIT_URL: 'ws://localhost:7880',
  // Set here so a value in the developer's .env cannot leak in.
  LIVEKIT_PUBLIC_URL: '',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'replace-with-a-local-development-secret-32chars',
};

describe('MediaTokenService', () => {
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    classroomSession: { findUnique: jest.Mock };
    participant: { findFirst: jest.Mock };
    mediaGrant: { create: jest.Mock };
  };
  let livekitTokens: LiveKitTokenService;
  let realtime: { notifyBroadcastState: jest.Mock };
  let service: MediaTokenService;

  beforeEach(() => {
    prisma = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn((work: (tx: typeof prisma) => unknown) =>
        work(prisma),
      ),
      classroomSession: {
        findUnique: jest.fn(),
      },
      participant: {
        findFirst: jest.fn(),
      },
      mediaGrant: {
        create: jest.fn(),
      },
    };
    livekitTokens = new LiveKitTokenService(new ConfigService(LIVEKIT_ENV));
    realtime = {
      notifyBroadcastState: jest.fn().mockResolvedValue(undefined),
    };
    service = new MediaTokenService(
      prisma as unknown as PrismaService,
      livekitTokens,
      realtime as unknown as RealtimeServer,
    );
  });

  it('issues a publish token bound to the active BroadcastSession sfuRoomReference', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
      broadcasts: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          sfuRoomReference: 'room-cs101-live',
        },
      ],
    });

    const now = new Date('2026-12-08T08:00:00.000Z');
    const result = await service.issueTeacherPublishToken({
      classroomSessionId: CLASSROOM_ID,
      teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
      now,
    });

    expect(result).toMatchObject({
      livekitUrl: 'ws://localhost:7880',
      roomName: 'room-cs101-live',
      participantIdentity: `teacher:${TEACHER_ID}`,
      role: 'publisher',
      expiresAt: '2026-12-08T08:10:00.000Z',
    });

    const verifier = new TokenVerifier(
      LIVEKIT_ENV.LIVEKIT_API_KEY,
      LIVEKIT_ENV.LIVEKIT_API_SECRET,
    );
    const claims = await verifier.verify(result.token);
    expect(claims.video?.room).toBe('room-cs101-live');
    expect(claims.video?.canPublish).toBe(true);
    expect(claims.video?.canPublishSources).toEqual([
      'screen_share',
      'screen_share_audio',
      'microphone',
    ]);
  });

  it('derives classroom-<id> room name when no active BroadcastSession exists yet', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'CREATED',
      broadcasts: [],
    });

    const now = new Date('2026-12-08T08:00:00.000Z');
    const result = await service.issueTeacherPublishToken({
      classroomSessionId: CLASSROOM_ID,
      teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
      now,
    });

    expect(result.roomName).toBe(`classroom-${CLASSROOM_ID}`);
    expect(realtime.notifyBroadcastState).toHaveBeenCalledWith({
      classroomSessionId: CLASSROOM_ID,
      broadcastId: null,
      state: 'STARTING',
      publicationVersion: null,
      occurredAt: now.toISOString(),
    });
  });

  it('throws 404 when the classroom does not exist', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue(null);

    await expect(
      service.issueTeacherPublishToken({
        classroomSessionId: CLASSROOM_ID,
        teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws 403 when a different teacher tries to publish to another teacher classroom', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: OTHER_TEACHER_ID,
      classroomState: 'OPEN',
      broadcasts: [],
    });

    await expect(
      service.issueTeacherPublishToken({
        classroomSessionId: CLASSROOM_ID,
        teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it.each(['ENDING', 'ENDED'])(
    'throws 409 when the classroom state is %s',
    async (classroomState) => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        classroomState,
        broadcasts: [],
      });

      await expect(
        service.issueTeacherPublishToken({
          classroomSessionId: CLASSROOM_ID,
          teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
        }),
      ).rejects.toThrow(ConflictException);
    },
  );

  describe('issueStudentSubscribeToken', () => {
    const PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';
    const OTHER_CLASSROOM_ID = '66666666-6666-4666-8666-666666666666';

    it('issues a subscribe-only LiveKit token bound to the active BroadcastSession room', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        classroomState: 'OPEN',
        broadcasts: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            sfuRoomReference: 'room-cs101-live',
          },
        ],
      });
      prisma.participant.findFirst.mockResolvedValue({
        admissionState: 'ADMITTED',
      });
      prisma.mediaGrant.create.mockResolvedValue({});

      const now = new Date('2026-12-08T08:00:00.000Z');
      const result = await service.issueStudentSubscribeToken({
        classroomSessionId: CLASSROOM_ID,
        participant: {
          participantId: PARTICIPANT_ID,
          classroomSessionId: CLASSROOM_ID,
          displayName: 'Student A',
        },
        now,
      });

      expect(result).toMatchObject({
        livekitUrl: 'ws://localhost:7880',
        roomName: 'room-cs101-live',
        participantIdentity: `student:${PARTICIPANT_ID}`,
        role: 'subscriber',
        expiresAt: '2026-12-08T08:05:00.000Z',
      });
      expect(prisma.mediaGrant.create).toHaveBeenCalledWith({
        data: {
          classroomSessionId: CLASSROOM_ID,
          broadcastSessionId: '44444444-4444-4444-8444-444444444444',
          participantId: PARTICIPANT_ID,
          teacherId: null,
          permission: 'SUBSCRIBE',
          sfuIdentity: `student:${PARTICIPANT_ID}`,
          issuedAt: now,
          expiresAt: new Date('2026-12-08T08:05:00.000Z'),
        },
      });

      const verifier = new TokenVerifier(
        LIVEKIT_ENV.LIVEKIT_API_KEY,
        LIVEKIT_ENV.LIVEKIT_API_SECRET,
      );
      const claims = await verifier.verify(result.token);
      expect(claims.video?.room).toBe('room-cs101-live');
      expect(claims.video?.roomJoin).toBe(true);
      expect(claims.video?.canPublish).toBe(false);
      expect(claims.video?.canSubscribe).toBe(true);
      expect(claims.video?.canPublishData).toBe(false);
    });

    it('throws 403 when participant belongs to a different classroom', async () => {
      await expect(
        service.issueStudentSubscribeToken({
          classroomSessionId: CLASSROOM_ID,
          participant: {
            participantId: PARTICIPANT_ID,
            classroomSessionId: OTHER_CLASSROOM_ID,
            displayName: 'Student A',
          },
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws 404 when the classroom does not exist', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue(null);

      await expect(
        service.issueStudentSubscribeToken({
          classroomSessionId: CLASSROOM_ID,
          participant: {
            participantId: PARTICIPANT_ID,
            classroomSessionId: CLASSROOM_ID,
            displayName: 'Student A',
          },
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it.each(['CREATED', 'ENDING', 'ENDED'])(
      'throws 409 when classroom state is %s',
      async (classroomState) => {
        prisma.classroomSession.findUnique.mockResolvedValue({
          id: CLASSROOM_ID,
          classroomState,
          broadcasts: [
            {
              id: '44444444-4444-4444-8444-444444444444',
              sfuRoomReference: 'room-cs101-live',
            },
          ],
        });

        await expect(
          service.issueStudentSubscribeToken({
            classroomSessionId: CLASSROOM_ID,
            participant: {
              participantId: PARTICIPANT_ID,
              classroomSessionId: CLASSROOM_ID,
              displayName: 'Student A',
            },
          }),
        ).rejects.toThrow(ConflictException);
      },
    );

    it('throws 409 when there is no active BroadcastSession in an OPEN classroom', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        classroomState: 'OPEN',
        broadcasts: [],
      });

      await expect(
        service.issueStudentSubscribeToken({
          classroomSessionId: CLASSROOM_ID,
          participant: {
            participantId: PARTICIPANT_ID,
            classroomSessionId: CLASSROOM_ID,
            displayName: 'Student A',
          },
        }),
      ).rejects.toThrow(ConflictException);
    });

    it.each(['REMOVED', 'BLOCKED', 'REJECTED', 'PENDING'])(
      'throws 403 when participant admissionState changed concurrently to %s',
      async (admissionState) => {
        prisma.classroomSession.findUnique.mockResolvedValue({
          id: CLASSROOM_ID,
          classroomState: 'OPEN',
          broadcasts: [
            {
              id: '44444444-4444-4444-8444-444444444444',
              sfuRoomReference: 'room-cs101-live',
            },
          ],
        });
        prisma.participant.findFirst.mockResolvedValue({ admissionState });

        await expect(
          service.issueStudentSubscribeToken({
            classroomSessionId: CLASSROOM_ID,
            participant: {
              participantId: PARTICIPANT_ID,
              classroomSessionId: CLASSROOM_ID,
              displayName: 'Student A',
            },
          }),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.mediaGrant.create).not.toHaveBeenCalled();
      },
    );
  });
});
