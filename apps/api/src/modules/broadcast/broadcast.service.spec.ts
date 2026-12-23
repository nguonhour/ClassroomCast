import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../../common/database/prisma.service';
import { BroadcastService } from './broadcast.service';
import type { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';
import type { RealtimeServer } from '../realtime/realtime.server';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const BROADCAST_ID = '44444444-4444-4444-8444-444444444444';
const OPERATION_ROW_ID = '77777777-7777-4777-8777-777777777777';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TEACHER_ID = '33333333-3333-4333-8333-333333333333';

const TEACHER = { userId: TEACHER_ID, fullName: 'Dev Teacher' };
const NOW = new Date('2026-12-09T08:00:00.000Z');

describe('BroadcastService', () => {
  let tx: {
    $queryRaw: jest.Mock;
    broadcastSession: {
      findFirst: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
    };
    classOperation: { create: jest.Mock };
    auditEvent: { create: jest.Mock };
  };
  let prisma: {
    classroomSession: { findUnique: jest.Mock };
    classOperation: { findUnique: jest.Mock };
    broadcastSession: { findUnique: jest.Mock; findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  let livekitRooms: {
    verifyTeacherPublication: jest.Mock;
    verifyTeacherStopped: jest.Mock;
    revokeParticipant: jest.Mock;
  };
  let realtime: { notifyBroadcastState: jest.Mock };
  let service: BroadcastService;

  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: CLASSROOM_ID }]),
      broadcastSession: {
        findFirst: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
      },
      classOperation: { create: jest.fn() },
      auditEvent: { create: jest.fn() },
    };
    prisma = {
      classroomSession: { findUnique: jest.fn() },
      classOperation: { findUnique: jest.fn() },
      broadcastSession: { findUnique: jest.fn(), findFirst: jest.fn() },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    livekitRooms = {
      verifyTeacherPublication: jest.fn(),
      verifyTeacherStopped: jest.fn(),
      revokeParticipant: jest.fn(),
    };
    realtime = {
      notifyBroadcastState: jest.fn().mockResolvedValue(undefined),
    };
    service = new BroadcastService(
      prisma as unknown as PrismaService,
      livekitRooms as unknown as LiveKitRoomService,
      realtime as unknown as RealtimeServer,
    );
  });

  describe('getBroadcastStatus', () => {
    it('returns the active broadcast for the owning teacher', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        broadcasts: [
          {
            id: BROADCAST_ID,
            classroomSessionId: CLASSROOM_ID,
            sfuRoomReference: `classroom-${CLASSROOM_ID}`,
            publicationReference: 'track-1',
            broadcastState: 'BROADCASTING',
            publicationVersion: 1,
            startedAt: NOW,
            endedAt: null,
          },
        ],
      });

      const result = await service.getBroadcastStatus({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
      });

      expect(result).toEqual({
        classroomSessionId: CLASSROOM_ID,
        broadcast: {
          id: BROADCAST_ID,
          classroomSessionId: CLASSROOM_ID,
          sfuRoomReference: `classroom-${CLASSROOM_ID}`,
          publicationReference: 'track-1',
          broadcastState: 'BROADCASTING',
          publicationVersion: 1,
          startedAt: NOW.toISOString(),
          endedAt: null,
        },
      });
    });

    it('returns null broadcast when none is active', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        broadcasts: [],
      });

      await expect(
        service.getBroadcastStatus({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
        }),
      ).resolves.toEqual({
        classroomSessionId: CLASSROOM_ID,
        broadcast: null,
      });
    });

    it('throws 404 when classroom does not exist', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue(null);

      await expect(
        service.getBroadcastStatus({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws 403 when another teacher requests broadcast status', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: OTHER_TEACHER_ID,
        broadcasts: [],
      });

      await expect(
        service.getBroadcastStatus({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('verifyBroadcastPublication', () => {
    it('returns not_found without calling LiveKit when no broadcast is active', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        broadcasts: [],
      });

      await expect(
        service.verifyBroadcastPublication({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
        }),
      ).resolves.toEqual({
        classroomSessionId: CLASSROOM_ID,
        broadcastId: null,
        roomName: null,
        sfuStatus: 'not_found',
      });
      expect(livekitRooms.verifyTeacherPublication).not.toHaveBeenCalled();
    });

    it('returns confirmed when LiveKit reports an active screen-share track', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        broadcasts: [
          {
            id: BROADCAST_ID,
            classroomSessionId: CLASSROOM_ID,
            sfuRoomReference: `classroom-${CLASSROOM_ID}`,
            publicationReference: 'TR_SCREEN_1',
            broadcastState: 'BROADCASTING',
            publicationVersion: 1,
            startedAt: NOW,
            endedAt: null,
          },
        ],
      });
      livekitRooms.verifyTeacherPublication.mockResolvedValue({
        status: 'confirmed',
        trackSid: 'TR_SCREEN_1',
        trackCount: 2,
      });

      await expect(
        service.verifyBroadcastPublication({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
        }),
      ).resolves.toEqual({
        classroomSessionId: CLASSROOM_ID,
        broadcastId: BROADCAST_ID,
        roomName: `classroom-${CLASSROOM_ID}`,
        sfuStatus: 'confirmed',
        trackSid: 'TR_SCREEN_1',
        trackCount: 2,
      });
    });

    it('returns unreachable truthfully when LiveKit cannot be reached', async () => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        broadcasts: [
          {
            id: BROADCAST_ID,
            classroomSessionId: CLASSROOM_ID,
            sfuRoomReference: `classroom-${CLASSROOM_ID}`,
            publicationReference: null,
            broadcastState: 'BROADCASTING',
            publicationVersion: 1,
            startedAt: NOW,
            endedAt: null,
          },
        ],
      });
      livekitRooms.verifyTeacherPublication.mockResolvedValue({
        status: 'unreachable',
        reason: 'ECONNREFUSED',
      });

      await expect(
        service.verifyBroadcastPublication({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
        }),
      ).resolves.toEqual({
        classroomSessionId: CLASSROOM_ID,
        broadcastId: BROADCAST_ID,
        roomName: `classroom-${CLASSROOM_ID}`,
        sfuStatus: 'unreachable',
        reason: 'ECONNREFUSED',
      });
    });
  });

  describe('applyAction', () => {
    beforeEach(() => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        classroomState: 'OPEN',
      });
      prisma.classOperation.findUnique.mockResolvedValue(null);
    });

    it('starts a new broadcast, records ClassOperation and AuditEvent', async () => {
      tx.broadcastSession.findFirst.mockResolvedValue(null);
      tx.broadcastSession.create.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: 'pub-1',
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        startedAt: NOW,
        endedAt: null,
      });
      tx.classOperation.create.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-start-1',
        action: 'START_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: null,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });
      tx.auditEvent.create.mockResolvedValue({});

      const result = await service.applyAction({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-start-1',
        action: 'START_BROADCAST',
        publicationReference: 'pub-1',
        now: NOW,
      });

      expect(result.idempotentReplay).toBe(false);
      expect(result.broadcast).toMatchObject({
        id: BROADCAST_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        endedAt: null,
      });
      expect(result.operation).toMatchObject({
        operationId: 'op-start-1',
        action: 'START_BROADCAST',
        resultState: 'CONFIRMED',
      });
      const operationCreateCall = tx.classOperation.create.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(operationCreateCall[0].data).toMatchObject({
        classroomSessionId: CLASSROOM_ID,
        participantId: null,
        broadcastSessionId: BROADCAST_ID,
        operationId: 'op-start-1',
      });

      const auditCreateCall = tx.auditEvent.create.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(auditCreateCall[0].data).toMatchObject({
        actorKind: 'USER',
        actorUserId: TEACHER_ID,
        action: 'START_BROADCAST',
        outcome: 'CONFIRMED',
        classroomSessionId: CLASSROOM_ID,
        operationId: 'op-start-1',
      });
    });

    it('rejects START_BROADCAST with 409 when a broadcast is already active', async () => {
      tx.broadcastSession.findFirst.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: null,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        startedAt: NOW,
        endedAt: null,
      });

      await expect(
        service.applyAction({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
          operationId: 'op-start-2',
          action: 'START_BROADCAST',
          now: NOW,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('pauses a live broadcast and increments publicationVersion', async () => {
      tx.broadcastSession.findFirst.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: null,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        startedAt: NOW,
        endedAt: null,
      });
      tx.broadcastSession.updateMany.mockResolvedValue({ count: 1 });
      tx.classOperation.create.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-pause-1',
        action: 'PAUSE_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: 1,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      const result = await service.applyAction({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-pause-1',
        action: 'PAUSE_BROADCAST',
        expectedVersion: 1,
        now: NOW,
      });

      expect(result.broadcast.broadcastState).toBe('PAUSED');
      expect(result.broadcast.publicationVersion).toBe(2);
      expect(result.broadcast.endedAt).toBeNull();
    });

    it('resumes a paused broadcast and increments publicationVersion', async () => {
      tx.broadcastSession.findFirst.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: null,
        broadcastState: 'PAUSED',
        publicationVersion: 2,
        startedAt: NOW,
        endedAt: null,
      });
      tx.broadcastSession.updateMany.mockResolvedValue({ count: 1 });
      tx.classOperation.create.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-resume-1',
        action: 'RESUME_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: 2,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      const result = await service.applyAction({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-resume-1',
        action: 'RESUME_BROADCAST',
        expectedVersion: 2,
        now: NOW,
      });

      expect(result.broadcast.broadcastState).toBe('BROADCASTING');
      expect(result.broadcast.publicationVersion).toBe(3);
    });

    it('stops a live broadcast after SFU revocation and verification confirm it ended', async () => {
      prisma.broadcastSession.findFirst.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: 'TR_SCREEN_1',
        broadcastState: 'BROADCASTING',
        publicationVersion: 3,
        startedAt: NOW,
        endedAt: null,
      });
      livekitRooms.revokeParticipant.mockResolvedValue({ status: 'revoked' });
      livekitRooms.verifyTeacherStopped.mockResolvedValue({
        status: 'stopped',
      });
      tx.broadcastSession.updateMany.mockResolvedValue({ count: 1 });
      tx.classOperation.create.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-stop-1',
        action: 'STOP_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: 3,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      const stopTime = new Date('2026-12-09T08:45:00.000Z');
      const result = await service.applyAction({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-stop-1',
        action: 'STOP_BROADCAST',
        expectedVersion: 3,
        now: stopTime,
      });

      expect(livekitRooms.revokeParticipant).toHaveBeenCalledWith({
        roomName: `classroom-${CLASSROOM_ID}`,
        participantIdentity: `teacher:${TEACHER_ID}`,
      });
      expect(livekitRooms.verifyTeacherStopped).toHaveBeenCalledWith({
        roomName: `classroom-${CLASSROOM_ID}`,
        participantIdentity: `teacher:${TEACHER_ID}`,
      });
      expect(result.broadcast.broadcastState).toBe('STOPPED');
      expect(result.broadcast.publicationVersion).toBe(4);
      expect(result.broadcast.endedAt).toBe(stopTime.toISOString());
      expect(result.operation.resultState).toBe('CONFIRMED');
      expect(realtime.notifyBroadcastState).toHaveBeenCalledWith({
        classroomSessionId: CLASSROOM_ID,
        broadcastId: BROADCAST_ID,
        state: 'STOPPED',
        publicationVersion: 4,
        occurredAt: stopTime.toISOString(),
      });
    });

    it('records UNRESOLVED and keeps endedAt null when LiveKit revocation fails', async () => {
      prisma.broadcastSession.findFirst.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: 'TR_SCREEN_1',
        broadcastState: 'BROADCASTING',
        publicationVersion: 3,
        startedAt: NOW,
        endedAt: null,
      });
      livekitRooms.revokeParticipant.mockResolvedValue({
        status: 'unresolved',
        reason: 'LiveKit unreachable',
      });
      tx.broadcastSession.updateMany.mockResolvedValue({ count: 1 });
      tx.classOperation.create.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-stop-fail',
        action: 'STOP_BROADCAST',
        progressState: 'FAILED',
        resultState: 'UNRESOLVED',
        requestedVersion: 3,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      const result = await service.stopBroadcast({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-stop-fail',
        expectedVersion: 3,
        now: NOW,
      });

      expect(livekitRooms.verifyTeacherStopped).not.toHaveBeenCalled();
      expect(result.broadcast.broadcastState).toBe('UNRESOLVED');
      expect(result.broadcast.publicationVersion).toBe(4);
      expect(result.broadcast.endedAt).toBeNull();
      expect(result.operation.resultState).toBe('UNRESOLVED');
      expect(realtime.notifyBroadcastState).toHaveBeenCalledWith({
        classroomSessionId: CLASSROOM_ID,
        broadcastId: BROADCAST_ID,
        state: 'FAILED',
        publicationVersion: 4,
        occurredAt: NOW.toISOString(),
      });
    });

    it('records UNRESOLVED when LiveKit still shows any teacher track active after revocation', async () => {
      prisma.broadcastSession.findFirst.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: 'TR_SCREEN_1',
        broadcastState: 'BROADCASTING',
        publicationVersion: 3,
        startedAt: NOW,
        endedAt: null,
      });
      livekitRooms.revokeParticipant.mockResolvedValue({ status: 'revoked' });
      livekitRooms.verifyTeacherStopped.mockResolvedValue({
        status: 'still_active',
        trackCount: 1,
        reason: 'Teacher still has 1 active track(s)',
      });
      tx.broadcastSession.updateMany.mockResolvedValue({ count: 1 });
      tx.classOperation.create.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-stop-still-live',
        action: 'STOP_BROADCAST',
        progressState: 'FAILED',
        resultState: 'UNRESOLVED',
        requestedVersion: 3,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      const result = await service.stopBroadcast({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-stop-still-live',
        expectedVersion: 3,
        now: NOW,
      });

      expect(result.broadcast.broadcastState).toBe('UNRESOLVED');
      expect(result.broadcast.endedAt).toBeNull();
      expect(result.operation.resultState).toBe('UNRESOLVED');
    });

    it('allows safe retry of stopBroadcast from UNRESOLVED once LiveKit confirms termination', async () => {
      prisma.broadcastSession.findFirst.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: 'TR_SCREEN_1',
        broadcastState: 'UNRESOLVED',
        publicationVersion: 4,
        startedAt: NOW,
        endedAt: null,
      });
      livekitRooms.revokeParticipant.mockResolvedValue({ status: 'revoked' });
      livekitRooms.verifyTeacherStopped.mockResolvedValue({
        status: 'stopped',
      });
      tx.broadcastSession.updateMany.mockResolvedValue({ count: 1 });
      tx.classOperation.create.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-stop-retry',
        action: 'STOP_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: 4,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      const retryTime = new Date('2026-12-09T08:46:00.000Z');
      const result = await service.stopBroadcast({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-stop-retry',
        expectedVersion: 4,
        now: retryTime,
      });

      expect(result.broadcast.broadcastState).toBe('STOPPED');
      expect(result.broadcast.publicationVersion).toBe(5);
      expect(result.broadcast.endedAt).toBe(retryTime.toISOString());
      expect(result.operation.resultState).toBe('CONFIRMED');
    });

    it('rejects stale expectedVersion with 409 before calling LiveKit', async () => {
      prisma.broadcastSession.findFirst.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: null,
        broadcastState: 'BROADCASTING',
        publicationVersion: 3,
        startedAt: NOW,
        endedAt: null,
      });

      await expect(
        service.applyAction({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
          operationId: 'op-stale-1',
          action: 'STOP_BROADCAST',
          expectedVersion: 1,
          now: NOW,
        }),
      ).rejects.toThrow(ConflictException);
      expect(livekitRooms.revokeParticipant).not.toHaveBeenCalled();
    });

    it('returns idempotentReplay true when same operationId and action are retried', async () => {
      prisma.classOperation.findUnique.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-start-1',
        action: 'START_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: null,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });
      prisma.broadcastSession.findUnique.mockResolvedValue({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: null,
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        startedAt: NOW,
        endedAt: null,
      });

      const result = await service.applyAction({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-start-1',
        action: 'START_BROADCAST',
        now: NOW,
      });

      expect(result.idempotentReplay).toBe(true);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects operationId reused for a different action with 409', async () => {
      prisma.classOperation.findUnique.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-reused',
        action: 'START_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: null,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      await expect(
        service.applyAction({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
          operationId: 'op-reused',
          action: 'STOP_BROADCAST',
          now: NOW,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects cross-teacher access with 403 and closed classes with 409', async () => {
      prisma.classroomSession.findUnique.mockResolvedValueOnce({
        id: CLASSROOM_ID,
        teacherId: OTHER_TEACHER_ID,
        classroomState: 'OPEN',
      });

      await expect(
        service.applyAction({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
          operationId: 'op-1',
          action: 'START_BROADCAST',
        }),
      ).rejects.toThrow(ForbiddenException);

      prisma.classroomSession.findUnique.mockResolvedValueOnce({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        classroomState: 'ENDED',
      });

      await expect(
        service.applyAction({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
          operationId: 'op-2',
          action: 'START_BROADCAST',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects empty operationId or non-positive expectedVersion with 400', async () => {
      await expect(
        service.applyAction({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
          operationId: '   ',
          action: 'START_BROADCAST',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.applyAction({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
          operationId: 'op-1',
          action: 'PAUSE_BROADCAST',
          expectedVersion: 0,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('emits LIVE, PAUSED, and LIVE broadcast events on start, pause, and resume transitions (T16.52)', async () => {
      tx.broadcastSession.findFirst.mockResolvedValueOnce(null);
      tx.broadcastSession.create.mockResolvedValueOnce({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: 'TR_SCREEN_1',
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        startedAt: NOW,
        endedAt: null,
      });
      tx.classOperation.create.mockResolvedValueOnce({
        id: OPERATION_ROW_ID,
        operationId: 'op-start-ev',
        action: 'START_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: null,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      await service.applyAction({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-start-ev',
        action: 'START_BROADCAST',
        publicationReference: 'TR_SCREEN_1',
        now: NOW,
      });

      expect(realtime.notifyBroadcastState).toHaveBeenLastCalledWith({
        classroomSessionId: CLASSROOM_ID,
        broadcastId: BROADCAST_ID,
        state: 'LIVE',
        publicationVersion: 1,
        occurredAt: NOW.toISOString(),
      });

      tx.broadcastSession.findFirst.mockResolvedValueOnce({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: 'TR_SCREEN_1',
        broadcastState: 'BROADCASTING',
        publicationVersion: 1,
        startedAt: NOW,
        endedAt: null,
      });
      tx.broadcastSession.updateMany.mockResolvedValueOnce({ count: 1 });
      tx.classOperation.create.mockResolvedValueOnce({
        id: OPERATION_ROW_ID,
        operationId: 'op-pause-ev',
        action: 'PAUSE_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: 1,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      await service.applyAction({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-pause-ev',
        action: 'PAUSE_BROADCAST',
        expectedVersion: 1,
        now: NOW,
      });

      expect(realtime.notifyBroadcastState).toHaveBeenLastCalledWith({
        classroomSessionId: CLASSROOM_ID,
        broadcastId: BROADCAST_ID,
        state: 'PAUSED',
        publicationVersion: 2,
        occurredAt: NOW.toISOString(),
      });

      tx.broadcastSession.findFirst.mockResolvedValueOnce({
        id: BROADCAST_ID,
        classroomSessionId: CLASSROOM_ID,
        sfuRoomReference: `classroom-${CLASSROOM_ID}`,
        publicationReference: 'TR_SCREEN_1',
        broadcastState: 'PAUSED',
        publicationVersion: 2,
        startedAt: NOW,
        endedAt: null,
      });
      tx.broadcastSession.updateMany.mockResolvedValueOnce({ count: 1 });
      tx.classOperation.create.mockResolvedValueOnce({
        id: OPERATION_ROW_ID,
        operationId: 'op-resume-ev',
        action: 'RESUME_BROADCAST',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: 2,
        completedAt: NOW,
        broadcastSessionId: BROADCAST_ID,
      });

      await service.applyAction({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-resume-ev',
        action: 'RESUME_BROADCAST',
        expectedVersion: 2,
        now: NOW,
      });

      expect(realtime.notifyBroadcastState).toHaveBeenLastCalledWith({
        classroomSessionId: CLASSROOM_ID,
        broadcastId: BROADCAST_ID,
        state: 'LIVE',
        publicationVersion: 3,
        occurredAt: NOW.toISOString(),
      });
    });

    it('rejects PAUSE_BROADCAST when classroom entered ENDING under lock', async () => {
      tx.$queryRaw.mockResolvedValueOnce([]);

      await expect(
        service.applyAction({
          classroomSessionId: CLASSROOM_ID,
          teacher: TEACHER,
          operationId: 'op-pause-ending',
          action: 'PAUSE_BROADCAST',
          expectedVersion: 1,
          now: NOW,
        }),
      ).rejects.toThrow(ConflictException);
      expect(realtime.notifyBroadcastState).not.toHaveBeenCalled();
    });
  });
});
