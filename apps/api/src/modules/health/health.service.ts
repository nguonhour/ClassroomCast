import { Injectable, Logger } from '@nestjs/common';
import { LiveKitHealthService } from '../../adapters/livekit/livekit-health.service';
import type { HealthResponse } from '@classroomcast/shared';
import { PrismaService } from '../../common/database/prisma.service';
import { RedisService } from '../../common/database/redis.service';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly livekit: LiveKitHealthService,
  ) {}

  async check(): Promise<HealthResponse> {
    const checks: HealthResponse['checks'] = {
      database: 'down',
      redis: 'down',
      livekit: 'down',
    };

    await Promise.all([
      this.verify('database', async () => {
        await this.prisma.$queryRaw`SELECT 1`;
      }).then((status) => {
        checks.database = status;
      }),
      this.verify('redis', () => this.redis.ping()).then((status) => {
        checks.redis = status;
      }),
      this.verify('livekit', () => this.livekit.check()).then((status) => {
        checks.livekit = status;
      }),
    ]);

    return {
      status: Object.values(checks).every((status) => status === 'up')
        ? 'ok'
        : 'degraded',
      checks,
    };
  }

  private async verify(
    dependency: string,
    action: () => Promise<unknown>,
  ): Promise<'up' | 'down'> {
    try {
      await action();
      return 'up';
    } catch (error) {
      this.logger.error(
        `${dependency} health check failed`,
        error instanceof Error ? error.stack : String(error),
      );
      return 'down';
    }
  }
}
