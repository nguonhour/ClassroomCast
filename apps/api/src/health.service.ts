import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { HealthResponse } from '@classroomcast/shared';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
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
      this.verify('livekit', async () => {
        const url = new URL(this.config.getOrThrow<string>('LIVEKIT_URL'));
        url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
        const response = await fetch(url, {
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) {
          throw new Error(`LiveKit returned HTTP ${response.status}`);
        }
      }).then((status) => {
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
