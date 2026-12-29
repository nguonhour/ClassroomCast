import { PolicyOperationService } from '../policy-enforcement/policy-operation.service';
import { ACTIVE_POLICY_LEASE_STATES } from '../policy-enforcement/policy-lease.service';
import { RestrictionProfilesService } from '../restriction-profiles/restriction-profiles.service';
import { NetworkScopesService } from '../network-scopes/network-scopes.service';
import { AttendanceService } from '../attendance/attendance.service';
import { auditClassroom } from '../audit/classroom-audit';
import { randomUUID } from 'node:crypto';
import { MediaClosureService } from '../broadcast/media-closure.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  ClassroomState,
  ClassroomSummaryResponse,
  CreateClassroomRequest,
  UpdateClassroomRequest,
} from '@classroomcast/shared';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/database/prisma.service';
import {
  containsText,
  pageArgs,
  toPage,
  type SearchQuery,
} from '../../common/pagination/page';
import { ClassroomCodeService } from './classroom-code.service';

export type ClassroomQuery = SearchQuery & {
  state?: ClassroomState;
  scopeId?: string;
};

const relations = {
  scope: { select: { name: true } },
  policyProfile: { select: { name: true } },
  broadcasts: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { broadcastState: true },
  },
  classOperations: {
    where: { action: 'CLOSE_CLASSROOM_MEDIA' },
    orderBy: { completedAt: 'desc' },
    take: 1,
    select: { resultState: true },
  },
  policyLeases: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { leaseState: true },
  },
  participants: {
    orderBy: { requestedAt: 'asc' },
    select: {
      id: true,
      displayName: true,
      admissionState: true,
      connectionState: true,
      requestedAt: true,
      admittedAt: true,
      rejectedAt: true,
    },
  },
} satisfies Prisma.ClassroomSessionInclude;

function record(
  row: Prisma.ClassroomSessionGetPayload<{ include: typeof relations }>,
  joinCode = '',
) {
  const broadcast = row.broadcasts[0]?.broadcastState;
  const lease = row.policyLeases[0]?.leaseState;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    capacity: row.capacity,
    scopeId: row.scopeId,
    scopeName: row.scope.name,
    wifiSsid: '',
    policyProfileId: row.policyProfileId,
    policyProfileName: row.policyProfile?.name ?? null,
    admissionMode: row.admissionMode,
    classroomState: row.classroomState,
    sharingState:
      broadcast === 'BROADCASTING'
        ? 'LIVE'
        : broadcast === 'UNRESOLVED'
          ? 'PROBLEM'
          : (broadcast ?? 'NOT_SHARING'),
    mediaClosureUnresolved:
      broadcast === 'UNRESOLVED' ||
      (row.classroomState === 'ENDING' &&
        row.classOperations[0]?.resultState === 'UNRESOLVED'),
    networkState:
      lease === 'UNRESOLVED' ? 'RESTORE_FAILED' : (lease ?? 'NO_RESTRICTIONS'),
    joinCode,
    joinCodeExpiresAt: row.joinCodeExpiresAt,
    createdAt: row.createdAt,
    openedAt: row.openedAt,
    endedAt: row.endedAt,
    participants: row.participants,
  };
}

@Injectable()
export class ClassroomManagementService {
  constructor(
    private readonly restrictionProfiles: RestrictionProfilesService,
    private readonly networkScopes: NetworkScopesService,
    private readonly db: PrismaService,
    private readonly codes: ClassroomCodeService,
    private readonly config: ConfigService,
    private readonly closure: MediaClosureService,
    private readonly policyOperations: PolicyOperationService,
    private readonly attendance: AttendanceService,
  ) {}

