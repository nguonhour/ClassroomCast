import {
  type ClosingRestoreOutcome,
  PolicyOperationService,
  classStartOperationId,
} from '../policy-enforcement/policy-operation.service';
import { ACTIVE_POLICY_LEASE_STATES } from '../policy-enforcement/policy-lease.service';
import { ADGUARD_MVP_TARGET } from '../policy-enforcement/policy-target';
import { isLeaseExpired } from '../policy-enforcement/lease-expiry';
import { RestrictionProfilesService } from '../restriction-profiles/restriction-profiles.service';
import { NetworkScopesService } from '../network-scopes/network-scopes.service';
import { AttendanceService } from '../attendance/attendance.service';
import { auditClassroom } from '../audit/classroom-audit';
import { randomUUID } from 'node:crypto';
import { MediaClosureService } from '../broadcast/media-closure.service';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RESTRICTED_START_APPROVED } from './restricted-start-approval';
import { Prisma } from '@prisma/client';
import type {
  ClassroomOpenRefusal,
  ClassroomOpenRefusalReason,
  ClassroomRequiredAction,
  ClassroomRestrictionStatus,
  ClassroomStartOutcome,
  ClassroomStartRefusal,
  ClassroomStartRefusalCode,
  ClassroomState,
  ClassroomSummaryResponse,
  CreateClassroomRequest,
  PolicyOperationStatusResponse,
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
import {
  CANCEL_CLASSROOM_ACTION,
  findPendingCancellation,
} from './classroom-cancellation';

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
    select: { leaseState: true, expiresAt: true },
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

/**
 * D04: what a class's latest lease means for the teacher. Derived, never
 * stored. Restrictions are reported active only when verified. A class that
 * has not started keeps whatever its Start wrote until the teacher cancels it;
 * an unknown outcome needs a network administrator.
 */
const RESTRICTION_STATUS: Record<string, ClassroomRestrictionStatus> = {
  APPLYING: 'APPLYING',
  VERIFIED: 'VERIFIED',
  DEGRADED: 'NOT_VERIFIED',
  UNRESOLVED: 'OUTCOME_UNCERTAIN',
  RESTORING: 'RESTORING',
  RESTORED: 'RESTORED',
};
const NETWORK_STATE: Record<string, ClassroomOpenRefusal['networkState']> = {
  APPLYING: 'APPLYING',
  VERIFIED: 'VERIFIED',
  DEGRADED: 'CHECK_FAILED',
  RESTORING: 'RESTORING',
  RESTORED: 'RESTORED',
  // TODO(D04 S5): an uncertain APPLY on a class that has not started is also
  // shown as RESTORE_FAILED until a label is approved; restrictionStatus
  // tells the two apart.
  UNRESOLVED: 'RESTORE_FAILED',
};

function restrictionView(leaseState: string | undefined, classState: string) {
  let requiredAction: ClassroomRequiredAction | null = null;
  if (classState === 'CREATED') {
    if (leaseState === 'VERIFIED' || leaseState === 'DEGRADED')
      requiredAction = 'CANCEL_TO_RESTORE';
    else if (leaseState === 'UNRESOLVED')
      requiredAction = 'NETWORK_ADMIN_REQUIRED';
  }
  return {
    networkState: leaseState
      ? (NETWORK_STATE[leaseState] ?? 'RESTORE_FAILED')
      : 'NO_RESTRICTIONS',
    restrictionStatus: leaseState
      ? (RESTRICTION_STATUS[leaseState] ?? 'OUTCOME_UNCERTAIN')
      : 'NONE',
    // Something this class applied may still be on the network.
    restorationRequired: (
      ACTIVE_POLICY_LEASE_STATES as readonly string[]
    ).includes(leaseState ?? ''),
    // Reported active only when verified.
    restrictionsActive: leaseState === 'VERIFIED',
    requiredAction,
  };
}

/**
 * Policy errors that refuse a restricted Start on an authorization, class,
 * profile or target check (D04 plan section 10). Any other error without an
 * operation row of this Start means APPLY began but stopped before writing:
 * the operation row is created with the lease, before any AdGuard write.
 */
const REFUSED_BEFORE_APPLY = new Set<string>([
  'CLASSROOM_NOT_FOUND',
  'CLASSROOM_NOT_STARTABLE',
  'ACCESS_DENIED',
  'SCOPE_ACCESS_DENIED',
  'SCOPE_INACTIVE',
  'POLICY_PROFILE_REQUIRED',
  'INVALID_POLICY_PROFILE',
  'POLICY_NOT_VERIFIABLE',
  'ADGUARD_TARGET_BUSY',
  'OTHER_CLASSROOM_OPEN',
]);

const START_MESSAGES: Record<ClassroomStartOutcome, string> = {
  NOT_ATTEMPTED: "The class didn't start. Nothing was changed on the network.",
  NO_CHANGE:
    "The class didn't start. The restrictions could not be applied, and nothing was changed on the network.",
  OUTCOME_UNCERTAIN:
    "The class didn't start. We can't confirm what changed on the network. A network administrator must check it before anything else is done.",
  NOT_VERIFIED:
    "The class didn't start: the restrictions could not be verified and may still affect the network. Cancel the class to remove them.",
  APPLIED_NOT_OPENED:
    "The class didn't start, but website restrictions are still on. Cancel the class to remove them.",
  RESTORED:
    "The class didn't start. It was cancelled, and the restrictions were removed.",
};

function errorCode(error: unknown): string | null {
  if (!(error instanceof HttpException)) return null;
  const body = error.getResponse();
  return typeof body === 'object' && body && 'code' in body
    ? String(body.code)
    : null;
}

function startRefusal(
  body: Omit<ClassroomStartRefusal, 'message'>,
  status: HttpStatus | number,
): HttpException {
  const refusal: ClassroomStartRefusal = {
    ...body,
    message: START_MESSAGES[body.outcome],
  };
  return new HttpException(refusal, status);
}

function record(
  row: Prisma.ClassroomSessionGetPayload<{ include: typeof relations }>,
  joinCode = '',
) {
  const broadcast = row.broadcasts[0]?.broadcastState;
  const lease = row.policyLeases[0]?.leaseState;
  const view = restrictionView(lease, row.classroomState);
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
    // D04: derived, never stored (see restrictionView).
    networkState: view.networkState,
    restrictionStatus: view.restrictionStatus,
    restorationRequired: view.restorationRequired,
    restrictionsActive: view.restrictionsActive,
    requiredAction: view.requiredAction,
    leaseExpired: isLeaseExpired(row.policyLeases[0]),
    joinCode,
    joinCodeExpiresAt: row.joinCodeExpiresAt,
    createdAt: row.createdAt,
    openedAt: row.openedAt,
    endedAt: row.endedAt,
    participants: row.participants,
  };
}

