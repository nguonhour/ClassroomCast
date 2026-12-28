import {
  type ClosingRestoreOutcome,
  PolicyOperationService,
} from '../policy-enforcement/policy-operation.service';
import { ACTIVE_POLICY_LEASE_STATES } from '../policy-enforcement/policy-lease.service';
import { ADGUARD_MVP_TARGET } from '../policy-enforcement/policy-target';
import { RestrictionProfilesService } from '../restriction-profiles/restriction-profiles.service';
import { NetworkScopesService } from '../network-scopes/network-scopes.service';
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
  CreateClassroomRequest,
  UpdateClassroomRequest,
} from '@classroomcast/shared';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/database/prisma.service';
import { ClassroomCodeService } from './classroom-code.service';
import {
  CANCEL_CLASSROOM_ACTION,
  findPendingCancellation,
} from './classroom-cancellation';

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
      // Scope first, as lease acquisition: a profile change and an APPLY are
      // serialized, and APPLY re-checks the profile under this lock.
      await this.lockOwnedScope(tx, teacherId, id);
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
        if (await this.hasActiveLease(tx, id))
          throw new ConflictException({
            code: 'POLICY_LEASE_ACTIVE',
            message:
              'Restore the network restrictions before changing the profile',
          });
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

      // TODO(D04, T16.96): restricted start stays disabled until the approved
      // teacher-start policy trigger (D04) and an approved restoration
      // procedure are in place. origin/develop's gate, which opens a class
      // after an operator pre-applied a verified lease, was not adopted in
      // this merge; it needs an owner decision because it changes who
      // triggers the policy. Unrestricted start is unchanged.
      if (row.profile)
        throw new ConflictException(
          'Restriction enforcement has not been verified',
        );

      // Every classroom shares one AdGuard target, so an unrestricted class
      // must not open while a restriction may be applied there: an active,
      // unresolved or unrestored lease, or an operation or recovery owning
      // the target. The advisory lock is the one lease acquisition takes, so
      // no lease can be created between this check and the commit.
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtext(${ADGUARD_MVP_TARGET}))::text
      `;
      if (
        (await tx.policyTargetOwnership.count()) ||
        (await tx.policyLease.count({
          where: { leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] } },
        }))
      )
        throw new ConflictException({
          code: 'NETWORK_RESTRICTIONS_NOT_RESTORED',
          message:
            'Existing network restrictions must be restored before opening',
        });

      const openedAt = new Date();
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
    const row = await this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, user.id, id);
      const row = await this.lockOwned(tx, user.id, id);
      // A pending cancellation is completed as a cancellation, never as an end.
      if (await findPendingCancellation(tx, id))
        return { ...row, cancelling: true };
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

    if ('cancelling' in row) {
      await this.resumeCancellation(user.id, id, row.scopeId);
      return this.detail(user.id, id);
    }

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
    // Media closure ends the class only when no restriction remains; finish
    // it here once restoration is verified. Otherwise the class stays ENDING
    // and ending it again retries restoration.
    if (row.state === 'ENDING' || row.state === 'OPEN')
      await this.completeEnd(user.id, id, operationId);
    return this.detail(user.id, id);
  }

  /** ENDING becomes ENDED once media is closed and no lease is unrestored. */
  private async completeEnd(
    teacherId: string,
    id: string,
    operationId: string,
  ) {
    await this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, teacherId, id);
      const row = await this.lockOwned(tx, teacherId, id);
      if (row.state !== 'ENDING' || (await findPendingCancellation(tx, id)))
        return;
      const media = await tx.classOperation.findFirst({
        where: { classroomSessionId: id, action: 'CLOSE_CLASSROOM_MEDIA' },
        orderBy: { completedAt: 'desc' },
        select: { resultState: true },
      });
      if (
        media?.resultState !== 'CONFIRMED' ||
        (await this.hasActiveLease(tx, id))
      )
        return;
      await tx.classroomSession.update({
        where: { id },
        data: { classroomState: 'ENDED', endedAt: new Date() },
      });
      await auditClassroom(tx, teacherId, id, 'END_CLASSROOM', operationId);
    });
  }

  private async hasActiveLease(tx: Prisma.TransactionClient, id: string) {
    return (
      (await tx.policyLease.count({
        where: {
          classroomSessionId: id,
          leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
        },
      })) > 0
    );
  }

  /**
   * Cancels an unstarted class. Lock order matches lease acquisition (scope,
   * then classroom), so an APPLY either sees the class cancelled and refuses,
   * or its lease is found here. With an active lease, the cancellation is
   * recorded as a PENDING `CANCEL_CLASSROOM` operation and the class stays
   * ENDING until the lease is restored and verified; cancelling (or ending)
   * again retries with the same operation.
   */
  async cancel(teacherId: string, id: string) {
    const scopeId = await this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, teacherId, id);
      const row = await this.lockOwned(tx, teacherId, id);
      const intent = await findPendingCancellation(tx, id);
      if (!intent && (row.state !== 'CREATED' || row.opened))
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
      if (!(await this.hasActiveLease(tx, id))) {
        await this.finishCancel(tx, teacherId, id, intent);
        return null;
      }
      if (!intent) {
        const operationId = randomUUID();
        await tx.classOperation.create({
          data: {
            classroomSessionId: id,
            operationId,
            action: CANCEL_CLASSROOM_ACTION,
            progressState: 'STARTED',
            resultState: 'PENDING',
          },
        });
        await tx.classroomSession.update({
          where: { id },
          data: { classroomState: 'ENDING' },
        });
        await auditClassroom(
          tx,
          teacherId,
          id,
          'BEGIN_CLASSROOM_CLOSURE',
          operationId,
        );
      }
      return row.scopeId;
    });
    if (!scopeId) return;

    const result = await this.resumeCancellation(teacherId, id, scopeId);
    if (result !== 'CANCELLED') throw cancellationPending(result);
  }

  /**
   * Restores the lease of a class whose cancellation is pending, then
   * completes the cancellation if no lease remains active. Otherwise the class
   * stays ENDING with its cancellation still PENDING.
   */
  private async resumeCancellation(
    teacherId: string,
    id: string,
    scopeId: string,
  ): Promise<'CANCELLED' | ClosingRestoreOutcome> {
    const outcome = await this.policyOperations.restoreClosingClassroom(
      teacherId,
      scopeId,
      id,
    );
    const cancelled = await this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, teacherId, id);
      const row = await this.lockOwned(tx, teacherId, id);
      const intent = await findPendingCancellation(tx, id);
      // Completed by a concurrent retry.
      if (!intent) return row.state === 'ENDED';
      if (await this.hasActiveLease(tx, id)) return false;
      await this.finishCancel(tx, teacherId, id, intent);
      return true;
    });
    return cancelled ? 'CANCELLED' : outcome;
  }

  private async finishCancel(
    tx: Prisma.TransactionClient,
    teacherId: string,
    id: string,
    intent: { id: string; operationId: string } | null,
  ) {
    const now = new Date();
    await tx.classroomSession.update({
      where: { id },
      data: { classroomState: 'ENDED', endedAt: now },
    });
    if (intent)
      await tx.classOperation.update({
        where: { id: intent.id },
        data: {
          progressState: 'COMPLETED',
          resultState: 'CONFIRMED',
          completedAt: now,
          verifiedAt: now,
        },
      });
    await auditClassroom(
      tx,
      teacherId,
      id,
      'CANCEL_CLASSROOM',
      intent?.operationId,
    );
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

/** The class stays ENDING: its restriction is not yet verified as restored. */
function cancellationPending(outcome: ClosingRestoreOutcome) {
  return new ConflictException(
    outcome === 'TARGET_BUSY'
      ? {
          code: 'NETWORK_RESTORE_PENDING',
          message:
            'Network restrictions are still being changed. Try cancelling again shortly',
        }
      : {
          code: 'NETWORK_RESTORE_UNRESOLVED',
          message:
            'Network restrictions could not be confirmed as removed and need recovery',
        },
  );
}
