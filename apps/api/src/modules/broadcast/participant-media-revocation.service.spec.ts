import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../../common/database/prisma.service';
import type { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';
import { ParticipantMediaRevocationService } from './participant-media-revocation.service';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TEACHER_ID = '33333333-3333-4333-8333-333333333333';
const PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_PARTICIPANT_ID = '66666666-6666-4666-8666-666666666666';
const OPERATION_ROW_ID = '77777777-7777-4777-8777-777777777777';

const TEACHER = { userId: TEACHER_ID, fullName: 'Dev Teacher' };
const NOW = new Date('2026-12-17T10:00:00.000Z');
const ISSUED_EARLIER = new Date('2026-12-17T09:55:00.000Z');

describe('ParticipantMediaRevocationService', () => {
  let tx: {
    $queryRaw: jest.Mock;
    participant: { findFirst: jest.Mock; updateMany: jest.Mock };
    mediaGrant: { findMany: jest.Mock; updateMany: jest.Mock };
    broadcastSession: { findMany: jest.Mock };
    classOperation: { create: jest.Mock };
    auditEvent: { create: jest.Mock };
  };
  let prisma: {
    classroomSession: { findUnique: jest.Mock };
    participant: { findFirst: jest.Mock };
    classOperation: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let livekitRooms: {
    revokeParticipant: jest.Mock;
    verifyParticipantAbsent: jest.Mock;
  };
  let service: ParticipantMediaRevocationService;

  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn(),
      participant: {
        findFirst: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      mediaGrant: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      broadcastSession: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      classOperation: { create: jest.fn() },
      auditEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      classroomSession: { findUnique: jest.fn() },
      participant: { findFirst: jest.fn() },
      classOperation: { findUnique: jest.fn() },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    livekitRooms = {
      revokeParticipant: jest.fn(),
      verifyParticipantAbsent: jest.fn(),
    };
    service = new ParticipantMediaRevocationService(
      prisma as unknown as PrismaService,
      livekitRooms as unknown as LiveKitRoomService,
    );
  });

  it('revokes viewing grants, kicks the participant from LiveKit, verifies absence, and marks CONFIRMED + DISCONNECTED', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
    });
    prisma.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      admissionState: 'REMOVED',
      connectionState: 'CONNECTED',
    });
    prisma.classOperation.findUnique.mockResolvedValue(null);
    tx.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      admissionState: 'REMOVED',
      connectionState: 'CONNECTED',
    });
    tx.mediaGrant.findMany.mockResolvedValue([
      {
        id: 'grant-1',
        sfuIdentity: `student:${PARTICIPANT_ID}`,
        issuedAt: ISSUED_EARLIER,
        broadcastSession: { sfuRoomReference: 'room-custom-1' },
      },
    ]);
    tx.mediaGrant.updateMany.mockResolvedValue({ count: 1 });
    tx.broadcastSession.findMany.mockResolvedValue([
      { sfuRoomReference: 'room-custom-1' },
    ]);
    livekitRooms.revokeParticipant.mockResolvedValue({ status: 'revoked' });
    livekitRooms.verifyParticipantAbsent.mockResolvedValue({
      status: 'absent',
    });
    tx.classOperation.create.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-revoke-1',
      action: 'REVOKE_PARTICIPANT_MEDIA',
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });

    const result = await service.revokeParticipantMedia({
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
      teacher: TEACHER,
      operationId: 'op-revoke-1',
      now: NOW,
    });

    expect(tx.mediaGrant.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['grant-1'] }, revokedAt: null },
      data: { revokedAt: NOW },
    });
    expect(livekitRooms.revokeParticipant).toHaveBeenCalledTimes(2);
    expect(livekitRooms.revokeParticipant).toHaveBeenCalledWith({
      roomName: 'room-custom-1',
      participantIdentity: `student:${PARTICIPANT_ID}`,
    });
    expect(livekitRooms.revokeParticipant).toHaveBeenCalledWith({
      roomName: `classroom-${CLASSROOM_ID}`,
      participantIdentity: `student:${PARTICIPANT_ID}`,
    });
    expect(livekitRooms.verifyParticipantAbsent).toHaveBeenCalledTimes(2);
    expect(tx.participant.updateMany).toHaveBeenCalledWith({
      where: {
        id: PARTICIPANT_ID,
        classroomSessionId: CLASSROOM_ID,
        admissionState: { in: ['REMOVED', 'BLOCKED'] },
      },
      data: {
        connectionState: 'DISCONNECTED',
        lastSeenAt: NOW,
      },
    });
    expect(tx.classOperation.create).toHaveBeenCalledWith({
      data: {
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        broadcastSessionId: null,
        operationId: 'op-revoke-1',
        action: 'REVOKE_PARTICIPANT_MEDIA',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: null,
        startedAt: NOW,
        completedAt: NOW,
        verifiedAt: NOW,
      },
      select: {
        id: true,
        operationId: true,
        action: true,
        progressState: true,
        resultState: true,
        requestedVersion: true,
        completedAt: true,
      },
    });
    expect(result).toEqual({
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
      admissionState: 'REMOVED',
      connectionState: 'DISCONNECTED',
      revokedGrantCount: 1,
      revocationStatus: 'CONFIRMED',
      rooms: [
        {
          roomName: 'room-custom-1',
          participantIdentity: `student:${PARTICIPANT_ID}`,
          status: 'terminated',
        },
        {
          roomName: `classroom-${CLASSROOM_ID}`,
          participantIdentity: `student:${PARTICIPANT_ID}`,
          status: 'terminated',
        },
      ],
      operation: {
        id: OPERATION_ROW_ID,
        operationId: 'op-revoke-1',
        action: 'REVOKE_PARTICIPANT_MEDIA',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        requestedVersion: null,
        completedAt: NOW.toISOString(),
      },
      idempotentReplay: false,
    });
  });

  it('supports BLOCKED participants and preserves admissionState BLOCKED', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
    });
    prisma.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      admissionState: 'BLOCKED',
      connectionState: 'CONNECTED',
    });
    prisma.classOperation.findUnique.mockResolvedValue(null);
    tx.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      admissionState: 'BLOCKED',
      connectionState: 'CONNECTED',
    });
    livekitRooms.revokeParticipant.mockResolvedValue({ status: 'revoked' });
    livekitRooms.verifyParticipantAbsent.mockResolvedValue({
      status: 'absent',
    });
    tx.classOperation.create.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-block-1',
      action: 'REVOKE_PARTICIPANT_MEDIA',
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });

    const result = await service.revokeParticipantMedia({
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
      teacher: TEACHER,
      operationId: 'op-block-1',
      now: NOW,
    });

    expect(result.admissionState).toBe('BLOCKED');
    expect(result.connectionState).toBe('DISCONNECTED');
    expect(result.revocationStatus).toBe('CONFIRMED');
  });

  it('marks UNRESOLVED and keeps connectionState unchanged when LiveKit removeParticipant fails', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
    });
    prisma.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      admissionState: 'REMOVED',
      connectionState: 'CONNECTED',
    });
    prisma.classOperation.findUnique.mockResolvedValue(null);
    tx.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      admissionState: 'REMOVED',
      connectionState: 'CONNECTED',
    });
    livekitRooms.revokeParticipant.mockResolvedValue({
      status: 'unresolved',
      reason: 'ECONNREFUSED',
    });
    tx.classOperation.create.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-revoke-fail',
      action: 'REVOKE_PARTICIPANT_MEDIA',
      progressState: 'FAILED',
      resultState: 'UNRESOLVED',
      requestedVersion: null,
      completedAt: NOW,
    });

    const result = await service.revokeParticipantMedia({
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
      teacher: TEACHER,
      operationId: 'op-revoke-fail',
      now: NOW,
    });

    expect(livekitRooms.verifyParticipantAbsent).not.toHaveBeenCalled();
    expect(tx.participant.updateMany).not.toHaveBeenCalled();
    expect(result.revocationStatus).toBe('UNRESOLVED');
    expect(result.connectionState).toBe('CONNECTED');
    expect(result.rooms).toEqual([
      {
        roomName: `classroom-${CLASSROOM_ID}`,
        participantIdentity: `student:${PARTICIPANT_ID}`,
        status: 'unresolved',
        reason: 'ECONNREFUSED',
      },
    ]);
    expect(tx.classOperation.create).toHaveBeenCalledWith({
      data: {
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        broadcastSessionId: null,
        operationId: 'op-revoke-fail',
        action: 'REVOKE_PARTICIPANT_MEDIA',
        progressState: 'FAILED',
        resultState: 'UNRESOLVED',
        requestedVersion: null,
        startedAt: NOW,
        completedAt: NOW,
        verifiedAt: null,
      },
      select: {
        id: true,
        operationId: true,
        action: true,
        progressState: true,
        resultState: true,
        requestedVersion: true,
        completedAt: true,
      },
    });
  });

  it.each([
    {
      status: 'still_present' as const,
      reason: `Participant student:${PARTICIPANT_ID} is still present in room classroom-${CLASSROOM_ID}`,
    },
    {
      status: 'unreachable' as const,
      reason: 'LiveKit verification timeout',
    },
  ])(
    'marks UNRESOLVED when verifyParticipantAbsent returns $status',
    async (absenceOutcome) => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        classroomState: 'OPEN',
      });
      prisma.participant.findFirst.mockResolvedValue({
        id: PARTICIPANT_ID,
        admissionState: 'REMOVED',
        connectionState: 'CONNECTED',
      });
      prisma.classOperation.findUnique.mockResolvedValue(null);
      tx.participant.findFirst.mockResolvedValue({
        id: PARTICIPANT_ID,
        admissionState: 'REMOVED',
        connectionState: 'CONNECTED',
      });
      livekitRooms.revokeParticipant.mockResolvedValue({ status: 'revoked' });
      livekitRooms.verifyParticipantAbsent.mockResolvedValue(absenceOutcome);
      tx.classOperation.create.mockResolvedValue({
        id: OPERATION_ROW_ID,
        operationId: 'op-verify-fail',
        action: 'REVOKE_PARTICIPANT_MEDIA',
        progressState: 'FAILED',
        resultState: 'UNRESOLVED',
        requestedVersion: null,
        completedAt: NOW,
      });

      const result = await service.revokeParticipantMedia({
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        teacher: TEACHER,
        operationId: 'op-verify-fail',
        now: NOW,
      });

      expect(tx.participant.updateMany).not.toHaveBeenCalled();
      expect(result.revocationStatus).toBe('UNRESOLVED');
      expect(result.connectionState).toBe('CONNECTED');
      expect(result.rooms).toEqual([
        {
          roomName: `classroom-${CLASSROOM_ID}`,
          participantIdentity: `student:${PARTICIPANT_ID}`,
          status: 'unresolved',
          reason: absenceOutcome.reason,
        },
      ]);
    },
  );

  it('returns idempotentReplay true without calling LiveKit when operationId is replayed', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
    });
    prisma.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      admissionState: 'REMOVED',
      connectionState: 'DISCONNECTED',
    });
    prisma.classOperation.findUnique.mockResolvedValue({
      id: OPERATION_ROW_ID,
      operationId: 'op-revoke-1',
      action: 'REVOKE_PARTICIPANT_MEDIA',
      participantId: PARTICIPANT_ID,
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });

    const result = await service.revokeParticipantMedia({
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
      teacher: TEACHER,
      operationId: 'op-revoke-1',
      now: NOW,
    });

    expect(result.idempotentReplay).toBe(true);
    expect(result.revocationStatus).toBe('CONFIRMED');
    expect(livekitRooms.revokeParticipant).not.toHaveBeenCalled();
    expect(livekitRooms.verifyParticipantAbsent).not.toHaveBeenCalled();
  });

  it('rejects operationId reused for a different action or participant (409)', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
    });
    prisma.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      admissionState: 'REMOVED',
      connectionState: 'CONNECTED',
    });
    prisma.classOperation.findUnique.mockResolvedValueOnce({
      id: OPERATION_ROW_ID,
      operationId: 'op-shared',
      action: 'REVOKE_PARTICIPANT_MEDIA',
      participantId: OTHER_PARTICIPANT_ID,
      progressState: 'COMPLETED',
      resultState: 'CONFIRMED',
      requestedVersion: null,
      completedAt: NOW,
    });

    await expect(
      service.revokeParticipantMedia({
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        teacher: TEACHER,
        operationId: 'op-shared',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it.each(['ADMITTED', 'PENDING', 'REJECTED'])(
    'rejects participant whose admissionState is %s (409)',
    async (admissionState) => {
      prisma.classroomSession.findUnique.mockResolvedValue({
        id: CLASSROOM_ID,
        teacherId: TEACHER_ID,
        classroomState: 'OPEN',
      });
      prisma.participant.findFirst.mockResolvedValue({
        id: PARTICIPANT_ID,
        admissionState,
        connectionState: 'CONNECTED',
      });
      prisma.classOperation.findUnique.mockResolvedValue(null);
      tx.participant.findFirst.mockResolvedValue({
        id: PARTICIPANT_ID,
        admissionState,
        connectionState: 'CONNECTED',
      });

      await expect(
        service.revokeParticipantMedia({
          classroomSessionId: CLASSROOM_ID,
          participantId: PARTICIPANT_ID,
          teacher: TEACHER,
          operationId: 'op-not-removed',
        }),
      ).rejects.toThrow(ConflictException);
      expect(livekitRooms.revokeParticipant).not.toHaveBeenCalled();
    },
  );

  it('rejects blank operationId (400), missing classroom/participant (404), and cross-teacher access (403)', async () => {
    await expect(
      service.revokeParticipantMedia({
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        teacher: TEACHER,
        operationId: '   ',
      }),
    ).rejects.toThrow(BadRequestException);

    prisma.classroomSession.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.revokeParticipantMedia({
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        teacher: TEACHER,
        operationId: 'op-1',
      }),
    ).rejects.toThrow(NotFoundException);

    prisma.classroomSession.findUnique.mockResolvedValueOnce({
      id: CLASSROOM_ID,
      teacherId: OTHER_TEACHER_ID,
      classroomState: 'OPEN',
    });
    await expect(
      service.revokeParticipantMedia({
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        teacher: TEACHER,
        operationId: 'op-2',
      }),
    ).rejects.toThrow(ForbiddenException);

    prisma.classroomSession.findUnique.mockResolvedValueOnce({
      id: CLASSROOM_ID,
      teacherId: TEACHER_ID,
      classroomState: 'OPEN',
    });
    prisma.participant.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.revokeParticipantMedia({
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        teacher: TEACHER,
        operationId: 'op-3',
      }),
    ).rejects.toThrow(NotFoundException);
  });
});
