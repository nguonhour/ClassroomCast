import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { Prisma } from '@prisma/client';
import type {
  CreateStaffRequest,
  InitialStaffRole,
  CreatedStaffRecord,
  StaffAccountRecord,
  UpdateStaffRequest,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { RealtimeServer } from '../realtime/realtime.server';

const STAFF_ACCOUNT = {
  id: true,
  username: true,
  fullName: true,
  email: true,
  accountStatus: true,
  roleAssignments: {
    where: { revokedAt: null, role: { status: 'ACTIVE' } },
    orderBy: { role: { code: 'asc' } },
    select: { role: { select: { code: true } } },
  },
} satisfies Prisma.UserSelect;

function toStaffAccount({
  roleAssignments,
  accountStatus,
  ...user
}: Prisma.UserGetPayload<{
  select: typeof STAFF_ACCOUNT;
}>): StaffAccountRecord {
  return {
    ...user,
    accountStatus: accountStatus as StaffAccountRecord['accountStatus'],
    roles: roleAssignments.map(({ role }) => role.code),
  };
}

/** A duplicate username or email, as a 409. Other errors pass through. */
function identityConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
    ? new ConflictException({ code: 'STAFF_IDENTITY_EXISTS' })
    : error;
}

// TODO(D14): who may grant or remove SYS is unresolved, so no endpoint does.
const ASSIGNABLE_ROLES: InitialStaffRole[] = ['TCH', 'NET'];

function requireAssignable(roles: string[]) {
  if (roles.some((role) => !ASSIGNABLE_ROLES.some((code) => code === role))) {
    throw new ForbiddenException({ code: 'ROLE_ASSIGNMENT_DENIED' });
  }
}

@Injectable()
export class StaffAdministrationService {
  constructor(
    private readonly db: PrismaService,
    private readonly realtime: RealtimeServer,
  ) {}

  /** Every staff account with its current roles. Students have no accounts. */
  async list(): Promise<StaffAccountRecord[]> {
    const users = await this.db.user.findMany({
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
      select: STAFF_ACCOUNT,
    });
    return users.map(toStaffAccount);
  }

