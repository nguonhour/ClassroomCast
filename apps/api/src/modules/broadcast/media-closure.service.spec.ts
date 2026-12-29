import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../../common/database/prisma.service';
import type { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';
import { MediaClosureService } from './media-closure.service';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TEACHER_ID = '33333333-3333-4333-8333-333333333333';
const OPERATION_ROW_ID = '77777777-7777-4777-8777-777777777777';

const TEACHER = { userId: TEACHER_ID, fullName: 'Dev Teacher' };
const NOW = new Date('2026-12-10T10:00:00.000Z');

describe('MediaClosureService', () => {
  let tx: {
    broadcastSession: { updateMany: jest.Mock };
    participant: { updateMany: jest.Mock };
    mediaGrant: { updateMany: jest.Mock };
    classroomSession: { updateMany: jest.Mock };
    classOperation: { create: jest.Mock; findFirst: jest.Mock };
    auditEvent: { create: jest.Mock };
    policyLease: { count: jest.Mock };
    $queryRaw: jest.Mock;
  };
  let prisma: {
    classroomSession: { findUnique: jest.Mock };
    classOperation: { findUnique: jest.Mock; findFirst: jest.Mock };
    broadcastSession: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let livekitRooms: { terminateRoom: jest.Mock };
  let service: MediaClosureService;

  beforeEach(() => {
    tx = {
      broadcastSession: { updateMany: jest.fn() },
      participant: { updateMany: jest.fn() },
      mediaGrant: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      classroomSession: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      classOperation: {
        create: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      auditEvent: { create: jest.fn() },
      policyLease: { count: jest.fn().mockResolvedValue(0) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    prisma = {
      classroomSession: { findUnique: jest.fn() },
      classOperation: {
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      broadcastSession: { findMany: jest.fn() },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    livekitRooms = {
      terminateRoom: jest.fn(),
    };
    service = new MediaClosureService(
      prisma as unknown as PrismaService,
      livekitRooms as unknown as LiveKitRoomService,
    );
  });

  it('marks ENDING, terminates all LiveKit rooms, disconnects participants, stops broadcasts, and marks ENDED when verified', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
      endedAt: null,
    });
    prisma.classOperation.findUnique.mockResolvedValue(null);
    prisma.broadcastSession.findMany.mockResolvedValue([
      { id: 'b1', sfuRoomReference: 'room-custom-1' },
    ]);
    livekitRooms.terminateRoom.mockResolvedValue({ status: 'terminated' });
    tx.broadcastSession.updateMany.mockResolvedValue({ count: 1 });
    tx.participant.updateMany.mockResolvedValue({ count: 42 });
    tx.classOperation.create.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-close-1',
      action: 'CLOSE_CLASSROOM_MEDIA',
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });
    tx.auditEvent.create.mockResolvedValue({});

    const result = await service.closeClassroomMedia({
      classroomSessionId: CLASSROOM_ID,
      teacher: TEACHER,
      operationId: 'op-close-1',
      now: NOW,
    });

    expect(tx.classroomSession.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: CLASSROOM_ID, classroomState: { in: ['CREATED', 'OPEN'] } },
      data: { classroomState: 'ENDING' },
    });
    expect(livekitRooms.terminateRoom).toHaveBeenCalledTimes(2);
    expect(livekitRooms.terminateRoom).toHaveBeenCalledWith({
      roomName: 'room-custom-1',
    });
    expect(livekitRooms.terminateRoom).toHaveBeenCalledWith({
      roomName: `classroom-${CLASSROOM_ID}`,
    });
    expect(tx.participant.updateMany).toHaveBeenCalledWith({
      where: {
        classroomSessionId: CLASSROOM_ID,
        connectionState: 'CONNECTED',
      },
      data: {
        connectionState: 'DISCONNECTED',
        lastSeenAt: NOW,
      },
    });
    expect(tx.classroomSession.updateMany).toHaveBeenCalledWith({
      where: { id: CLASSROOM_ID, classroomState: 'ENDING' },
      data: { classroomState: 'ENDED', endedAt: NOW },
    });
    expect(result).toEqual({
      classroomSessionId: CLASSROOM_ID,
      classroomState: 'ENDED',
      endedAt: NOW.toISOString(),
      mediaClosureStatus: 'CONFIRMED',
      terminatedBroadcastCount: 1,
      disconnectedParticipantCount: 42,
      rooms: [
        { roomName: 'room-custom-1', status: 'terminated' },
        { roomName: `classroom-${CLASSROOM_ID}`, status: 'terminated' },
      ],
      operation: {
        id: OPERATION_ROW_ID,
        operationId: 'op-close-1',
        action: 'CLOSE_CLASSROOM_MEDIA',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: null,
        completedAt: NOW.toISOString(),
      },
      idempotentReplay: false,
    });
  });

  it('closes media but keeps the class ENDING while a policy lease is still active', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
      endedAt: null,
    });
    prisma.classOperation.findUnique.mockResolvedValue(null);
    prisma.broadcastSession.findMany.mockResolvedValue([]);
    livekitRooms.terminateRoom.mockResolvedValue({ status: 'terminated' });
    tx.broadcastSession.updateMany.mockResolvedValue({ count: 0 });
    tx.participant.updateMany.mockResolvedValue({ count: 3 });
    tx.policyLease.count.mockResolvedValue(1);
    tx.classOperation.create.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-close-lease',
      action: 'CLOSE_CLASSROOM_MEDIA',
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });
    tx.auditEvent.create.mockResolvedValue({});

    const result = await service.closeClassroomMedia({
      classroomSessionId: CLASSROOM_ID,
      teacher: TEACHER,
      operationId: 'op-close-lease',
      now: NOW,
    });

    expect(tx.classroomSession.updateMany).toHaveBeenLastCalledWith({
      where: { id: CLASSROOM_ID, classroomState: 'ENDING' },
      data: { classroomState: 'ENDING' },
    });
    expect(tx.participant.updateMany).toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'END_CLASSROOM' }) as object,
      }),
    );
    expect(result).toMatchObject({
      classroomState: 'ENDING',
      endedAt: null,
      mediaClosureStatus: 'CONFIRMED',
    });
  });

  it('keeps classroom ENDING and records UNRESOLVED when LiveKit termination fails', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
      endedAt: null,
    });
    prisma.classOperation.findUnique.mockResolvedValue(null);
    prisma.broadcastSession.findMany.mockResolvedValue([]);
    livekitRooms.terminateRoom.mockResolvedValue({
      status: 'unresolved',
      reason: 'ECONNREFUSED',
    });
    tx.broadcastSession.updateMany.mockResolvedValue({ count: 0 });
    tx.classOperation.create.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-close-fail',
      action: 'CLOSE_CLASSROOM_MEDIA',
      progressState: 'FAILED',
      resultState: 'UNRESOLVED',
      requestedVersion: null,
      completedAt: NOW,
    });

    const result = await service.closeClassroomMedia({
      classroomSessionId: CLASSROOM_ID,
      teacher: TEACHER,
      operationId: 'op-close-fail',
      now: NOW,
    });

    expect(tx.classroomSession.updateMany).toHaveBeenCalledWith({
      where: { id: CLASSROOM_ID, classroomState: 'ENDING' },
      data: { classroomState: 'ENDING' },
    });
    expect(tx.participant.updateMany).not.toHaveBeenCalled();
    expect(result.classroomState).toBe('ENDING');
    expect(result.endedAt).toBeNull();
    expect(result.mediaClosureStatus).toBe('UNRESOLVED');
    expect(result.rooms).toEqual([
      {
        roomName: `classroom-${CLASSROOM_ID}`,
        status: 'unresolved',
        reason: 'ECONNREFUSED',
      },
    ]);
  });

  it('allows safe retry from ENDING once LiveKit confirms room termination', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'ENDING',
      endedAt: null,
    });
    prisma.classOperation.findUnique.mockResolvedValue(null);
    prisma.broadcastSession.findMany.mockResolvedValue([]);
    livekitRooms.terminateRoom.mockResolvedValue({ status: 'terminated' });
    tx.broadcastSession.updateMany.mockResolvedValue({ count: 1 });
    tx.participant.updateMany.mockResolvedValue({ count: 5 });
    tx.classOperation.create.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-close-retry',
      action: 'CLOSE_CLASSROOM_MEDIA',
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });

    const result = await service.closeClassroomMedia({
      classroomSessionId: CLASSROOM_ID,
      teacher: TEACHER,
      operationId: 'op-close-retry',
      now: NOW,
    });

    expect(tx.classroomSession.updateMany).toHaveBeenCalledTimes(1);
    expect(result.classroomState).toBe('ENDED');
    expect(result.mediaClosureStatus).toBe('CONFIRMED');
  });

  it('returns idempotentReplay true when same operationId is retried', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'ENDED',
      endedAt: NOW,
    });
    prisma.classOperation.findUnique.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-close-1',
      action: 'CLOSE_CLASSROOM_MEDIA',
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });

    const result = await service.closeClassroomMedia({
      classroomSessionId: CLASSROOM_ID,
      teacher: TEACHER,
      operationId: 'op-close-1',
      now: NOW,
    });

    expect(result.idempotentReplay).toBe(true);
    expect(result.classroomState).toBe('ENDED');
    expect(result.mediaClosureStatus).toBe('CONFIRMED');
    expect(livekitRooms.terminateRoom).not.toHaveBeenCalled();
  });

  it('rejects operationId reused for a different action with 409', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
      endedAt: null,
    });
    prisma.classOperation.findUnique.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-start-1',
      action: 'START_BROADCAST',
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });

    await expect(
      service.closeClassroomMedia({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-start-1',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects already ENDED classroom with a new operationId (409)', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'ENDED',
      endedAt: NOW,
    });
    prisma.classOperation.findUnique.mockResolvedValue(null);

    await expect(
      service.closeClassroomMedia({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-close-new',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects cross-teacher access (403), unknown classroom (404), and blank operationId (400)', async () => {
    await expect(
      service.closeClassroomMedia({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: '   ',
      }),
    ).rejects.toThrow(BadRequestException);

    prisma.classroomSession.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.closeClassroomMedia({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-1',
      }),
    ).rejects.toThrow(NotFoundException);

    prisma.classroomSession.findUnique.mockResolvedValueOnce({
      id: CLASSROOM_ID,
      teacherId: OTHER_TEACHER_ID,
      classroomState: 'OPEN',
      endedAt: null,
    });
    await expect(
      service.closeClassroomMedia({
        classroomSessionId: CLASSROOM_ID,
        teacher: TEACHER,
        operationId: 'op-2',
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});
