import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import type { StaffSessionRecord } from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { SecurityEventsService } from '../../common/security/security-events.service';

const LAST_USED_UPDATE_INTERVAL_MS = 5 * 60 * 1000;
export const STAFF_SESSION_RETENTION_DAYS = 90;

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class StaffSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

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
          lastUsedAt: new Date(),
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

  async renew(presented: string) {
    const hash = tokenHash(presented);
    let reuseDetected = false;
    const credentials = await this.prisma.$transaction(async (tx) => {
      // Serialize rotation and logout on the same session before reading token state.
      const [session] = await tx.$queryRaw<
        { id: string; userId: string; expiresAt: Date }[]
      >`
        SELECT s.id, s.user_id AS "userId", s.expires_at AS "expiresAt"
        FROM auth_sessions s
        JOIN auth_session_tokens t ON t.auth_session_id = s.id
        JOIN users u ON u.id = s.user_id
        WHERE t.token_hash = ${hash} AND s.revoked_at IS NULL AND u.account_status = 'ACTIVE'
        FOR UPDATE OF s`;
      const now = new Date();
      if (!session || session.expiresAt <= now) return null;
      const token = await tx.authSessionToken.findUniqueOrThrow({
        where: { tokenHash: hash },
      });
      if (token.usedAt) {
        reuseDetected = true;
        await tx.authSession.update({
          where: { id: session.id },
          data: { revokedAt: now, revocationReason: 'TOKEN_REUSE' },
        });
        await tx.authSessionToken.updateMany({
          where: { authSessionId: session.id, revokedAt: null },
          data: { revokedAt: now },
        });
        return null; // Commit revocation before returning 401.
      }
      if (token.revokedAt || token.expiresAt <= now) return null;
      const refreshToken = randomBytes(32).toString('base64url');
      await tx.authSessionToken.update({
        where: { id: token.id },
        data: { usedAt: now },
      });
      await tx.authSessionToken.create({
        data: {
          authSessionId: session.id,
          tokenHash: tokenHash(refreshToken),
          expiresAt: session.expiresAt,
        },
      });
      return {
        userId: session.userId,
        sessionId: session.id,
        expiresAt: session.expiresAt,
        refreshToken,
      };
    });
    if (reuseDetected) {
      this.securityEvents.record({ event: 'auth.refresh.reuse_detected' });
    }
    if (!credentials)
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED' });
    return credentials;
  }

  async revoke(refreshToken: string) {
    const hash = tokenHash(refreshToken);
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const [session] = await tx.$queryRaw<
        { id: string; expiresAt: Date; revokedAt: Date | null }[]
      >`
        SELECT s.id, s.expires_at AS "expiresAt", s.revoked_at AS "revokedAt"
        FROM auth_sessions s
        JOIN auth_session_tokens t ON t.auth_session_id = s.id
        WHERE t.token_hash = ${hash}
        FOR UPDATE OF s`;
      if (!session) return 'unknown' as const;
      return this.revokeLockedSession(tx, session, now);
    });
    if (result === 'revoked')
      this.securityEvents.record({
        event: 'auth.session.revoked',
        method: 'refresh',
      });
    return result;
  }

  async revokeBySession(userId: string, sessionId: string) {
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const [session] = await tx.$queryRaw<
        { id: string; expiresAt: Date; revokedAt: Date | null }[]
      >`
        SELECT id, expires_at AS "expiresAt", revoked_at AS "revokedAt"
        FROM auth_sessions
        WHERE id = ${sessionId}::uuid AND user_id = ${userId}::uuid
        FOR UPDATE`;
      if (!session) return 'unknown' as const;
      return this.revokeLockedSession(tx, session, now);
    });
    if (result === 'revoked')
      this.securityEvents.record({
        event: 'auth.session.revoked',
        method: 'access',
      });
    return result;
  }

  async listForUser(
    userId: string,
    currentSessionId: string,
    now = new Date(),
  ): Promise<StaffSessionRecord[]> {
    const retentionCutoff = new Date(
      now.getTime() - STAFF_SESSION_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    const sessions = await this.prisma.authSession.findMany({
      where: {
        userId,
        OR: [
          { expiresAt: { gt: retentionCutoff } },
          { revokedAt: { gt: retentionCutoff } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        createdAt: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
      },
    });

    return sessions.map((session) => ({
      id: session.id,
      createdAt: session.createdAt.toISOString(),
      lastUsedAt: session.lastUsedAt?.toISOString() ?? null,
      expiresAt: session.expiresAt.toISOString(),
      revokedAt: session.revokedAt?.toISOString() ?? null,
      status: session.revokedAt
        ? 'revoked'
        : session.expiresAt <= now
          ? 'expired'
          : 'active',
      isCurrent: session.id === currentSessionId,
    }));
  }

  async revokeOtherSession(
    userId: string,
    currentSessionId: string,
    targetSessionId: string,
  ) {
    if (targetSessionId === currentSessionId) {
      throw new ConflictException({ code: 'CURRENT_SESSION' });
    }

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const [session] = await tx.$queryRaw<
        { id: string; expiresAt: Date; revokedAt: Date | null }[]
      >`
        SELECT id, expires_at AS "expiresAt", revoked_at AS "revokedAt"
        FROM auth_sessions
        WHERE id = ${targetSessionId}::uuid AND user_id = ${userId}::uuid
        FOR UPDATE`;
      if (!session) throw new NotFoundException({ code: 'SESSION_NOT_FOUND' });
      return this.revokeLockedSession(tx, session, now, 'SELF_SERVICE');
    });
    if (result === 'revoked') {
      this.securityEvents.record({
        event: 'auth.session.revoked',
        method: 'session_management',
      });
    }
  }

  private async revokeLockedSession(
    tx: Prisma.TransactionClient,
    session: { id: string; expiresAt: Date; revokedAt: Date | null },
    now: Date,
    reason: 'LOGOUT' | 'SELF_SERVICE' = 'LOGOUT',
  ) {
    if (session.revokedAt || session.expiresAt <= now)
      return 'inactive' as const;

    await tx.authSession.update({
      where: { id: session.id },
      data: { revokedAt: now, revocationReason: reason },
    });
    await tx.authSessionToken.updateMany({
      where: { authSessionId: session.id, revokedAt: null },
      data: { revokedAt: now },
    });
    return 'revoked' as const;
  }

  async currentUser(userId: string, sessionId: string) {
    const now = new Date();
    await this.prisma.authSession.updateMany({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
        OR: [
          { lastUsedAt: null },
          {
            lastUsedAt: {
              lte: new Date(now.getTime() - LAST_USED_UPDATE_INTERVAL_MS),
            },
          },
        ],
      },
      data: { lastUsedAt: now },
    });
    const session = await this.prisma.authSession.findFirst({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
        user: { accountStatus: 'ACTIVE' },
      },
      select: {
        expiresAt: true,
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
      user: {
        id,
        username,
        fullName,
        roles: roleAssignments.map(({ role }) => role.code).sort(),
      },
      sessionExpiresAt: session.expiresAt,
    };
  }
}
