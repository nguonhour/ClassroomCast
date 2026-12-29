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

  /**
   * Generic short-lived JSON storage. Every key expires; callers own their
   * key namespace. These throw when Redis is unavailable so callers can map
   * the failure to their own error code.
   */
  async getJson<T>(key: string): Promise<T | null> {
    this.requireReady();
    const raw = await this.client.get(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  }

  async setJson(key: string, value: unknown, ttlMs: number): Promise<void> {
    this.requireReady();
    await this.client.set(key, JSON.stringify(value), {
      PX: Math.max(1, Math.trunc(ttlMs)),
    });
  }

  /** Stores the value only when the key is absent; true when it was stored. */
  async setJsonIfAbsent(
    key: string,
    value: unknown,
    ttlMs: number,
  ): Promise<boolean> {
    this.requireReady();
    const result = await this.client.set(key, JSON.stringify(value), {
      NX: true,
      PX: Math.max(1, Math.trunc(ttlMs)),
    });
    return result === 'OK';
  }

  /** Deletes the key only while it still holds `expected`; true when deleted. */
  async deleteJsonIfEquals(key: string, expected: unknown): Promise<boolean> {
    this.requireReady();
    const deleted = await this.client.eval(
      `if redis.call('GET', KEYS[1]) == ARGV[1] then
         return redis.call('DEL', KEYS[1])
       end
       return 0`,
      { keys: [key], arguments: [JSON.stringify(expected)] },
    );
    return deleted === 1;
  }

  private requireReady(): void {
    if (!this.client.isReady) throw new Error('Redis unavailable');
  }

  async ping(): Promise<void> {
    const result = await this.client.ping();
    if (result !== 'PONG') {
      throw new Error(`Unexpected Redis ping response: ${result}`);
    }
  }
}
