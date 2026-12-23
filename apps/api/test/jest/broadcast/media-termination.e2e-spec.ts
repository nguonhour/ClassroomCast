import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { RoomServiceClient, TokenVerifier } from 'livekit-server-sdk';
import { JoinCodeService } from '../../../src/modules/classroom/join-code.service';
import { BroadcastService } from '../../../src/modules/broadcast/broadcast.service';
import { LiveKitRoomService } from '../../../src/adapters/livekit/livekit-room.service';
import { LiveKitTokenService } from '../../../src/adapters/livekit/livekit-token.service';
import { MediaClosureService } from '../../../src/modules/broadcast/media-closure.service';
import { MediaTokenService } from '../../../src/modules/broadcast/media-token.service';
import { StudentStreamService } from '../../../src/modules/broadcast/student-stream.service';
import { PrismaService } from '../../../src/common/database/prisma.service';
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
// Every row created hangs off throwaway teachers/scopes and is removed in afterAll.
describe('Verify media termination at closure (database + LiveKit)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let config: ConfigService;
  let roomClient: RoomServiceClient;
  let tokenVerifier: TokenVerifier;
  let broadcastService: BroadcastService;
  let mediaTokens: MediaTokenService;
  let studentStreams: StudentStreamService;
  let mediaClosure: MediaClosureService;
  let fixtures: ClassroomFixtures;
  let teacherId: string;

  const teacher = () => ({
    userId: teacherId,
    fullName: 'Classroom test teacher',
  });

  const now = new Date('2026-12-10T10:00:00.000Z');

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
        MediaClosureService,
      ],
    }).compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    config = moduleRef.get(ConfigService);
    broadcastService = moduleRef.get(BroadcastService);
    mediaTokens = moduleRef.get(MediaTokenService);
    studentStreams = moduleRef.get(StudentStreamService);
    mediaClosure = moduleRef.get(MediaClosureService);

    const livekitUrl = config.getOrThrow<string>('LIVEKIT_URL');
    const apiKey = config.getOrThrow<string>('LIVEKIT_API_KEY');
    const apiSecret = config.getOrThrow<string>('LIVEKIT_API_SECRET');

    roomClient = new RoomServiceClient(
      toHttpLiveKitUrl(livekitUrl),
      apiKey,
      apiSecret,
    );
    tokenVerifier = new TokenVerifier(apiKey, apiSecret);

    fixtures = new ClassroomFixtures(prisma, moduleRef.get(JoinCodeService));
    teacherId = await fixtures.createTeacher();
  });

  afterAll(async () => {
    // Delete child records in FK order before ClassroomFixtures removes
    // participants, classrooms, scopes, and users (ON DELETE RESTRICT).
    const whereClassroom = { classroomSession: { teacherId } };
    await prisma.auditEvent.deleteMany({ where: whereClassroom });
    await prisma.mediaGrant.deleteMany({ where: whereClassroom });
    await prisma.classOperation.deleteMany({ where: whereClassroom });
    await prisma.broadcastSession.deleteMany({ where: whereClassroom });
    await fixtures.cleanup();
    await moduleRef.close();
  });

  async function createAdmittedStudent(
    classroomSessionId: string,
    displayName: string,
  ): Promise<{
    participantId: string;
    classroomSessionId: string;
    displayName: string;
  }> {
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

  it('terminates the live LiveKit room, stops broadcast & student connections, and blocks all future tokens after closure', async () => {
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: now,
      state: 'OPEN',
    });
    const student1 = await createAdmittedStudent(classroom.id, 'Student One');
    const student2 = await createAdmittedStudent(classroom.id, 'Student Two');

    // 1. Start broadcast and create the real LiveKit room on Docker LiveKit.
    const started = await broadcastService.applyAction({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      operationId: `op-start-${randomUUID()}`,
      action: 'START_BROADCAST',
      publicationReference: 'TR_SCREEN_E2E',
      now,
    });
    const roomName = started.broadcast.sfuRoomReference;
    await roomClient.createRoom({ name: roomName });

    const roomsBefore = await roomClient.listRooms([roomName]);
    expect(roomsBefore.some((r) => r.name === roomName)).toBe(true);

    // 2. Confirm teacher publish token and both student stream connections work while live.
    const publishToken = await mediaTokens.issueTeacherPublishToken({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      now,
    });
    const publishClaims = await tokenVerifier.verify(publishToken.token);
    expect(publishClaims.video?.room).toBe(roomName);
    expect(publishClaims.video?.canPublish).toBe(true);

    const conn1 = await studentStreams.connect({
      classroomSessionId: classroom.id,
      participant: student1,
      now,
    });
    const conn2 = await studentStreams.connect({
      classroomSessionId: classroom.id,
      participant: student2,
      now,
    });
    const subClaims1 = await tokenVerifier.verify(conn1.token);
    expect(subClaims1.video?.canPublish).toBe(false);
    expect(subClaims1.video?.canSubscribe).toBe(true);
    expect(conn2.connectionState).toBe('CONNECTED');

    // 3. Close classroom media (F13).
    const closeOpId = `op-close-${randomUUID()}`;
    const closedAt = new Date(now.getTime() + 60_000);
    const closure = await mediaClosure.closeClassroomMedia({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      operationId: closeOpId,
      now: closedAt,
    });

    expect(closure).toMatchObject({
      classroomSessionId: classroom.id,
      classroomState: 'ENDED',
      endedAt: closedAt.toISOString(),
      mediaClosureStatus: 'CONFIRMED',
      terminatedBroadcastCount: 1,
      disconnectedParticipantCount: 2,
      idempotentReplay: false,
    });
    expect(closure.rooms).toEqual([{ roomName, status: 'terminated' }]);

    // 4. Verify the room is truly gone on LiveKit.
    const roomsAfter = await roomClient.listRooms([roomName]);
    expect(roomsAfter.some((r) => r.name === roomName)).toBe(false);

    // 5. Verify PostgreSQL state preserves history (D24) while marking everything closed.
    const storedClass = await prisma.classroomSession.findUniqueOrThrow({
      where: { id: classroom.id },
    });
    expect(storedClass.classroomState).toBe('ENDED');
    expect(storedClass.endedAt).toEqual(closedAt);

    const storedBroadcast = await prisma.broadcastSession.findUniqueOrThrow({
      where: { id: started.broadcast.id },
    });
    expect(storedBroadcast.broadcastState).toBe('STOPPED');
    expect(storedBroadcast.endedAt).toEqual(closedAt);

    const storedParticipants = await prisma.participant.findMany({
      where: { classroomSessionId: classroom.id },
    });
    expect(storedParticipants).toHaveLength(2);
    for (const participant of storedParticipants) {
      expect(participant.connectionState).toBe('DISCONNECTED');
      // Historical admissionState is preserved (never deleted or overwritten).
      expect(participant.admissionState).toBe('ADMITTED');
    }

    const closeOp = await prisma.classOperation.findUniqueOrThrow({
      where: {
        classroomSessionId_operationId: {
          classroomSessionId: classroom.id,
          operationId: closeOpId,
        },
      },
    });
    expect(closeOp.resultState).toBe('CONFIRMED');
    expect(closeOp.participantId).toBeNull();
    expect(closeOp.broadcastSessionId).toBeNull();

    const audit = await prisma.auditEvent.findFirst({
      where: {
        classroomSessionId: classroom.id,
        operationId: closeOpId,
        action: 'CLOSE_CLASSROOM_MEDIA',
      },
    });
    expect(audit?.outcome).toBe('CONFIRMED');

    // 6. Verify ALL future publish/subscribe/connect/broadcast actions are rejected.
    await expect(
      mediaTokens.issueTeacherPublishToken({
        classroomSessionId: classroom.id,
        teacher: teacher(),
      }),
    ).rejects.toThrow(ConflictException);

    await expect(
      mediaTokens.issueStudentSubscribeToken({
        classroomSessionId: classroom.id,
        participant: student1,
      }),
    ).rejects.toThrow(ConflictException);

    await expect(
      studentStreams.connect({
        classroomSessionId: classroom.id,
        participant: student1,
      }),
    ).rejects.toThrow(ConflictException);

    await expect(
      broadcastService.applyAction({
        classroomSessionId: classroom.id,
        teacher: teacher(),
        operationId: `op-restart-${randomUUID()}`,
        action: 'START_BROADCAST',
      }),
    ).rejects.toThrow(ConflictException);

    await expect(
      broadcastService.verifyBroadcastPublication({
        classroomSessionId: classroom.id,
        teacher: teacher(),
      }),
    ).resolves.toMatchObject({
      broadcastId: null,
      sfuStatus: 'not_found',
    });

    // 7. Replaying the same close operationId is safely idempotent.
    const replay = await mediaClosure.closeClassroomMedia({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      operationId: closeOpId,
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.classroomState).toBe('ENDED');
    expect(replay.mediaClosureStatus).toBe('CONFIRMED');
  });

  it('blocks all future tokens immediately when SFU termination is UNRESOLVED and recovers on retry', async () => {
    const classroom = await fixtures.createClassroom({
      teacherId,
      issuedAt: now,
      state: 'OPEN',
    });
    const student = await createAdmittedStudent(classroom.id, 'Student Retry');

    const started = await broadcastService.applyAction({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      operationId: `op-start-retry-${randomUUID()}`,
      action: 'START_BROADCAST',
      now,
    });

    // Simulate a temporary LiveKit outage during first closure attempt.
    const failingRooms = {
      terminateRoom: jest.fn().mockResolvedValue({
        status: 'unresolved',
        reason: 'Simulated LiveKit outage',
      }),
    } as unknown as LiveKitRoomService;
    const failingClosure = new MediaClosureService(prisma, failingRooms);

    const failureOperationId = `op-close-fail-${randomUUID()}`;
    const firstAttempt = await failingClosure.closeClassroomMedia({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      operationId: failureOperationId,
      now,
    });

    expect(firstAttempt.classroomState).toBe('ENDING');
    expect(firstAttempt.endedAt).toBeNull();
    expect(firstAttempt.mediaClosureStatus).toBe('UNRESOLVED');
    await expect(
      prisma.classroomSession.findUniqueOrThrow({
        where: { id: classroom.id },
      }),
    ).resolves.toMatchObject({
      classroomState: 'ENDING',
      endedAt: null,
    });
    await expect(
      prisma.classOperation.findUniqueOrThrow({
        where: {
          classroomSessionId_operationId: {
            classroomSessionId: classroom.id,
            operationId: failureOperationId,
          },
        },
      }),
    ).resolves.toMatchObject({
      action: 'CLOSE_CLASSROOM_MEDIA',
      progressState: 'FAILED',
      resultState: 'UNRESOLVED',
      verifiedAt: null,
    });
    await expect(
      prisma.broadcastSession.findUniqueOrThrow({
        where: { id: started.broadcast.id },
      }),
    ).resolves.toMatchObject({
      broadcastState: 'UNRESOLVED',
      endedAt: null,
    });

    // Even while ENDING (UNRESOLVED), no new tokens or connections can be issued.
    await expect(
      mediaTokens.issueTeacherPublishToken({
        classroomSessionId: classroom.id,
        teacher: teacher(),
      }),
    ).rejects.toThrow(ConflictException);

    await expect(
      mediaTokens.issueStudentSubscribeToken({
        classroomSessionId: classroom.id,
        participant: student,
      }),
    ).rejects.toThrow(ConflictException);

    await expect(
      studentStreams.connect({
        classroomSessionId: classroom.id,
        participant: student,
      }),
    ).rejects.toThrow(ConflictException);

    // Retry once LiveKit is reachable -> recovers cleanly to ENDED + CONFIRMED.
    const recoveryTime = new Date(now.getTime() + 120_000);
    const recoveredRooms = {
      terminateRoom: jest.fn().mockResolvedValue({ status: 'terminated' }),
    } as unknown as LiveKitRoomService;
    const recoveredClosure = new MediaClosureService(prisma, recoveredRooms);
    const recovered = await recoveredClosure.closeClassroomMedia({
      classroomSessionId: classroom.id,
      teacher: teacher(),
      operationId: `op-close-recover-${randomUUID()}`,
      now: recoveryTime,
    });

    expect(recovered.classroomState).toBe('ENDED');
    expect(recovered.endedAt).toBe(recoveryTime.toISOString());
    expect(recovered.mediaClosureStatus).toBe('CONFIRMED');
    expect(recoveredRooms.terminateRoom).toHaveBeenCalledWith({
      roomName: `classroom-${classroom.id}`,
    });
    await expect(
      prisma.broadcastSession.findUniqueOrThrow({
        where: { id: started.broadcast.id },
      }),
    ).resolves.toMatchObject({
      broadcastState: 'STOPPED',
      endedAt: recoveryTime,
    });
  });
});
