import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TokenVerifier } from 'livekit-server-sdk';
import type { PrismaService } from '../../prisma.service';
import { LiveKitTokenService } from './livekit-token.service';
import { MediaTokenService } from './media-token.service';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TEACHER_ID = '33333333-3333-4333-8333-333333333333';

const LIVEKIT_ENV = {
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'replace-with-a-local-development-secret-32chars',
};

describe('MediaTokenService', () => {
  let prisma: { classroomSession: { findUnique: jest.Mock } };
  let livekitTokens: LiveKitTokenService;
  let service: MediaTokenService;

  beforeEach(() => {
    prisma = {
      classroomSession: {
        findUnique: jest.fn(),
      },
    };
    livekitTokens = new LiveKitTokenService(new ConfigService(LIVEKIT_ENV));
    service = new MediaTokenService(
      prisma as unknown as PrismaService,
      livekitTokens,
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

    const result = await service.issueTeacherPublishToken({
      classroomSessionId: CLASSROOM_ID,
      teacher: { userId: TEACHER_ID, fullName: 'Dev Teacher' },
    });

    expect(result.roomName).toBe(`classroom-${CLASSROOM_ID}`);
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
});
