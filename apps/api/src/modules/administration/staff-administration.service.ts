import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { Prisma } from '@prisma/client';
import type {
  CreateStaffRequest,
  CreatedStaffRecord,
} from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';

@Injectable()
export class StaffAdministrationService {
  constructor(private readonly db: PrismaService) {}

  async create(
    actorUserId: string,
    input: CreateStaffRequest,
  ): Promise<CreatedStaffRecord> {
    if (
      !input.roles.length ||
      input.roles.some((role) => role !== 'TCH' && role !== 'NET')
    ) {
      throw new ForbiddenException({ code: 'ROLE_ASSIGNMENT_DENIED' });
    }
    const passwordHash = await hash(input.password);
    try {
      return await this.db.$transaction(async (tx) => {
        const authorized = await tx.user.count({
          where: {
            id: actorUserId,
            accountStatus: 'ACTIVE',
            roleAssignments: {
              some: {
                revokedAt: null,
                role: { code: 'SYS', status: 'ACTIVE' },
              },
            },
          },
        });
        if (!authorized)
          throw new ForbiddenException({ code: 'ACCESS_DENIED' });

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
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({ code: 'STAFF_IDENTITY_EXISTS' });
      }
      throw error;
    }
  }
}
