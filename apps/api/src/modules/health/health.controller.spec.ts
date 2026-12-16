import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { Test } from '@nestjs/testing';

describe('HealthController', () => {
  it('returns the health response with a successful status when dependencies are up', async () => {
    const health = {
      status: 'ok' as const,
      checks: {
        database: 'up' as const,
        redis: 'up' as const,
        livekit: 'up' as const,
      },
    };
    const healthService = {
      check: jest.fn<Promise<typeof health>, []>().mockResolvedValue(health),
    };
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: HealthService, useValue: healthService }],
    }).compile();
    const controller = moduleRef.get(HealthController);

    await controller.check(response);

    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(health);
  });
});