  async create(teacherId: string, input: CreateClassroomRequest) {
    try {
      return await this.db.$transaction(async (tx) => {
        if (
          !(await tx.enforcementScope.count({
            where: {
              id: input.scopeId,
              ...this.networkScopes.teacherScope(teacherId),
            },
          }))
        )
          throw new BadRequestException('Select an active network scope');
        await this.restrictionProfiles.checkProfile(
          tx,
          input.policyProfileId,
          input.scopeId,
          teacherId,
        );
        const issued = await this.codes.issueUnused(tx, new Date());
        const row = await tx.classroomSession.create({
          data: {
            ...input,
            teacherId,
            classroomState: 'CREATED',
            joinCodeHash: issued.hash,
            joinCodeExpiresAt: issued.expiresAt,
          },
          include: relations,
        });
        await auditClassroom(tx, teacherId, row.id, 'CREATE_CLASSROOM');
        return {
          ...record(row, issued.code),
          joinUrl: new URL(
            '/join?code=' + issued.code,
            this.config.getOrThrow<string>('WEB_ORIGIN'),
          ).href,
        };
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      )
        throw new ConflictException(
          'An active classroom already uses this network scope',
        );
      throw err;
    }
  }

  /** One page of the teacher's own classes (T21.01, T21.03). */
  async list(teacherId: string, query: ClassroomQuery) {
    const where = {
      teacherId,
      title: containsText(query.q),
      classroomState: query.state,
      scopeId: query.scopeId,
    } satisfies Prisma.ClassroomSessionWhereInput;
    const [found, total] = await Promise.all([
      this.db.classroomSession.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        include: relations,
        ...pageArgs(query),
      }),
      this.db.classroomSession.count({ where }),
    ]);
    const { rows, nextCursor } = toPage(found, query);
    return { sessions: rows.map((row) => record(row)), total, nextCursor };
  }

  async detail(teacherId: string, id: string) {
    const row = await this.db.classroomSession.findFirst({
      where: { teacherId, id },
      include: relations,
    });
    if (!row) throw new NotFoundException('Classroom not found');
    return record(row);
  }

  /** Details and outcomes of one class (T21.06), in any class state. */
  async summary(user: { id: string; fullName: string }, id: string) {
    const { participants, ...classroom } = await this.detail(user.id, id);
    const lease = await this.db.policyLease.findFirst({
      where: { classroomSessionId: id },
      orderBy: { createdAt: 'desc' },
      select: { policyVersion: { select: { versionNumber: true } } },
    });
    const participantCounts: ClassroomSummaryResponse['participantCounts'] = {
      PENDING: 0,
      ADMITTED: 0,
      REJECTED: 0,
      REMOVED: 0,
      BLOCKED: 0,
    };
    for (const { admissionState } of participants)
      participantCounts[admissionState as keyof typeof participantCounts]++;
    return {
      ...classroom,
      teacherName: user.fullName,
      policyVersionNumber: lease?.policyVersion.versionNumber ?? null,
      participantCounts,
      attendance: await this.attendance.summary({
        teacherId: user.id,
        classroomSessionId: id,
      }),
    };
  }

  async edit(teacherId: string, id: string, patch: UpdateClassroomRequest) {
    return this.db.$transaction(async (tx) => {
      const row = await this.lockOwned(tx, teacherId, id);
      if (!['CREATED', 'OPEN'].includes(row.state))
        throw new ConflictException('Classroom is closed to edits');
      if (
        patch.policyProfileId !== undefined &&
        patch.policyProfileId !== row.profile
      ) {
        if (row.state !== 'CREATED')
          throw new ConflictException(
            'The profile can only change before start',
          );
        await this.restrictionProfiles.checkProfile(
          tx,
          patch.policyProfileId,
          row.scopeId,
          teacherId,
        );
      }
      if (
        patch.capacity !== undefined &&
        patch.capacity <
          (await tx.participant.count({
            where: { classroomSessionId: id, admissionState: 'ADMITTED' },
          }))
      )
        throw new ConflictException(
          'Capacity is below the number already admitted',
        );
      const updated = await tx.classroomSession.update({
        where: { id },
        data: patch,
        include: relations,
      });
      await auditClassroom(tx, teacherId, id, 'EDIT_CLASSROOM');
      return record(updated);
    });
  }

  // Coordinate lifecycle changes with admission and broadcast start.
  private async lockOwned(
    tx: Prisma.TransactionClient,
    teacherId: string,
    id: string,
  ) {
    const [row] = await tx.$queryRaw<
      {
        state: string;
        profile: string | null;
        opened: Date | null;
        scopeId: string;
      }[]
    >`
      SELECT classroom_state AS state, policy_profile_id AS profile, opened_at AS opened, scope_id AS "scopeId"
      FROM classroom_sessions WHERE id = ${id}::uuid AND teacher_id = ${teacherId}::uuid FOR UPDATE`;
    if (!row) throw new NotFoundException('Classroom not found');
    return row;
  }

  private async lockOwnedScope(
    tx: Prisma.TransactionClient,
    teacherId: string,
    id: string,
  ) {
    // Take the scope lock first, matching policy lease acquisition.
    await tx.$queryRaw`
        SELECT id FROM enforcement_scopes
        WHERE id = (
          SELECT scope_id FROM classroom_sessions
          WHERE id = ${id}::uuid AND teacher_id = ${teacherId}::uuid
        )
        FOR UPDATE
      `;
  }

  async start(teacherId: string, id: string) {
    return this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, teacherId, id);
      const row = await this.lockOwned(tx, teacherId, id);
      if (row.state !== 'CREATED' || row.opened)
        throw new ConflictException(
          'Only an unstarted classroom can be started',
        );

      const lease = await tx.policyLease.findFirst({
        where: {
          scopeId: row.scopeId,
          leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
        },
        select: {
          classroomSessionId: true,
          policyVersionId: true,
          leaseState: true,
          expiresAt: true,
          operations: {
            orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: {
              action: true,
              resultState: true,
              verifiedState: true,
              verifiedAt: true,
            },
          },
        },
      });
      const approved = row.profile
        ? await tx.policyVersion.findFirst({
            where: {
              profileId: row.profile,
              profile: { status: 'ACTIVE' },
              approvals: { some: { scopeId: row.scopeId } },
            },
            orderBy: { versionNumber: 'desc' },
            select: { id: true },
          })
        : null;
      const openedAt = new Date();
      const operation = lease?.operations[0];
      const ready = row.profile
        ? lease?.classroomSessionId === id &&
          lease.leaseState === 'VERIFIED' &&
          lease.expiresAt > openedAt &&
          lease.policyVersionId === approved?.id &&
          (operation?.action === 'APPLY' ||
            operation?.action === 'RECONCILE_APPLY') &&
          operation.resultState === 'COMPLETED' &&
          operation.verifiedState === 'VERIFIED' &&
          operation.verifiedAt !== null
        : !lease;
      if (!ready) {
        throw new ConflictException(
          row.profile
            ? 'Restriction enforcement has not been verified'
            : 'Existing network restrictions must be restored before opening',
        );
      }

      const opened = await tx.classroomSession.updateMany({
        where: {
          id,
          teacherId,
          classroomState: 'CREATED',
          scope: this.networkScopes.teacherScope(teacherId),
          joinCodeExpiresAt: { gt: openedAt },
        },
        data: { classroomState: 'OPEN', openedAt },
      });
      if (!opened.count)
        throw new ConflictException(
          'Check network scope access and join code expiry',
        );
      await auditClassroom(tx, teacherId, id, 'START_CLASSROOM');
      const classroom = record(
        await tx.classroomSession.findUniqueOrThrow({
          where: { id },
          include: relations,
        }),
      );
      return {
        ...classroom,
        networkState: row.profile ? 'VERIFIED' : 'NO_RESTRICTIONS',
      };
    });
  }

  async end(user: { id: string; fullName: string }, id: string) {
    const operationId = randomUUID();
    const row = await this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, user.id, id);
      const row = await this.lockOwned(tx, user.id, id);
      if (row.state === 'ENDING') return row;
      if (
        row.state === 'ENDED' &&
        (await tx.policyLease.count({
          where: {
            classroomSessionId: id,
            scopeId: row.scopeId,
            leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
          },
        }))
      )
        return row;
      if (row.state !== 'OPEN')
        throw new ConflictException('Only an open classroom can be ended');
      await tx.classroomSession.update({
        where: { id },
        data: { classroomState: 'ENDING' },
      });
      await auditClassroom(
        tx,
        user.id,
        id,
        'BEGIN_CLASSROOM_CLOSURE',
        operationId,
      );
      return row;
    });

    // Close admission first. Each subsystem records its own outcome.
    const [media, network] = await Promise.allSettled([
      row.state === 'ENDED'
        ? Promise.resolve()
        : this.closure.closeClassroomMedia({
            classroomSessionId: id,
            teacher: { userId: user.id, fullName: user.fullName },
            operationId,
          }),
      this.policyOperations.restoreClosingClassroom(user.id, row.scopeId, id),
    ]);
    if (media.status === 'rejected') throw media.reason;
    if (network.status === 'rejected') throw network.reason;
    return this.detail(user.id, id);
  }

  async cancel(teacherId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      const row = await this.lockOwned(tx, teacherId, id);
      if (row.state !== 'CREATED' || row.opened)
        throw new ConflictException(
          'Only an unstarted classroom can be cancelled',
        );
      if (
        await tx.broadcastSession.count({
          where: { classroomSessionId: id, endedAt: null },
        })
      )
        throw new ConflictException(
          'Stop the active broadcast before cancelling',
        );
      await tx.classroomSession.update({
        where: { id },
        data: { classroomState: 'ENDED', endedAt: new Date() },
      });
      await auditClassroom(tx, teacherId, id, 'CANCEL_CLASSROOM');
    });
  }

  async rotate(teacherId: string, classroomSessionId: string) {
    const result = await this.codes.rotate({ teacherId, classroomSessionId });
    if (result.status === 'not_found')
      throw new NotFoundException('Classroom not found');
    if (result.status === 'closed')
      throw new ConflictException('Classroom is closed');
    return { code: result.code, expiresAt: result.expiresAt };
  }
}
