import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthService } from './health.service';

@Controller('health')
export class AppController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  async check(
    @Res() response: Pick<Response, 'status' | 'json'>,
  ): Promise<void> {
    const health = await this.healthService.check();
    response.status(health.status === 'ok' ? 200 : 503).json(health);
  }
}
