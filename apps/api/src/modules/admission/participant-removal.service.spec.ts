import type { PrismaService } from '../../common/database/prisma.service';
import type { LiveKitRoomService } from '../../adapters/livekit/livekit-room.service';
import { ParticipantRemovalService } from './participant-removal.service';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TEACHER_ID = '33333333-3333-4333-8333-333333333333';
const PARTICIPANT_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';
const OPERATION_ROW_ID = '77777777-7777-4777-8777-777777777777';
const NOW = new Date('2026-12-17T09:00:00.000Z');

describe('ParticipantRemovalService', () => {
  let tx: {
    $queryRaw: jest.Mock;
    participant: {
      findFirst: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    mediaGrant: { updateMany: jest.Mock };
    classOperation: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    auditEvent: { create: jest.Mock };
  };
  let prisma: {
    broadcastSession: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  let livekit: {
    revokeParticipant: jest.Mock;
    verifyParticipantAbsent: jest.Mock;
  };
  let service: ParticipantRemovalService;

  const apply = (
    action: 'REMOVE' | 'BLOCK',
    overrides: Partial<{
      teacherId: string;
      participantId: string;
      operationId: string;
    }> = {},
  ) =>
    service.apply({
      teacherId: TEACHER_ID,
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
      action,
      operationId: 'op-1',
      now: NOW,
      ...overrides,
    });

  const withState = (admissionState: string) =>
    tx.participant.findFirst.mockResolvedValue({
      admissionState,
      removedAt: null,
      blockedAt: null,
    });

  const callsOf = (mock: jest.Mock) => mock.mock.calls as unknown[][];
  const firstArg = (mock: jest.Mock) => callsOf(mock)[0][0];
  const operationWrites = () =>
    [
      ...callsOf(tx.classOperation.create),
      ...callsOf(tx.classOperation.update),
    ].map(([arg]) => (arg as { data: Record<string, unknown> }).data);

  beforeEach(() => {
    tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { teacher_id: TEACHER_ID, classroom_state: 'OPEN' },
        ]),
      participant: {
        findFirst: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      mediaGrant: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      classOperation: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: OPERATION_ROW_ID }),
        update: jest.fn(),
      },
      auditEvent: { create: jest.fn() },
    };
    prisma = {
      broadcastSession: {
        findFirst: jest.fn().mockResolvedValue({ sfuRoomReference: 'room-x' }),
      },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    livekit = {
      revokeParticipant: jest.fn().mockResolvedValue({ status: 'revoked' }),
      verifyParticipantAbsent: jest
        .fn()
        .mockResolvedValue({ status: 'absent' }),
    };
    service = new ParticipantRemovalService(
      prisma as unknown as PrismaService,
      livekit as unknown as LiveKitRoomService,
    );
    withState('ADMITTED');
  });

  it('removes an admitted student and ends media access', async () => {
    const result = await apply('REMOVE');

    expect(tx.participant.update).toHaveBeenCalledWith({
      where: { id: PARTICIPANT_ID },
      data: { admissionState: 'REMOVED', removedAt: NOW },
    });
    expect(livekit.revokeParticipant).toHaveBeenCalledWith({
      roomName: 'room-x',
      participantIdentity: `student:${PARTICIPANT_ID}`,
    });
    expect(result).toEqual({
      status: 'done',
      admissionState: 'REMOVED',
      at: NOW,
      mediaAccess: 'ENDED',
      operationId: 'op-1',
    });
    expect(firstArg(tx.classOperation.create)).toMatchObject({
      data: {
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        operationId: 'op-1',
        action: 'REMOVE_PARTICIPANT',
        progressState: 'IN_PROGRESS',
        resultState: 'PENDING',
      },
    });
    expect(tx.classOperation.update).toHaveBeenCalledWith({
      where: { id: OPERATION_ROW_ID },
      data: {
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        completedAt: NOW,
        verifiedAt: NOW,
      },
    });
    expect(tx.participant.updateMany).toHaveBeenCalledWith({
      where: { id: PARTICIPANT_ID, admissionState: 'REMOVED' },
      data: { connectionState: 'DISCONNECTED', lastSeenAt: NOW },
    });
    expect(
      tx.auditEvent.create.mock.calls.map(
        ([arg]) => (arg as { data: { outcome: string } }).data.outcome,
      ),
    ).toEqual(['REQUESTED', 'CONFIRMED']);
  });

  it('uses classroom-<id> when no broadcast is active', async () => {
    prisma.broadcastSession.findFirst.mockResolvedValue(null);

    await apply('REMOVE');

    expect(livekit.revokeParticipant).toHaveBeenCalledWith({
      roomName: `classroom-${CLASSROOM_ID}`,
      participantIdentity: `student:${PARTICIPANT_ID}`,
    });
  });

  it('keeps the student removed and reports UNRESOLVED when LiveKit fails', async () => {
    livekit.revokeParticipant.mockResolvedValue({
      status: 'unresolved',
      reason: 'connect ECONNREFUSED',
    });

    const result = await apply('REMOVE');

    expect(result).toMatchObject({
      status: 'done',
      admissionState: 'REMOVED',
      mediaAccess: 'UNRESOLVED',
    });
    expect(tx.participant.update).toHaveBeenCalledTimes(1);
    expect(tx.classOperation.update).toHaveBeenCalledWith({
      where: { id: OPERATION_ROW_ID },
      data: {
        progressState: 'FAILED',
        resultState: 'UNRESOLVED',
        completedAt: NOW,
      },
    });
    expect(
      tx.auditEvent.create.mock.calls.map(
        ([arg]) => (arg as { data: { outcome: string } }).data.outcome,
      ),
    ).toEqual(['REQUESTED', 'UNRESOLVED']);
  });

  it('blocks a removed student without calling LiveKit', async () => {
    withState('REMOVED');

    const result = await apply('BLOCK');

    expect(livekit.revokeParticipant).not.toHaveBeenCalled();
    expect(tx.participant.update).toHaveBeenCalledWith({
      where: { id: PARTICIPANT_ID },
      data: { admissionState: 'BLOCKED', blockedAt: NOW },
    });
    expect(result).toEqual({
      status: 'done',
      admissionState: 'BLOCKED',
      at: NOW,
      mediaAccess: 'NONE',
      operationId: 'op-1',
    });
    expect(operationWrites()).toEqual([
      expect.objectContaining({
        action: 'BLOCK_PARTICIPANT',
        progressState: 'COMPLETED',
        resultState: 'CONFIRMED',
        externalOperationReference: 'NO_MEDIA',
      }),
    ]);
  });

  it('blocks a removed student whose removal was not confirmed and asks LiveKit again', async () => {
    withState('REMOVED');
    tx.classOperation.findFirst.mockResolvedValue({ id: 'earlier-remove' });

    const result = await apply('BLOCK');

    expect(firstArg(tx.classOperation.findFirst)).toMatchObject({
      where: {
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
        resultState: { not: 'CONFIRMED' },
      },
    });
    expect(livekit.revokeParticipant).toHaveBeenCalledWith({
      roomName: 'room-x',
      participantIdentity: `student:${PARTICIPANT_ID}`,
    });
    expect(result).toMatchObject({
      status: 'done',
      admissionState: 'BLOCKED',
      mediaAccess: 'ENDED',
    });
  });

  it('blocks a declined (REJECTED) student', async () => {
    withState('REJECTED');

    await expect(apply('BLOCK')).resolves.toMatchObject({
      status: 'done',
      admissionState: 'BLOCKED',
      mediaAccess: 'NONE',
    });
  });

  it('blocks an admitted student and ends media access', async () => {
    await expect(apply('BLOCK')).resolves.toMatchObject({
      status: 'done',
      admissionState: 'BLOCKED',
      mediaAccess: 'ENDED',
    });
    expect(livekit.revokeParticipant).toHaveBeenCalledTimes(1);
  });

  it.each(['PENDING', 'REJECTED', 'REMOVED', 'BLOCKED'])(
    'refuses REMOVE for a %s student',
    async (state) => {
      withState(state);

      await expect(apply('REMOVE')).resolves.toEqual({ status: 'not_allowed' });
      expect(tx.participant.update).not.toHaveBeenCalled();
      expect(tx.classOperation.create).not.toHaveBeenCalled();
      expect(livekit.revokeParticipant).not.toHaveBeenCalled();
    },
  );

  it.each(['PENDING', 'BLOCKED'])(
    'refuses BLOCK for a %s student',
    async (state) => {
      withState(state);

      await expect(apply('BLOCK')).resolves.toEqual({ status: 'not_allowed' });
      expect(tx.participant.update).not.toHaveBeenCalled();
    },
  );

  it('second REMOVE of the same student is not_allowed and LiveKit runs once', async () => {
    await apply('REMOVE', { operationId: 'op-1' });
    withState('REMOVED');

    await expect(apply('REMOVE', { operationId: 'op-2' })).resolves.toEqual({
      status: 'not_allowed',
    });
    expect(livekit.revokeParticipant).toHaveBeenCalledTimes(1);
  });

  it('returns not_owner for another teacher', async () => {
    await expect(
      apply('REMOVE', { teacherId: OTHER_TEACHER_ID }),
    ).resolves.toEqual({ status: 'not_owner' });
    expect(tx.participant.update).not.toHaveBeenCalled();
  });

  it.each(['ENDING', 'ENDED'])(
    'returns class_not_open when the class is %s',
    async (classroomState) => {
      tx.$queryRaw.mockResolvedValue([
        { teacher_id: TEACHER_ID, classroom_state: classroomState },
      ]);

      await expect(apply('REMOVE')).resolves.toEqual({
        status: 'class_not_open',
      });
    },
  );

  it('returns not_found for an unknown class', async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(apply('REMOVE')).resolves.toEqual({ status: 'not_found' });
  });

  it('returns not_found for a participant of another class', async () => {
    tx.participant.findFirst.mockResolvedValue(null);

    await expect(apply('REMOVE')).resolves.toEqual({ status: 'not_found' });
    expect(firstArg(tx.participant.findFirst)).toMatchObject({
      where: { id: PARTICIPANT_ID, classroomSessionId: CLASSROOM_ID },
    });
  });

  it('replays a finished operation without calling LiveKit', async () => {
    tx.classOperation.findUnique.mockResolvedValue({
      action: 'REMOVE_PARTICIPANT',
      participantId: PARTICIPANT_ID,
      resultState: 'CONFIRMED',
      externalOperationReference: null,
      startedAt: NOW,
    });
    tx.participant.findFirst.mockResolvedValue({
      admissionState: 'REMOVED',
      removedAt: NOW,
      blockedAt: null,
    });

    await expect(apply('REMOVE')).resolves.toEqual({
      status: 'done',
      admissionState: 'REMOVED',
      at: NOW,
      mediaAccess: 'ENDED',
      operationId: 'op-1',
    });
    expect(livekit.revokeParticipant).not.toHaveBeenCalled();
    expect(tx.participant.update).not.toHaveBeenCalled();
  });

  it('replays the original operation time after the student re-joined', async () => {
    const removedAt = new Date('2026-12-17T08:40:00.000Z');
    tx.classOperation.findUnique.mockResolvedValue({
      action: 'REMOVE_PARTICIPANT',
      participantId: PARTICIPANT_ID,
      resultState: 'CONFIRMED',
      externalOperationReference: null,
      startedAt: removedAt,
    });
    // The student asked again since: the row is PENDING, removedAt kept.
    tx.participant.findFirst.mockResolvedValue({
      admissionState: 'PENDING',
      removedAt: null,
      blockedAt: null,
    });

    await expect(apply('REMOVE')).resolves.toEqual({
      status: 'done',
      admissionState: 'REMOVED',
      at: removedAt,
      mediaAccess: 'ENDED',
      operationId: 'op-1',
    });
  });

  it('does not mark a student disconnected who was let back in meanwhile', async () => {
    tx.participant.updateMany.mockResolvedValue({ count: 0 });

    await apply('REMOVE');

    expect(tx.participant.update).toHaveBeenCalledTimes(1);
    expect(tx.participant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: PARTICIPANT_ID, admissionState: 'REMOVED' },
      }),
    );
  });

  it('replays an unfinished operation as UNRESOLVED', async () => {
    tx.classOperation.findUnique.mockResolvedValue({
      action: 'BLOCK_PARTICIPANT',
      participantId: PARTICIPANT_ID,
      resultState: 'PENDING',
      externalOperationReference: null,
    });
    tx.participant.findFirst.mockResolvedValue({
      admissionState: 'BLOCKED',
      removedAt: null,
      blockedAt: NOW,
    });

    await expect(apply('BLOCK')).resolves.toMatchObject({
      mediaAccess: 'UNRESOLVED',
    });
  });

  it.each([
    ['another action', 'BLOCK_PARTICIPANT', PARTICIPANT_ID],
    ['another participant', 'REMOVE_PARTICIPANT', OTHER_PARTICIPANT_ID],
  ])(
    'returns operation_id_reused for the same operationId with %s',
    async (_label, action, participantId) => {
      tx.classOperation.findUnique.mockResolvedValue({
        action,
        participantId,
        resultState: 'CONFIRMED',
        externalOperationReference: null,
      });

      await expect(apply('REMOVE')).resolves.toEqual({
        status: 'operation_id_reused',
      });
      expect(livekit.revokeParticipant).not.toHaveBeenCalled();
    },
  );
});
