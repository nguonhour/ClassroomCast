import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from 'redis';

// Reserve a slot and set its expiry atomically. Rejected attempts never extend the window.
const retryScript = `local function retry_after(key, limit, window)
  local count = redis.call('INCR', key)
  if count == 1 then redis.call('EXPIRE', key, window) end
  if count > tonumber(limit) then
    return math.max(1, math.ceil(redis.call('PTTL', key) / 1000))
  end
  return 0
end`;

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client;

  constructor(config: ConfigService) {
    this.client = createClient({
      socket: {
        host: config.getOrThrow<string>('REDIS_HOST'),
        port: config.getOrThrow<number>('REDIS_PORT'),
      },
    });
    this.client.on('error', () => {
      this.logger.error(
        JSON.stringify({ event: 'infrastructure.redis.connection_error' }),
      );
    });
  }

  async onModuleInit(): Promise<void> {
    await this.client.connect();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }

  // Reserve an attempt before password verification, across all API instances.
  async loginRetryAfter(
    ip: string,
    usernameKey: string,
    ipLimit: number,
    ipWindowSeconds: number,
    usernameLimit: number,
    usernameWindowSeconds: number,
  ): Promise<number> {
    let delay: unknown;
    try {
      delay = await this.client.eval(
        `${retryScript}
         local ip_delay = retry_after(KEYS[1], ARGV[1], ARGV[2])
         local username_delay = retry_after(KEYS[2], ARGV[3], ARGV[4])
         return math.max(ip_delay, username_delay)`,
        {
          keys: [
            `classroomcast:staff-login:ip:${ip}`,
            `classroomcast:staff-login:username:${usernameKey}`,
          ],
          arguments: [
            String(ipLimit),
            String(ipWindowSeconds),
            String(usernameLimit),
            String(usernameWindowSeconds),
          ],
        },
      );
    } catch {
      this.logger.error(
        JSON.stringify({ event: 'auth.login.rate_limit_unavailable' }),
      );
      throw new ServiceUnavailableException({
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }
    if (typeof delay !== 'number') {
      this.logger.error(
        JSON.stringify({ event: 'auth.login.rate_limit_unavailable' }),
      );
      throw new ServiceUnavailableException({
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }
    return delay;
  }

  async admissionRetryAfter(
    ip: string,
    limit: number,
    windowSeconds: number,
  ): Promise<number> {
    try {
      if (!this.client.isReady) throw new Error('Redis unavailable');
      const delay = await this.client.eval(
        `${retryScript}
         return retry_after(KEYS[1], ARGV[1], ARGV[2])`,
        {
          keys: [`classroomcast:admission:ip:${ip}`],
          arguments: [String(limit), String(windowSeconds)],
        },
      );
      if (typeof delay !== 'number')
        throw new Error('Invalid counter response');
      return delay;
    } catch {
      throw new ServiceUnavailableException({ code: 'ADMISSION_UNAVAILABLE' });
    }
  }

  async ping(): Promise<void> {
    const result = await this.client.ping();
    if (result !== 'PONG') {
      throw new Error(`Unexpected Redis ping response: ${result}`);
    }
  }
}
