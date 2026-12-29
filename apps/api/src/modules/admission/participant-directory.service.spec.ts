import type { PrismaService } from '../../common/database/prisma.service';
import { ParticipantDirectoryService } from './participant-directory.service';

const CLASSROOM_ID = '22222222-2222-4222-8222-222222222222';
const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TEACHER_ID = '33333333-3333-4333-8333-333333333333';
const PARTICIPANT_ID = '44444444-4444-4444-8444-444444444444';

const ROW = {
  id: PARTICIPANT_ID,
  displayName: 'Sophea Nhem',
  admissionState: 'REMOVED',
  connectionState: 'DISCONNECTED',
  requestedAt: new Date('2026-12-17T08:16:59.000Z'),
  admittedAt: new Date('2026-12-17T08:21:03.000Z'),
  rejectedAt: null,
  removedAt: new Date('2026-12-17T08:40:00.000Z'),
  blockedAt: null,
  lastSeenAt: null,
};

describe('ParticipantDirectoryService', () => {
  let prisma: {
    classroomSession: { findUnique: jest.Mock };
    participant: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      count: jest.Mock;
    };
    classOperation: { findMany: jest.Mock };
  };
  let service: ParticipantDirectoryService;

  beforeEach(() => {
    prisma = {
      classroomSession: {
        findUnique: jest.fn().mockResolvedValue({ teacherId: TEACHER_ID }),
      },
      participant: {
        findMany: jest.fn().mockResolvedValue([ROW]),
        findFirst: jest.fn().mockResolvedValue(ROW),
        count: jest.fn().mockResolvedValue(1),
      },
      classOperation: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new ParticipantDirectoryService(
      prisma as unknown as PrismaService,
    );
  });

  it('list returns not_found when the class does not exist', async () => {
    prisma.classroomSession.findUnique.mockResolvedValue(null);

    await expect(
      service.list({
        teacherId: TEACHER_ID,
        classroomSessionId: CLASSROOM_ID,
        query: { limit: 50 },
      }),
    ).resolves.toEqual({ status: 'not_found' });
  });

  it("list returns not_owner for another teacher's class", async () => {
    await expect(
      service.list({
        teacherId: OTHER_TEACHER_ID,
        classroomSessionId: CLASSROOM_ID,
        query: { limit: 50 },
      }),
    ).resolves.toEqual({ status: 'not_owner' });
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  it('list maps rows to ParticipantSummary ordered by requestedAt', async () => {
    const result = await service.list({
      teacherId: TEACHER_ID,
      classroomSessionId: CLASSROOM_ID,
      query: { limit: 50 },
    });

    const [[query]] = prisma.participant.findMany.mock.calls as [
      [
        {
          where: unknown;
          orderBy: unknown;
          select: Record<string, boolean>;
        },
      ],
    ];
    expect(query.where).toEqual({ classroomSessionId: CLASSROOM_ID });
    expect(query.orderBy).toEqual([{ requestedAt: 'asc' }, { id: 'asc' }]);
    expect(query.select).not.toHaveProperty('identityReference');
    expect(result).toEqual({
      status: 'ok',
      participants: [
        {
          participantId: PARTICIPANT_ID,
          displayName: 'Sophea Nhem',
          admissionState: 'REMOVED',
          connectionState: 'DISCONNECTED',
          requestedAt: '2026-12-17T08:16:59.000Z',
          admittedAt: '2026-12-17T08:21:03.000Z',
          rejectedAt: null,
          removedAt: '2026-12-17T08:40:00.000Z',
          blockedAt: null,
          lastSeenAt: null,
          mediaAccess: null,
        },
      ],
      total: 1,
      nextCursor: null,
    });
  });

  it.each([
    [{ resultState: 'CONFIRMED', externalOperationReference: null }, 'ENDED'],
    [
      { resultState: 'UNRESOLVED', externalOperationReference: null },
      'UNRESOLVED',
    ],
    [
      { resultState: 'PENDING', externalOperationReference: null },
      'UNRESOLVED',
    ],
    [
      { resultState: 'CONFIRMED', externalOperationReference: 'NO_MEDIA' },
      'NONE',
    ],
  ])(
    'reports the latest remove, block or revoke outcome as mediaAccess (%o -> %s)',
    async (operation, expected) => {
      prisma.classOperation.findMany.mockResolvedValue([
        { participantId: PARTICIPANT_ID, ...operation },
      ]);

      const result = await service.list({
        teacherId: TEACHER_ID,
        classroomSessionId: CLASSROOM_ID,
        query: { limit: 50 },
      });

      expect(result).toMatchObject({
        participants: [{ mediaAccess: expected }],
      });
      const [[query]] = prisma.classOperation.findMany.mock.calls as [
        [
          {
            where: Record<string, unknown>;
            orderBy: unknown;
            distinct: unknown;
          },
        ],
      ];
      expect(query.where).toMatchObject({
        classroomSessionId: CLASSROOM_ID,
        action: {
          in: [
            'REMOVE_PARTICIPANT',
            'BLOCK_PARTICIPANT',
            'REVOKE_PARTICIPANT_MEDIA',
          ],
        },
      });
      expect(query.orderBy).toEqual({ startedAt: 'desc' });
      expect(query.distinct).toEqual(['participantId']);
    },
  );

  it('get returns not_found for a participant of another class', async () => {
    prisma.participant.findFirst.mockResolvedValue(null);

    await expect(
      service.get({
        teacherId: TEACHER_ID,
        classroomSessionId: CLASSROOM_ID,
        participantId: PARTICIPANT_ID,
      }),
    ).resolves.toEqual({ status: 'not_found' });
    const [[query]] = prisma.participant.findFirst.mock.calls as [
      [{ where: unknown }],
    ];
    expect(query.where).toEqual({
      id: PARTICIPANT_ID,
      classroomSessionId: CLASSROOM_ID,
    });
  });

  it('get returns the participant summary to the owner', async () => {
    const result = await service.get({
      teacherId: TEACHER_ID,
      classroomSessionId: CLASSROOM_ID,
      participantId: PARTICIPANT_ID,
    });

    expect(result).toMatchObject({
      status: 'ok',
      participant: {
        participantId: PARTICIPANT_ID,
        admissionState: 'REMOVED',
        mediaAccess: null,
      },
    });
  });
});
