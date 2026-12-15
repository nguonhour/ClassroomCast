import { auditClassroom } from './classroom-audit';
import { randomUUID } from 'node:crypto';
import { MediaClosureService } from '../media/media-closure.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CreateClassroomRequest,
  UpdateClassroomRequest,
} from '@classroomcast/shared';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma.service';
import { ClassroomCodeService } from './classroom-code.service';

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

function teacherScope(teacherId: string): Prisma.EnforcementScopeWhereInput {
  return {
    status: 'ACTIVE',
    grants: { some: { userId: teacherId, revokedAt: null } },
  };
}

@Injectable()
export class ClassroomManagementService {
  constructor(
    private readonly db: PrismaService,
    private readonly codes: ClassroomCodeService,
    private readonly config: ConfigService,
    private readonly closure: MediaClosureService,
  ) {}

  scopes(teacherId: string) {
    return this.db.enforcementScope.findMany({
      where: {
        ...teacherScope(teacherId),
        classrooms: {
          none: { classroomState: { in: ['CREATED', 'OPEN', 'ENDING'] } },
        },
      },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, networkSelector: true },
    });
  }

  async profiles() {
    const rows = await this.db.policyProfile.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        description: true,
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: { versionNumber: true },
        },
      },
    });
    return rows.flatMap((row) =>
      row.versions.length
        ? [
            {
              id: row.id,
              name: row.name,
              summary: row.description ?? '',
              versionNumber: row.versions[0].versionNumber,
            },
          ]
        : [],
    );
  }

  private async checkProfile(tx: Prisma.TransactionClient, id?: string | null) {
    if (
      id &&
      !(await tx.policyProfile.count({
        where: { id, status: 'ACTIVE', versions: { some: {} } },
      }))
    )
      throw new BadRequestException(
        'Select an active restriction profile with a version',
      );
  }

  async create(teacherId: string, input: CreateClassroomRequest) {
    try {
      return await this.db.$transaction(async (tx) => {
        if (
          !(await tx.enforcementScope.count({
            where: { id: input.scopeId, ...teacherScope(teacherId) },
          }))
        )
          throw new BadRequestException('Select an active network scope');
        await this.checkProfile(tx, input.policyProfileId);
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

  async list(teacherId: string) {
    const rows = await this.db.classroomSession.findMany({
      where: { teacherId },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: relations,
    });
    return rows.map((row) => record(row));
  }

  async detail(teacherId: string, id: string) {
    const row = await this.db.classroomSession.findFirst({
      where: { teacherId, id },
      include: relations,
    });
    if (!row) throw new NotFoundException('Classroom not found');
    return record(row);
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
        await this.checkProfile(tx, patch.policyProfileId);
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
      { state: string; profile: string | null; opened: Date | null }[]
    >`
      SELECT classroom_state AS state, policy_profile_id AS profile, opened_at AS opened
      FROM classroom_sessions WHERE id = ${id}::uuid AND teacher_id = ${teacherId}::uuid FOR UPDATE`;
    if (!row) throw new NotFoundException('Classroom not found');
    return row;
  }

  async start(teacherId: string, id: string) {
    return this.db.$transaction(async (tx) => {
      const row = await this.lockOwned(tx, teacherId, id);
      if (row.state !== 'CREATED' || row.opened)
        throw new ConflictException(
          'Only an unstarted classroom can be started',
        );

      // TODO(D04, T16.96): require verified enforcement before opening with restrictions.
      if (row.profile)
        throw new ConflictException(
          'Restriction enforcement has not been verified',
        );

      const openedAt = new Date();
      const opened = await tx.classroomSession.updateMany({
        where: {
          id,
          teacherId,
          classroomState: 'CREATED',
          scope: teacherScope(teacherId),
          joinCodeExpiresAt: { gt: openedAt },
        },
        data: { classroomState: 'OPEN', openedAt },
      });
      if (!opened.count)
        throw new ConflictException(
          'Check network scope access and join code expiry',
        );
      await auditClassroom(tx, teacherId, id, 'START_CLASSROOM');
      return record(
        await tx.classroomSession.findUniqueOrThrow({
          where: { id },
          include: relations,
        }),
      );
    });
  }

  async end(user: { id: string; fullName: string }, id: string) {
    const operationId = randomUUID();
    await this.db.$transaction(async (tx) => {
      const row = await this.lockOwned(tx, user.id, id);
      if (row.state === 'ENDING') return;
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
    });

    // Commit the join barrier before contacting LiveKit. Each retry needs a fresh verification.
    await this.closure.closeClassroomMedia({
      classroomSessionId: id,
      teacher: { userId: user.id, fullName: user.fullName },
      operationId,
    });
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