/**
 * The teacher's role, re-checked under lock as recovery does for NET: active
 * account, unrevoked assignment, active role. The share lock keeps a
 * revocation from committing before the caller does.
 */
async function hasActiveTeacherRole(
  tx: Prisma.TransactionClient,
  teacherId: string,
) {
  const [role] = await tx.$queryRaw<{ id: string }[]>`
    SELECT ur.id FROM user_roles ur
    JOIN roles r ON r.id = ur.role_id
    JOIN users u ON u.id = ur.user_id
    WHERE ur.user_id = ${teacherId}::uuid AND ur.revoked_at IS NULL
      AND r.code = 'TCH' AND r.status = 'ACTIVE' AND u.account_status = 'ACTIVE'
    LIMIT 1
    FOR SHARE OF ur
  `;
  return Boolean(role);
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
    @Inject(RESTRICTED_START_APPROVED)
    private readonly restrictedStartApproved: boolean,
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
    const opened = await this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, teacherId, id);
      const row = await this.lockOwned(tx, teacherId, id);
      if (row.state !== 'CREATED' || row.opened)
        throw new ConflictException(
          'Only an unstarted classroom can be started',
        );

      // TODO(D04 S0, S6): the product owner approved B2 and S6 option A, but
      // teacher-triggered APPLY stays disabled until the decision log records
      // supervisor and NET confirmation (see restricted-start-approval.ts).
      // Until then a restricted class never starts. Once approved, it goes to
      // startRestricted (APPLY, verification, opening gate) after this
      // transaction, which holds no lock during AdGuard calls.
      if (row.profile) {
        if (!this.restrictedStartApproved)
          throw new ConflictException(
            'Restriction enforcement has not been verified',
          );
        return null;
      }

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
      const changed = await tx.classroomSession.updateMany({
        where: {
          id,
          teacherId,
          classroomState: 'CREATED',
          scope: this.networkScopes.teacherScope(teacherId),
          joinCodeExpiresAt: { gt: openedAt },
        },
        data: { classroomState: 'OPEN', openedAt },
      });
      if (!changed.count)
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
    return opened ?? this.startRestricted(teacherId, id);
  }

  /**
   * D04 opening gate (T16.96, rebuilt; plan section 5). Opens a restricted
   * classroom only on the lease that the given APPLY verified for it, and only
   * while every opening condition holds. Nothing is written unless the class
   * opens; a refusal leaves it CREATED with its restrictions in place, and the
   * teacher cancels it to restore them (D04 item 6).
   *
   * Lock order matches lease acquisition: scope, classroom, target advisory
   * lock. While the target ownership row exists (an operation, a manual
   * restore or recovery is running) the gate refuses, so it cannot open a
   * class whose restrictions are being changed.
   *
   * Reached through start() only while RESTRICTED_START_APPROVED is true
   * (D04 S0, S6); startRestricted() runs APPLY first.
   */
  async openRestrictedClassroom(
    teacherId: string,
    id: string,
    applyOperationId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, teacherId, id);
      const row = await this.lockOwned(tx, teacherId, id);
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtext(${ADGUARD_MVP_TARGET}))::text
      `;
      const now = new Date();

      const own = await tx.policyLease.findFirst({
        where: {
          classroomSessionId: id,
          leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
        },
        orderBy: { createdAt: 'desc' },
        select: { leaseState: true },
      });
      const refuse = (reason: ClassroomOpenRefusalReason, message: string) => {
        const body: ClassroomOpenRefusal = {
          code: 'CLASSROOM_OPEN_REFUSED',
          reason,
          message,
          classroomState: row.state as ClassroomOpenRefusal['classroomState'],
          ...restrictionView(own?.leaseState, row.state),
        };
        return new ConflictException(body);
      };

      if (row.state !== 'CREATED' || row.opened || !row.profile)
        throw refuse(
          'CLASSROOM_STATE_CHANGED',
          'Only an unstarted restricted classroom can be opened',
        );

      if (!(await hasActiveTeacherRole(tx, teacherId)))
        throw refuse('ACCESS_DENIED', 'Teacher access is not active');

      if (await tx.policyTargetOwnership.count())
        throw refuse(
          'TARGET_OWNED',
          'A network operation or recovery is in progress',
        );

      const leases = await tx.policyLease.findMany({
        where: { leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] } },
        take: 2,
        select: {
          classroomSessionId: true,
          scopeId: true,
          policyVersionId: true,
          leaseState: true,
          expiresAt: true,
          operations: {
            orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: {
              operationId: true,
              action: true,
              resultState: true,
              verifiedState: true,
              verifiedAt: true,
            },
          },
        },
      });
      const lease = leases.length === 1 ? leases[0] : null;
      if (
        !lease ||
        lease.classroomSessionId !== id ||
        lease.scopeId !== row.scopeId ||
        lease.leaseState !== 'VERIFIED'
      )
        throw refuse(
          'LEASE_NOT_VERIFIED',
          "The classroom's restrictions are not verified",
        );

      const operation = lease.operations[0];
      if (
        operation?.operationId !== applyOperationId ||
        operation.action !== 'APPLY' ||
        operation.resultState !== 'COMPLETED' ||
        operation.verifiedState !== 'VERIFIED' ||
        operation.verifiedAt === null
      )
        throw refuse(
          'VERIFICATION_NOT_CURRENT',
          'The restrictions were not verified by this start',
        );

      const approved = await tx.policyVersion.findFirst({
        where: {
          profileId: row.profile,
          profile: { status: 'ACTIVE' },
          approvals: { some: { scopeId: row.scopeId } },
        },
        orderBy: { versionNumber: 'desc' },
        select: { id: true },
      });
      if (approved?.id !== lease.policyVersionId)
        throw refuse(
          'PROFILE_CHANGED',
          "The classroom's restriction profile or its approval changed",
        );

      // TODO(D04 S2): the minimum is a proposed default, not approved.
      const minimumMs =
        (this.config.get<number>('POLICY_OPEN_MIN_LEASE_MINUTES') ?? 15) *
        60_000;
      if (lease.expiresAt.getTime() - now.getTime() < minimumMs)
        throw refuse(
          'LEASE_EXPIRING',
          'The restrictions expire too soon to open the class',
        );

      if (
        await tx.classroomSession.findFirst({
          where: {
            id: { not: id },
            classroomState: { in: ['OPEN', 'ENDING'] },
          },
          select: { id: true },
        })
      )
        throw refuse(
          'OTHER_CLASSROOM_OPEN',
          'Another classroom is open or ending',
        );

      const code = await tx.classroomSession.findUniqueOrThrow({
        where: { id },
        select: { joinCodeExpiresAt: true },
      });
      if (code.joinCodeExpiresAt <= now)
        throw refuse('JOIN_CODE_EXPIRED', 'The joining code has expired');

      const opened = await tx.classroomSession.updateMany({
        where: {
          id,
          teacherId,
          classroomState: 'CREATED',
          openedAt: null,
          scope: this.networkScopes.teacherScope(teacherId),
          joinCodeExpiresAt: { gt: now },
        },
        data: { classroomState: 'OPEN', openedAt: now },
      });
      if (!opened.count)
        throw refuse(
          'SCOPE_ACCESS_DENIED',
          'Network scope access is not active',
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

  /**
   * D04 (B2) restricted Start: pre-check, teacher APPLY with verification,
   * then the opening gate (plan sections 2, 7, 9 and 10). Each step is its own
   * short transaction; no database lock is held during AdGuard calls, and
   * every step re-checks the class. APPLY and RESTORE are never retried here.
   *
   * TODO(D04 S0, S6): start() calls this only while RESTRICTED_START_APPROVED
   * is true. It stays false until the decision log records supervisor and NET
   * confirmation of S0 and S6, and NET's acknowledgement that AdGuard
   * filtering is network-wide.
   */
  async startRestricted(teacherId: string, id: string) {
    // 1. Pre-check under the scope and class locks. Nothing is written, and
    // AdGuard is not contacted if any check fails.
    await this.db.$transaction(async (tx) => {
      await this.lockOwnedScope(tx, teacherId, id);
      const row = await this.lockOwned(tx, teacherId, id);
      const lease = await tx.policyLease.findFirst({
        where: {
          classroomSessionId: id,
          leaseState: { in: [...ACTIVE_POLICY_LEASE_STATES] },
        },
        orderBy: { createdAt: 'desc' },
        select: { leaseState: true },
      });
      const refuse = (
        code: ClassroomStartRefusalCode,
        status: HttpStatus,
        reason: string | null = null,
      ) =>
        startRefusal(
          {
            code,
            outcome: 'NOT_ATTEMPTED',
            reason,
            classroomState:
              row.state as ClassroomStartRefusal['classroomState'],
            ...restrictionView(lease?.leaseState, row.state),
          },
          status,
        );
      if (row.state !== 'CREATED' || row.opened || !row.profile)
        throw refuse('CLASSROOM_NOT_STARTABLE', HttpStatus.CONFLICT);
      // A repeated Start never sends a second APPLY (plan section 9).
      if (lease)
        throw refuse('RESTRICTIONS_ALREADY_PRESENT', HttpStatus.CONFLICT);
      if (!(await hasActiveTeacherRole(tx, teacherId)))
        throw refuse('ACCESS_DENIED', HttpStatus.FORBIDDEN);
      if (
        !(await tx.enforcementScope.count({
          where: {
            id: row.scopeId,
            ...this.networkScopes.teacherScope(teacherId),
          },
        }))
      )
        throw refuse('SCOPE_ACCESS_DENIED', HttpStatus.FORBIDDEN);
      const code = await tx.classroomSession.findUniqueOrThrow({
        where: { id },
        select: { joinCodeExpiresAt: true },
      });
      if (code.joinCodeExpiresAt <= new Date())
        throw refuse('JOIN_CODE_EXPIRED', HttpStatus.CONFLICT);
      // TODO(D06/D07): interim shared-target rule. Lease acquisition and the
      // gate re-check it under the target lock; this avoids contacting AdGuard.
      if (
        await tx.classroomSession.findFirst({
          where: {
            id: { not: id },
            classroomState: { in: ['OPEN', 'ENDING'] },
          },
          select: { id: true },
        })
      )
        throw refuse('OTHER_CLASSROOM_OPEN', HttpStatus.CONFLICT);
    });

    // 2. APPLY and verify the pinned profile through the teacher entry point,
    // which re-checks every authorization rule at lease acquisition.
    const operationId = classStartOperationId();
    let applied: PolicyOperationStatusResponse;
    try {
      applied = await this.policyOperations.applyForClassroomStart(
        teacherId,
        id,
        operationId,
      );
    } catch (error) {
      await this.settlePendingCancellation(teacherId, id);
      throw await this.startFailure(id, operationId, error);
    }
    if (applied.lease.leaseState !== 'VERIFIED') {
      await this.settlePendingCancellation(teacherId, id);
      throw await this.startFailure(id, operationId, null);
    }

    // 3. Open only on the lease this Start verified.
    try {
      return await this.openRestrictedClassroom(teacherId, id, operationId);
    } catch (error) {
      await this.settlePendingCancellation(teacherId, id);
      throw await this.startFailure(id, operationId, error);
    }
  }

  /**
   * A Cancel that arrived while this Start owned the AdGuard target left the
   * class ENDING with its cancellation PENDING (the restore found the target
   * busy). Once the Start has released the target, finish that cancellation
   * here, through the same path Cancel uses: an owner-checked restore of this
   * class's lease only, verified before the class is ENDED, and never re-sent
   * when the lease is UNRESOLVED. Without a pending cancellation, or if the
   * restore is not verified, nothing more happens: the class stays ENDING and
   * the teacher's next Cancel (or recovery) completes it.
   */
  private async settlePendingCancellation(teacherId: string, id: string) {
    try {
      const scopeId = await this.db.$transaction(async (tx) => {
        await this.lockOwnedScope(tx, teacherId, id);
        const row = await this.lockOwned(tx, teacherId, id);
        return (await findPendingCancellation(tx, id)) ? row.scopeId : null;
      });
      if (scopeId) await this.resumeCancellation(teacherId, id, scopeId);
    } catch {
      // Best effort: the cancellation stays PENDING and the Start's refusal
      // reports the state that is actually recorded.
    }
  }

  /**
   * Describes a restricted Start that did not open, from what is recorded
   * now rather than from the error alone: a class cancelled meanwhile may
   * already have been restored. Restrictions are reported active only when
   * verified.
   */
  private async startFailure(
    id: string,
    operationId: string,
    error: unknown,
  ): Promise<HttpException> {
    const [row, operation] = await Promise.all([
      this.db.classroomSession.findUniqueOrThrow({
        where: { id },
        include: relations,
      }),
      this.db.policyOperation.findFirst({
        where: { operationId, policyLease: { classroomSessionId: id } },
        select: { policyLease: { select: { leaseState: true } } },
      }),
    ]);
    const underlying = errorCode(error);
    const body = error instanceof HttpException ? error.getResponse() : null;
    const gateReason =
      underlying === 'CLASSROOM_OPEN_REFUSED' && typeof body === 'object'
        ? ((body as { reason?: string }).reason ?? null)
        : null;
    const view = {
      classroomState:
        row.classroomState as ClassroomStartRefusal['classroomState'],
      ...restrictionView(row.policyLeases[0]?.leaseState, row.classroomState),
    };
    const leaseState = operation?.policyLease.leaseState;

    if (!operation) {
      // No operation row: this Start wrote nothing to AdGuard.
      if (underlying && REFUSED_BEFORE_APPLY.has(underlying))
        return startRefusal(
          {
            ...view,
            code: underlying as ClassroomStartRefusalCode,
            outcome: 'NOT_ATTEMPTED',
            reason: underlying,
          },
          error instanceof HttpException
            ? error.getStatus()
            : HttpStatus.CONFLICT,
        );
      return startRefusal(
        {
          ...view,
          code: 'RESTRICTION_APPLY_FAILED',
          outcome: 'NO_CHANGE',
          reason: underlying,
        },
        error instanceof HttpException && error.getStatus() === 503
          ? HttpStatus.SERVICE_UNAVAILABLE
          : HttpStatus.CONFLICT,
      );
    }
    if (leaseState === 'APPLYING' || leaseState === 'UNRESOLVED')
      return startRefusal(
        {
          ...view,
          code: 'RESTRICTION_OUTCOME_UNCERTAIN',
          outcome: 'OUTCOME_UNCERTAIN',
          reason: underlying,
          requiredAction:
            row.classroomState === 'CREATED' ? 'NETWORK_ADMIN_REQUIRED' : null,
        },
        HttpStatus.CONFLICT,
      );
    if (leaseState === 'DEGRADED')
      return startRefusal(
        {
          ...view,
          code: 'RESTRICTION_VERIFICATION_FAILED',
          outcome: 'NOT_VERIFIED',
          reason: underlying,
        },
        HttpStatus.CONFLICT,
      );
    if (leaseState === 'VERIFIED')
      return startRefusal(
        {
          ...view,
          code: 'CLASSROOM_OPEN_REFUSED',
          outcome: 'APPLIED_NOT_OPENED',
          reason: gateReason ?? underlying,
        },
        HttpStatus.CONFLICT,
      );
    // RESTORING, RESTORED or released: the class was closed while starting.
    return startRefusal(
      {
        ...view,
        code: 'CLASSROOM_NOT_STARTABLE',
        outcome: leaseState === 'RESTORED' ? 'RESTORED' : 'OUTCOME_UNCERTAIN',
        reason: gateReason ?? underlying,
      },
      HttpStatus.CONFLICT,
    );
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
    if (result === 'CANCELLED') return;
    // A teacher's Start still owns the target: it finishes this cancellation
    // when its APPLY ends (see settlePendingCancellation).
    const starting =
      result === 'TARGET_BUSY' &&
      (await this.db.policyLease.count({
        where: {
          classroomSessionId: id,
          leaseState: 'APPLYING',
          operations: {
            some: {
              action: 'APPLY',
              operationId: { startsWith: 'class-start-' },
            },
          },
        },
      })) > 0;
    throw cancellationPending(result, starting);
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
function cancellationPending(outcome: ClosingRestoreOutcome, starting = false) {
  if (starting)
    return new ConflictException({
      code: 'NETWORK_RESTORE_PENDING',
      message:
        'The class is still starting. It will be cancelled and its restrictions removed when the start finishes',
      completesAfterStart: true,
    });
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
