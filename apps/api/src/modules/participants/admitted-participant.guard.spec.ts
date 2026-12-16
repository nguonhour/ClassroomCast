import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { PrismaService } from '../../common/database/prisma.service';
import {
  AdmittedParticipantGuard,
  type RequestWithParticipant,
} from './admitted-participant.guard';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';

function createContext(
  request: Partial<RequestWithParticipant>,
): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('AdmittedParticipantGuard', () => {
  let prisma: { participant: { findFirst: jest.Mock } };
  let guard: AdmittedParticipantGuard;

  beforeEach(() => {
    prisma = {
      participant: {
        findFirst: jest.fn(),
      },
    };
    guard = new AdmittedParticipantGuard(prisma as unknown as PrismaService);
  });

  it('rejects requests without a participant session with 401', async () => {
    const context = createContext({ params: { id: CLASSROOM_ID } });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.participant.findFirst).not.toHaveBeenCalled();
  });

  it('rejects requests with a non-UUID participantId with 401', async () => {
    const context = createContext({
      params: { id: CLASSROOM_ID },
      participantSession: {
        classroomSessionId: CLASSROOM_ID,
        participantId: 'not-a-uuid',
      },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.participant.findFirst).not.toHaveBeenCalled();
  });

  it('rejects requests with a non-UUID classroom id with 400', async () => {
    const context = createContext({
      params: { id: 'not-a-uuid' },
      participantSession: {
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
      },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.participant.findFirst).not.toHaveBeenCalled();
  });

  it('rejects when participant is not found in the target classroom with 403', async () => {
    prisma.participant.findFirst.mockResolvedValue(null);

    const context = createContext({
      params: { id: CLASSROOM_ID },
      participantSession: {
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
      },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(['PENDING', 'REJECTED', 'REMOVED', 'BLOCKED'])(
    'rejects participant in %s admission state with 403',
    async (admissionState) => {
      prisma.participant.findFirst.mockResolvedValue({
        id: PARTICIPANT_ID,
        classroomSessionId: CLASSROOM_ID,
        displayName: 'Student A',
        admissionState,
      });

      const context = createContext({
        params: { id: CLASSROOM_ID },
        participantSession: {
          classroomSessionId: CLASSROOM_ID,
          participantId: PARTICIPANT_ID,
        },
      });

      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it('allows an ADMITTED participant matched by participantId and attaches request.admittedParticipant', async () => {
    prisma.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      classroomSessionId: CLASSROOM_ID,
      displayName: 'Student A',
      admissionState: 'ADMITTED',
    });

    const request: Partial<RequestWithParticipant> = {
      params: { id: CLASSROOM_ID },
      participantSession: {
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
      },
    };
    const context = createContext(request);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.admittedParticipant).toEqual({
      participantId: PARTICIPANT_ID,
      classroomSessionId: CLASSROOM_ID,
      displayName: 'Student A',
    });
  });

  it('allows an ADMITTED participant matched by classroom-scoped identityReference', async () => {
    prisma.participant.findFirst.mockResolvedValue({
      id: PARTICIPANT_ID,
      classroomSessionId: CLASSROOM_ID,
      displayName: null,
      admissionState: 'ADMITTED',
    });

    const request: Partial<RequestWithParticipant> = {
      params: { id: CLASSROOM_ID },
      participantSession: {
        classroomSessionId: CLASSROOM_ID,
        identityReference: 'browser-ref-123',
      },
    };
    const context = createContext(request);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(prisma.participant.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          classroomSessionId: CLASSROOM_ID,
          identityReference: 'browser-ref-123',
        },
      }),
    );
    expect(request.admittedParticipant).toEqual({
      participantId: PARTICIPANT_ID,
      classroomSessionId: CLASSROOM_ID,
      displayName: null,
    });
  });
});
