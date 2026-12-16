import { ConfigService } from '@nestjs/config';
import { RedisService } from './redis.service';

describe('RedisService throttling', () => {
  const createService = () =>
    new RedisService(
      new ConfigService({
        REDIS_HOST: 'localhost',
        REDIS_PORT: 6379,
      }),
    );

  it('rejects joins while the Redis connection is unavailable', async () => {
    await expect(
      createService().admissionRetryAfter('127.0.0.1', 30, 60),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'ADMISSION_UNAVAILABLE' },
    });
  });

  it('fails closed with an explicit unavailable response when Redis is down', async () => {
    const service = createService();
    const client = Reflect.get(service, 'client') as {
      eval: (...args: unknown[]) => Promise<unknown>;
    };
    jest.spyOn(client, 'eval').mockRejectedValue(new Error('offline'));

    await expect(
      service.loginRetryAfter('127.0.0.1', 'hashed-user-key', 120, 60, 10, 300),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'AUTH_SERVICE_UNAVAILABLE' },
    });
  });
});
