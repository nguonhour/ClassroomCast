import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TokenVerifier } from 'livekit-server-sdk';
import type { PrismaService } from '../../common/database/prisma.service';
import { LiveKitTokenService } from '../../adapters/livekit/livekit-token.service';
import { StudentStreamService } from './student-stream.service';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_CLASSROOM_ID = '66666666-6666-4666-8666-666666666666';
const PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';
const BROADCAST_ID = '44444444-4444-4444-8444-444444444444';

const LIVEKIT_ENV = {
  LIVEKIT_URL: 'ws://localhost:7880',
  // Set here so a value in the developer's .env cannot leak in.
  LIVEKIT_PUBLIC_URL: '',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'replace-with-a-local-development-secret-32chars',
};

const PARTICIPANT = {
  participantId: PARTICIPANT_ID,
  classroomSessionId: CLASSROOM_ID,
  displayName: 'Student A',
};

const NOW = new Date('2026-12-09T09:00:00.000Z');

describe('StudentStreamService', () => {
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    classroomSession: { findUnique: jest.Mock };
    participant: { updateMany: jest.Mock; findFirst: jest.Mock };
    mediaGrant: { create: jest.Mock };
  };
  let livekitTokens: LiveKitTokenService;
  let service: StudentStreamService;

  beforeEach(() => {
    prisma = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn((work: (tx: typeof prisma) => unknown) =>
        work(prisma),
      ),
      classroomSession: { findUnique: jest.fn() },
      participant: { updateMany: jest.fn(), findFirst: jest.fn() },
      mediaGrant: { create: jest.fn() },
    };
    livekitTokens = new LiveKitTokenService(new ConfigService(LIVEKIT_ENV));
    service = new StudentStreamService(
      prisma as unknown as PrismaService,
      livekitTokens,
    );
  });

  describe('connect', () => {
    it('marks participant CONNECTED and issues a subscribe-only LiveKit token for the active broadcast', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        classroomState: 'OPEN',
        broadcasts: [
          {
            id: BROADCAST_ID,
            sfuRoomReference: `classroom-${CLASSROOM_ID}`,
            broadcastState: 'BROADCASTING',
            publicationVersion: 2,
            startedAt: NOW,
          },
        ],
      });
      prisma.participant.updateMany.mockResolvedValue({ count: 1 });
      prisma.mediaGrant.create.mockResolvedValue({});

      const result = await service.connect({
        classroomSessionId: CLASSROOM_ID,
        participant: PARTICIPANT,
        now: NOW,
      });

      expect(result).toMatchObject({
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        livekitUrl: 'ws://localhost:7880',
        roomName: `classroom-${CLASSROOM_ID}`,
        participantIdentity: `student:${PARTICIPANT_ID}`,
        role: 'subscriber',
        connectionState: 'CONNECTED',
        lastSeenAt: NOW.toISOString(),
        expiresAt: '2026-12-09T09:05:00.000Z',
        broadcast: {
          id: BROADCAST_ID,
          broadcastState: 'BROADCASTING',
          publicationVersion: 2,
          startedAt: NOW.toISOString(),
        },
      });

      expect(prisma.participant.updateMany).toHaveBeenCalledWith({
        where: {
          id: PARTICIPANT_ID,
          classroomSessionId: CLASSROOM_ID,
          admissionState: 'ADMITTED',
        },
        data: {
          connectionState: 'CONNECTED',
          lastSeenAt: NOW,
        },
      });
      expect(prisma.mediaGrant.create).toHaveBeenCalledWith({
        data: {
          classroomSessionId: CLASSROOM_ID,
          broadcastSessionId: BROADCAST_ID,
          participantId: PARTICIPANT_ID,
          teacherId: null,
          permission: 'SUBSCRIBE',
          sfuIdentity: `student:${PARTICIPANT_ID}`,
          issuedAt: NOW,
          expiresAt: new Date('2026-12-09T09:05:00.000Z'),
        },
      });

      const verifier = new TokenVerifier(
        LIVEKIT_ENV.LIVEKIT_API_KEY,
        LIVEKIT_ENV.LIVEKIT_API_SECRET,
      );
      const claims = await verifier.verify(result.token);
      expect(claims.video?.room).toBe(`classroom-${CLASSROOM_ID}`);
      expect(claims.video?.roomJoin).toBe(true);
      expect(claims.video?.canPublish).toBe(false);
      expect(claims.video?.canSubscribe).toBe(true);
      expect(claims.video?.canPublishData).toBe(false);
    });

    it('throws 403 when participant was concurrently removed or blocked (updateMany count 0)', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        classroomState: 'OPEN',
        broadcasts: [
          {
            id: BROADCAST_ID,
            sfuRoomReference: `classroom-${CLASSROOM_ID}`,
            broadcastState: 'BROADCASTING',
            publicationVersion: 1,
            startedAt: NOW,
          },
        ],
      });
      prisma.participant.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.connect({
          classroomSessionId: CLASSROOM_ID,
          participant: PARTICIPANT,
          now: NOW,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws 403 when participant belongs to another classroom', async () => {
      await expect(
        service.connect({
          classroomSessionId: CLASSROOM_ID,
          participant: {
            ...PARTICIPANT,
            classroomSessionId: OTHER_CLASSROOM_ID,
          },
          now: NOW,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws 404 when classroom does not exist', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue(null);

      await expect(
        service.connect({
          classroomSessionId: CLASSROOM_ID,
          participant: PARTICIPANT,
          now: NOW,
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
              id: BROADCAST_ID,
              sfuRoomReference: `classroom-${CLASSROOM_ID}`,
              broadcastState: 'BROADCASTING',
              publicationVersion: 1,
              startedAt: NOW,
            },
          ],
        });

        await expect(
          service.connect({
            classroomSessionId: CLASSROOM_ID,
            participant: PARTICIPANT,
            now: NOW,
          }),
        ).rejects.toThrow(ConflictException);
      },
    );

    it('throws 409 when no active broadcast exists', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        classroomState: 'OPEN',
        broadcasts: [],
      });

      await expect(
        service.connect({
          classroomSessionId: CLASSROOM_ID,
          participant: PARTICIPANT,
          now: NOW,
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('disconnect', () => {
    it('marks connectionState DISCONNECTED while keeping admissionState ADMITTED', async () => {
      prisma.participant.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.disconnect({
        classroomSessionId: CLASSROOM_ID,
        participant: PARTICIPANT,
        now: NOW,
      });

      expect(result).toEqual({
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        admissionState: 'ADMITTED',
        connectionState: 'DISCONNECTED',
        lastSeenAt: NOW.toISOString(),
      });
      expect(prisma.participant.updateMany).toHaveBeenCalledWith({
        where: {
          id: PARTICIPANT_ID,
          classroomSessionId: CLASSROOM_ID,
          admissionState: 'ADMITTED',
        },
        data: {
          connectionState: 'DISCONNECTED',
          lastSeenAt: NOW,
        },
      });
    });

    it('throws 403 when participant is not admitted or belongs to another class', async () => {
      prisma.participant.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.disconnect({
          classroomSessionId: CLASSROOM_ID,
          participant: PARTICIPANT,
          now: NOW,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('getStatus', () => {
    it('returns only this admitted student status and active broadcast info', async () => {
      prisma.participant.findFirst.mockResolvedValue({
        id: PARTICIPANT_ID,
        admissionState: 'ADMITTED',
        connectionState: 'CONNECTED',
        lastSeenAt: NOW,
        classroomSession: {
          id: CLASSROOM_ID,
          classroomState: 'OPEN',
          broadcasts: [
            {
              id: BROADCAST_ID,
              sfuRoomReference: `classroom-${CLASSROOM_ID}`,
              broadcastState: 'BROADCASTING',
              publicationVersion: 1,
              startedAt: NOW,
            },
          ],
        },
      });

      await expect(
        service.getStatus({
          classroomSessionId: CLASSROOM_ID,
          participant: PARTICIPANT,
        }),
      ).resolves.toEqual({
        classroomSessionId: CLASSROOM_ID,
        classroomState: 'OPEN',
        participantId: PARTICIPANT_ID,
        admissionState: 'ADMITTED',
        connectionState: 'CONNECTED',
        lastSeenAt: NOW.toISOString(),
        broadcast: {
          id: BROADCAST_ID,
          broadcastState: 'BROADCASTING',
          publicationVersion: 1,
          startedAt: NOW.toISOString(),
        },
      });
    });

    it('returns null broadcast when teacher is not currently sharing', async () => {
      prisma.participant.findFirst.mockResolvedValue({
        id: PARTICIPANT_ID,
        admissionState: 'ADMITTED',
        connectionState: 'DISCONNECTED',
        lastSeenAt: null,
        classroomSession: {
          id: CLASSROOM_ID,
          classroomState: 'OPEN',
          broadcasts: [],
        },
      });

      await expect(
        service.getStatus({
          classroomSessionId: CLASSROOM_ID,
          participant: PARTICIPANT,
        }),
      ).resolves.toMatchObject({
        admissionState: 'ADMITTED',
        connectionState: 'DISCONNECTED',
        lastSeenAt: null,
        broadcast: null,
      });
    });

    it('throws 403 when participant is no longer ADMITTED', async () => {
      prisma.participant.findFirst.mockResolvedValue({
        id: PARTICIPANT_ID,
        admissionState: 'REMOVED',
        connectionState: 'DISCONNECTED',
        lastSeenAt: NOW,
        classroomSession: {
          id: CLASSROOM_ID,
          classroomState: 'OPEN',
          broadcasts: [],
        },
      });

      await expect(
        service.getStatus({
          classroomSessionId: CLASSROOM_ID,
          participant: PARTICIPANT,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
