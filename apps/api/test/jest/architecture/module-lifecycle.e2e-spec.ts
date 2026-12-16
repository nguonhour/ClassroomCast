import { Test } from '@nestjs/testing';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/common/database/prisma.service';
import { RedisService } from '../../../src/common/database/redis.service';
import { StaffSessionCleanupService } from '../../../src/modules/auth/staff-session-cleanup.service';
import { RealtimeServer } from '../../../src/modules/realtime/realtime.server';

it('starts and stops each shared resource once per application', async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = fixture.createNestApplication();
  const prisma = app.get(PrismaService);
  const redis = app.get(RedisService);
  const cleanup = app.get(StaffSessionCleanupService);
  const realtime = app.get(RealtimeServer);
  const initialCleanup = jest.spyOn(cleanup, 'cleanupExpiredSessions');
  const starts = [
    jest.spyOn(prisma, 'onModuleInit'),
    jest.spyOn(redis, 'onModuleInit'),
    jest.spyOn(cleanup, 'onModuleInit'),
    jest.spyOn(realtime, 'onApplicationBootstrap'),
  ];
  const stops = [
    jest.spyOn(prisma, 'onModuleDestroy'),
    jest.spyOn(redis, 'onModuleDestroy'),
    jest.spyOn(cleanup, 'onModuleDestroy'),
    jest.spyOn(realtime, 'onModuleDestroy'),
  ];
  try {
    await app.init();
    // The startup job runs asynchronously. Let its transaction finish before teardown.
    expect(initialCleanup).toHaveBeenCalledTimes(1);
    await expect(
      initialCleanup.mock.results[0].value,
    ).resolves.toBeGreaterThanOrEqual(0);
    for (const resource of [
      PrismaService,
      RedisService,
      StaffSessionCleanupService,
      RealtimeServer,
    ]) {
      expect(app.get(resource, { each: true })).toHaveLength(1);
    }
    for (const start of starts) expect(start).toHaveBeenCalledTimes(1);
  } finally {
    await app.close();
  }
  for (const stop of stops) expect(stop).toHaveBeenCalledTimes(1);
});
