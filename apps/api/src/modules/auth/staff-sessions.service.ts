import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma.service';

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class StaffSessionsService {
  constructor(private readonly prisma: PrismaService) {}

  async issue(userId: string, expiresAt: Date) {
    const refreshToken = randomBytes(32).toString('base64url');
    return this.prisma.$transaction(async (tx) => {
      // Serialize issuance with account disablement after the password check.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          username: true,
          fullName: true,
          accountStatus: true,
          roleAssignments: {
            where: { revokedAt: null, role: { status: 'ACTIVE' } },
            select: { role: { select: { code: true } } },
          },
        },
      });
      if (user?.accountStatus !== 'ACTIVE' || !user.username) {
        throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' });
      }
      const session = await tx.authSession.create({
        data: {
          userId,
          expiresAt,
          tokens: { create: { tokenHash: tokenHash(refreshToken), expiresAt } },
        },
        select: { id: true },
      });
      return {
        sessionId: session.id,
        refreshToken,
        profile: {
          id: user.id,
          username: user.username,
          fullName: user.fullName,
          roles: user.roleAssignments.map(({ role }) => role.code).sort(),
        },
      };
    });
  }

  async revoke(refreshToken: string) {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const token = await tx.authSessionToken.findUnique({
        where: { tokenHash: tokenHash(refreshToken) },
        select: {
          authSessionId: true,
          revokedAt: true,
          usedAt: true,
          expiresAt: true,
        },
      });
      if (!token || token.revokedAt || token.usedAt || token.expiresAt <= now) {
        throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
      }
      const result = await tx.authSession.updateMany({
        where: {
          id: token.authSessionId,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { revokedAt: now, revocationReason: 'LOGOUT' },
      });
      if (!result.count)
        throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
      await tx.authSessionToken.updateMany({
        where: { authSessionId: token.authSessionId, revokedAt: null },
        data: { revokedAt: now },
      });
    });
  }

  async currentUser(userId: string, sessionId: string) {
    const session = await this.prisma.authSession.findFirst({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: { accountStatus: 'ACTIVE' },
      },
      select: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            roleAssignments: {
              where: { revokedAt: null, role: { status: 'ACTIVE' } },
              select: { role: { select: { code: true } } },
            },
          },
        },
      },
    });

    if (!session) {
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    }

    const { id, username, fullName, roleAssignments } = session.user;
    return {
      id,
      username,
      fullName,
      roles: roleAssignments.map(({ role }) => role.code).sort(),
    };
  }
}