  /** Changes a name or email. Roles, status and passwords are not editable. */
  async update(
    actorUserId: string,
    staffId: string,
    input: UpdateStaffRequest,
  ): Promise<StaffAccountRecord> {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.requireSys(tx, actorUserId);
        const current = await tx.user.findUnique({
          where: { id: staffId },
          select: STAFF_ACCOUNT,
        });
        if (!current) throw new NotFoundException({ code: 'STAFF_NOT_FOUND' });
        const changed =
          (input.fullName !== undefined &&
            input.fullName !== current.fullName) ||
          (input.email !== undefined && input.email !== current.email);
        if (!changed) return toStaffAccount(current);

        const user = await tx.user.update({
          where: { id: staffId },
          data: { fullName: input.fullName, email: input.email },
          select: STAFF_ACCOUNT,
        });
        await tx.auditEvent.create({
          data: {
            actorKind: 'USER',
            actorUserId,
            action: 'EDIT_STAFF',
            outcome: 'CONFIRMED',
            operationId: staffId,
          },
        });
        return toStaffAccount(user);
      });
    } catch (error) {
      throw identityConflict(error);
    }
  }

  /** Disables an account and signs it out everywhere. */
  async disable(
    actorUserId: string,
    staffId: string,
  ): Promise<StaffAccountRecord> {
    const account = await this.db.$transaction(async (tx) => {
      // Lock both accounts, always in the same order, so two administrators
      // cannot disable each other at once. Sign-in takes the same lock.
      await tx.$queryRaw`
        SELECT id FROM users
        WHERE id IN (${actorUserId}::uuid, ${staffId}::uuid)
        ORDER BY id FOR UPDATE`;
      await this.requireSys(tx, actorUserId);
      const current = await tx.user.findUnique({
        where: { id: staffId },
        select: STAFF_ACCOUNT,
      });
      if (!current) throw new NotFoundException({ code: 'STAFF_NOT_FOUND' });
      if (current.id === actorUserId) {
        throw new ConflictException({ code: 'CANNOT_DISABLE_SELF' });
      }
      if (current.accountStatus === 'DISABLED') return toStaffAccount(current);

      const now = new Date();
      const user = await tx.user.update({
        where: { id: staffId },
        data: { accountStatus: 'DISABLED' },
        select: STAFF_ACCOUNT,
      });
      await tx.authSession.updateMany({
        where: { userId: staffId, revokedAt: null },
        data: { revokedAt: now, revocationReason: 'ACCOUNT_DISABLED' },
      });
      await tx.authSessionToken.updateMany({
        where: { authSession: { userId: staffId }, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId,
          action: 'DISABLE_STAFF',
          outcome: 'CONFIRMED',
          operationId: staffId,
        },
      });
      return toStaffAccount(user);
    });
    // Close their open live connections now, not at the next timed check.
    await this.realtime.refreshTeacherRooms(account.id);
    return account;
  }

  /** Sets which assignable roles an account holds, keeping the history. */
  async assignRoles(
    actorUserId: string,
    staffId: string,
    roles: InitialStaffRole[],
  ): Promise<StaffAccountRecord> {
    requireAssignable(roles);
    const account = await this.db.$transaction(async (tx) => {
      // One role change at a time per account, and none by an administrator
      // who is being disabled.
      await tx.$queryRaw`
        SELECT id FROM users
        WHERE id IN (${actorUserId}::uuid, ${staffId}::uuid)
        ORDER BY id FOR UPDATE`;
      await this.requireSys(tx, actorUserId);
      const current = await tx.user.findUnique({
        where: { id: staffId },
        select: STAFF_ACCOUNT,
      });
      if (!current) throw new NotFoundException({ code: 'STAFF_NOT_FOUND' });

      const held = await tx.userRole.findMany({
        where: {
          userId: staffId,
          revokedAt: null,
          role: { code: { in: ASSIGNABLE_ROLES } },
        },
        select: { id: true, role: { select: { code: true } } },
      });
      const added = roles.filter(
        (code) => !held.some(({ role }) => role.code === code),
      );
      const removed = held.filter(
        ({ role }) => !roles.some((code) => code === role.code),
      );
      if (!added.length && !removed.length) return toStaffAccount(current);

      const available = await tx.role.findMany({
        where: { code: { in: added }, status: 'ACTIVE' },
        select: { id: true },
      });
      if (available.length !== added.length) {
        throw new ConflictException({ code: 'STAFF_ROLE_UNAVAILABLE' });
      }
      await tx.userRole.updateMany({
        where: { id: { in: removed.map(({ id }) => id) } },
        data: { revokedAt: new Date(), revokedBy: actorUserId },
      });
      await tx.userRole.createMany({
        data: available.map(({ id }) => ({
          userId: staffId,
          roleId: id,
          assignedBy: actorUserId,
        })),
      });
      await tx.auditEvent.create({
        data: {
          actorKind: 'USER',
          actorUserId,
          action: 'CHANGE_STAFF_ROLES',
          outcome: 'CONFIRMED',
          operationId: staffId,
        },
      });
      const user = await tx.user.findUniqueOrThrow({
        where: { id: staffId },
        select: STAFF_ACCOUNT,
      });
      return toStaffAccount(user);
    });
    // A removed teacher role also leaves that teacher's live class updates.
    await this.realtime.refreshTeacherRooms(account.id);
    return account;
  }

  async create(
    actorUserId: string,
    input: CreateStaffRequest,
  ): Promise<CreatedStaffRecord> {
    if (!input.roles.length) {
      throw new ForbiddenException({ code: 'ROLE_ASSIGNMENT_DENIED' });
    }
    requireAssignable(input.roles);
    const passwordHash = await hash(input.password);
    try {
      return await this.db.$transaction(async (tx) => {
        await this.requireSys(tx, actorUserId);

        const roles = await tx.role.findMany({
          where: { code: { in: input.roles }, status: 'ACTIVE' },
          select: { id: true },
        });
        if (roles.length !== input.roles.length) {
          throw new ConflictException({ code: 'STAFF_ROLE_UNAVAILABLE' });
        }

        const user = await tx.user.create({
          data: {
            username: input.username,
            email: input.email ?? null,
            fullName: input.fullName,
            passwordHash,
            accountStatus: 'ACTIVE',
            roleAssignments: {
              create: roles.map(({ id }) => ({
                roleId: id,
                assignedBy: actorUserId,
              })),
            },
          },
          select: {
            id: true,
            username: true,
            email: true,
            fullName: true,
            accountStatus: true,
          },
        });
        await tx.auditEvent.create({
          data: {
            actorKind: 'USER',
            actorUserId,
            action: 'CREATE_STAFF',
            outcome: 'CONFIRMED',
            operationId: user.id,
          },
        });
        return {
          ...user,
          username: input.username,
          accountStatus: 'ACTIVE',
          roles: input.roles,
        };
      });
    } catch (error) {
      throw identityConflict(error);
    }
  }

  private async requireSys(tx: Prisma.TransactionClient, userId: string) {
    const authorized = await tx.user.count({
      where: {
        id: userId,
        accountStatus: 'ACTIVE',
        roleAssignments: {
          some: { revokedAt: null, role: { code: 'SYS', status: 'ACTIVE' } },
        },
      },
    });
    if (!authorized) throw new ForbiddenException({ code: 'ACCESS_DENIED' });
  }
}
