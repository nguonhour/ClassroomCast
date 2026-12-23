import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { RoomServiceClient } from 'livekit-server-sdk';
import { LiveKitRoomService } from '../../../src/adapters/livekit/livekit-room.service';
import { LiveKitTokenService } from '../../../src/adapters/livekit/livekit-token.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { BroadcastService } from '../../../src/modules/broadcast/broadcast.service';
import { MediaTokenService } from '../../../src/modules/broadcast/media-token.service';
import { ParticipantMediaRevocationService } from '../../../src/modules/broadcast/participant-media-revocation.service';
import { StudentStreamService } from '../../../src/modules/broadcast/student-stream.service';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { ClassroomFixtures } from '../../fixtures/classroom-fixtures';

function toHttpLiveKitUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  if (url.protocol === 'wss:') {
    url.protocol = 'https:';
  } else if (url.protocol === 'ws:') {
    url.protocol = 'http:';
  }
  return url.toString().replace(/\/+$/, '');
}

// Integration test against local Docker PostgreSQL + LiveKit
// (`docker compose ... up -d` and `pnpm db:migrate:deploy` required).
// Covers T16.06 (revoke viewing grants), T16.07 (terminate participant media),
// and T16.08 (verify termination or mark UNRESOLVED + safe retry).
describe('Participant media revocation (database + LiveKit)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let config: ConfigService;
  let roomClient: RoomServiceClient;
  let broadcastService: BroadcastService;
  let mediaTokens: MediaTokenService;
  let studentStreams: StudentStreamService;
  let participantRevocation: ParticipantMediaRevocationService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;
  const createdRooms: string[] = [];

  const teacher = () => ({
    userId: teacherId,
    fullName: 'Revocation test teacher',
  });

  const now = new Date('2026-12-17T10:00:00.000Z');

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      providers: [
        PrismaService,
        JoinCodeService,
        LiveKitTokenService,
        LiveKitRoomService,
        MediaTokenService,
        BroadcastService,
        StudentStreamService,
        ParticipantMediaRevocationService,
      ],
    }).compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    config = moduleRef.get(ConfigService);
    broadcastService = moduleRef.get(BroadcastService);
    mediaTokens = moduleRef.get(MediaTokenService);
    studentStreams = moduleRef.get(StudentStreamService);
    participantRevocation = moduleRef.get(ParticipantMediaRevocationService);

    roomClient = new RoomServiceClient(
      toHttpLiveKitUrl(config.getOrThrow<string>('LIVEKIT_URL')),
      config.getOrThrow<string>('LIVEKIT_API_KEY'),
      config.getOrThrow<string>('LIVEKIT_API_SECRET'),
    );

    fixtures = new ClassroomFixtures(prisma, moduleRef.get(JoinCodeService));
    teacherId = await fixtures.createTeacher();
  });

  afterAll(async () => {
    if (roomClient) {
      for (const roomName of createdRooms) {
        await roomClient.deleteRoom(roomName).catch(() => undefined);
      }
    }
    await fixtures?.cleanup();
    await moduleRef?.close();
  });

  async function createAdmittedStudent(
    classroomSessionId: string,
    displayName: string,
  ) {
    const participant = await prisma.participant.create({
      data: {
        classroomSessionId,
        identityReference: randomUUID(),
        displayName,
        admissionState: 'ADMITTED',
        connectionState: 'DISCONNECTED',
        requestedAt: now,
        admittedAt: now,
      },
      select: { id: true },
    });

    return {
      participantId: participant.id,
      classroomSessionId,
      displayName,
    };
  }

  it('revokes viewing grants, verifies LiveKit absence for a removed participant, and leaves the broadcast and other viewers intact', async () => {
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: now,
      state: 'OPEN',
    });
    const student1 = await createAdmittedStudent(classroom.id, 'Removed Guest');
    const student2 = await createAdmittedStudent(classroom.id, 'Active Guest');

    const started = await broadcastService.applyAction({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      operationId: `op-start-${randomUUID()}`,
      action: 'START_BROADCAST',
      publicationReference: 'TR_SCREEN_REVOCATION',
      now,
    });
    const roomName = started.broadcast.sfuRoomReference;
    await roomClient.createRoom({ name: roomName });
    createdRooms.push(roomName);

    // Both students connect and obtain subscribe tokens (creating MediaGrant rows).
    await studentStreams.connect({
      classroomSessionId: classroom.id,
      participant: student1,
      now,
    });
    await mediaTokens.issueStudentSubscribeToken({
      classroomSessionId: classroom.id,
      participant: student1,
      now,
    });
    await studentStreams.connect({
      classroomSessionId: classroom.id,
      participant: student2,
      now,
    });

    const grantsBefore = await prisma.mediaGrant.findMany({
      where: {
        classroomSessionId: classroom.id,
        participantId: student1.participantId,
      },
    });
    expect(grantsBefore).toHaveLength(2);
    expect(grantsBefore.every((g) => g.revokedAt === null)).toBe(true);

    // Cannot revoke media while participant is still ADMITTED.
    await expect(
      participantRevocation.revokeParticipantMedia({
        classroomSessionId: classroom.id,
        participantId: student1.participantId,
        teacher: teacher(),
        operationId: `op-premature-${randomUUID()}`,
        now,
      }),
    ).rejects.toThrow(ConflictException);

    // Mark student1 REMOVED, then revoke viewing grants + terminate + verify.
    const removedAt = new Date(now.getTime() + 30_000);
    await prisma.participant.update({
      where: { id: student1.participantId },
      data: { admissionState: 'REMOVED', removedAt },
    });

    const revokeOpId = `op-revoke-${randomUUID()}`;
    const result = await participantRevocation.revokeParticipantMedia({
      classroomSessionId: classroom.id,
      participantId: student1.participantId,
      teacher: teacher(),
      operationId: revokeOpId,
      now: removedAt,
    });

    expect(result).toMatchObject({
      classroomSessionId: classroom.id,
      participantId: student1.participantId,
      admissionState: 'REMOVED',
      connectionState: 'DISCONNECTED',
      revokedGrantCount: 2,
      revocationStatus: 'CONFIRMED',
      idempotentReplay: false,
    });
    expect(result.rooms).toEqual([
      {
        roomName,
        participantIdentity: `student:${student1.participantId}`,
        status: 'terminated',
      },
    ]);

    // All student1 viewing grants are now marked revoked; student2 grants stay active.
    const student1GrantsAfter = await prisma.mediaGrant.findMany({
      where: {
        classroomSessionId: classroom.id,
        participantId: student1.participantId,
      },
    });
    expect(
      student1GrantsAfter.every(
        (g) => g.revokedAt?.getTime() === removedAt.getTime(),
      ),
    ).toBe(true);

    const student2GrantsAfter = await prisma.mediaGrant.findMany({
      where: {
        classroomSessionId: classroom.id,
        participantId: student2.participantId,
      },
    });
    expect(student2GrantsAfter).toHaveLength(1);
    expect(student2GrantsAfter[0].revokedAt).toBeNull();

    // Removed participant cannot request new subscribe tokens or reconnect.
    await expect(
      mediaTokens.issueStudentSubscribeToken({
        classroomSessionId: classroom.id,
        participant: student1,
        now: removedAt,
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      studentStreams.connect({
        classroomSessionId: classroom.id,
        participant: student1,
        now: removedAt,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Classroom, LiveKit room, broadcast, and other admitted student stay intact (F08).
    const activeRooms = await roomClient.listRooms([roomName]);
    expect(activeRooms.some((r) => r.name === roomName)).toBe(true);
    await expect(
      mediaTokens.issueStudentSubscribeToken({
        classroomSessionId: classroom.id,
        participant: student2,
        now: removedAt,
      }),
    ).resolves.toMatchObject({ role: 'subscriber', roomName });

    // ClassOperation + AuditEvent recorded with CONFIRMED and verifiedAt.
    const operation = await prisma.classOperation.findUniqueOrThrow({
      where: {
        classroomSessionId_operationId: {
          classroomSessionId: classroom.id,
          operationId: revokeOpId,
        },
      },
    });
    expect(operation).toMatchObject({
      participantId: student1.participantId,
      broadcastSessionId: null,
      action: 'REVOKE_PARTICIPANT_MEDIA',
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      verifiedAt: removedAt,
    });

    const audit = await prisma.auditEvent.findFirst({
      where: {
        classroomSessionId: classroom.id,
        operationId: revokeOpId,
        action: 'REVOKE_PARTICIPANT_MEDIA',
      },
    });
    expect(audit?.outcome).toBe('CONFIRMED');
  });

  it('revokes viewing grants immediately, records UNRESOLVED when LiveKit verification fails, and confirms on retry', async () => {
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: now,
      state: 'OPEN',
    });
    const blockedStudent = await createAdmittedStudent(
      classroom.id,
      'Blocked Guest',
    );

    const started = await broadcastService.applyAction({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      operationId: `op-start-block-${randomUUID()}`,
      action: 'START_BROADCAST',
      now,
    });
    const roomName = started.broadcast.sfuRoomReference;

    await studentStreams.connect({
      classroomSessionId: classroom.id,
      participant: blockedStudent,
      now,
    });

    const blockedAt = new Date(now.getTime() + 30_000);
    await prisma.participant.update({
      where: { id: blockedStudent.participantId },
      data: { admissionState: 'BLOCKED', blockedAt },
    });

    // Simulate LiveKit still reporting participant present during verification.
    const failingRooms = {
      revokeParticipant: jest.fn().mockResolvedValue({ status: 'revoked' }),
      verifyParticipantAbsent: jest.fn().mockResolvedValue({
        status: 'still_present',
        reason: `Participant student:${blockedStudent.participantId} is still present in room ${roomName}`,
      }),
    } as unknown as LiveKitRoomService;
    const failingRevocation = new ParticipantMediaRevocationService(
      prisma,
      failingRooms,
    );

    const failOpId = `op-block-fail-${randomUUID()}`;
    const firstAttempt = await failingRevocation.revokeParticipantMedia({
      classroomSessionId: classroom.id,
      participantId: blockedStudent.participantId,
      teacher: teacher(),
      operationId: failOpId,
      now: blockedAt,
    });

    expect(firstAttempt.revocationStatus).toBe('UNRESOLVED');
    expect(firstAttempt.revokedGrantCount).toBe(1);
    expect(firstAttempt.connectionState).toBe('CONNECTED');

    // Grants were revoked immediately even though SFU verification failed.
    await expect(
      mediaTokens.issueStudentSubscribeToken({
        classroomSessionId: classroom.id,
        participant: blockedStudent,
        now: blockedAt,
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      prisma.classOperation.findUniqueOrThrow({
        where: {
          classroomSessionId_operationId: {
            classroomSessionId: classroom.id,
            operationId: failOpId,
          },
        },
      }),
    ).resolves.toMatchObject({
      participantId: blockedStudent.participantId,
      progressState: 'FAILED',
      resultState: 'UNRESOLVED',
      verifiedAt: null,
    });

    // Retry once LiveKit confirms participant is absent -> CONFIRMED + DISCONNECTED.
    const retryAt = new Date(now.getTime() + 60_000);
    const recovered = await participantRevocation.revokeParticipantMedia({
      classroomSessionId: classroom.id,
      participantId: blockedStudent.participantId,
      teacher: teacher(),
      operationId: `op-block-retry-${randomUUID()}`,
      now: retryAt,
    });

    expect(recovered.revocationStatus).toBe('CONFIRMED');
    expect(recovered.connectionState).toBe('DISCONNECTED');
    expect(recovered.admissionState).toBe('BLOCKED');
    expect(recovered.revokedGrantCount).toBe(0);
  });
});
