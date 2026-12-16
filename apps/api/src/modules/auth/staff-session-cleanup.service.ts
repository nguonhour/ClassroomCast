import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../common/database/prisma.service';
import { STAFF_SESSION_RETENTION_DAYS } from './staff-sessions.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = DAY_MS;
const CLEANUP_BATCH_SIZE = 500;

@Injectable()
export class StaffSessionCleanupService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(StaffSessionCleanupService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    this.timer = setInterval(
      () => void this.runScheduledCleanup(),
      CLEANUP_INTERVAL_MS,
    );
    this.timer.unref();
    void this.runScheduledCleanup();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async cleanupExpiredSessions(now = new Date()): Promise<number> {
    const cutoff = new Date(
      now.getTime() - STAFF_SESSION_RETENTION_DAYS * DAY_MS,
    );
    let deleted = 0;

    while (true) {
      const batchDeleted = await this.prisma.$transaction(async (tx) => {
        const sessions = await tx.$queryRaw<{ id: string }[]>`
          SELECT id
          FROM auth_sessions
          WHERE expires_at <= ${cutoff}
            AND (revoked_at IS NULL OR revoked_at <= ${cutoff})
          ORDER BY expires_at
          LIMIT ${CLEANUP_BATCH_SIZE}
          FOR UPDATE SKIP LOCKED`;
        if (sessions.length === 0) return 0;

        const ids = sessions.map(({ id }) => id);
        await tx.authSessionToken.deleteMany({
          where: { authSessionId: { in: ids } },
        });
        const result = await tx.authSession.deleteMany({
          where: { id: { in: ids } },
        });
        return result.count;
      });

      deleted += batchDeleted;
      if (batchDeleted < CLEANUP_BATCH_SIZE) return deleted;
    }
  }

  private async runScheduledCleanup(): Promise<void> {
    try {
      const deleted = await this.cleanupExpiredSessions();
      if (deleted > 0) {
        this.logger.log(
          JSON.stringify({
            event: 'auth.session.cleanup.completed',
            deleted,
            retentionDays: STAFF_SESSION_RETENTION_DAYS,
          }),
        );
      }
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'auth.session.cleanup.failed',
          errorType: error instanceof Error ? error.name : 'unknown',
        }),
      );
    }
  }
}
