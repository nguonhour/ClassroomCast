import { Controller, Get, Res } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { HealthService } from './health.service';

function healthBody(status: 'ok' | 'degraded') {
  const dependency = { type: 'string', enum: ['up', 'down'] };
  return {
    type: 'object',
    required: ['status', 'checks'],
    properties: {
      status: { type: 'string', enum: [status] },
      checks: {
        type: 'object',
        required: ['database', 'redis', 'livekit'],
        properties: {
          database: dependency,
          redis: dependency,
          livekit: dependency,
        },
      },
    },
  };
}

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @ApiOperation({
    operationId: 'AppController_check',
    summary: 'Check PostgreSQL, Redis, and LiveKit',
  })
  @ApiOkResponse({
    description: 'All dependencies are reachable.',
    schema: healthBody('ok'),
  })
  @ApiServiceUnavailableResponse({
    description: 'At least one dependency is down.',
    schema: healthBody('degraded'),
  })
  @Get()
  async check(
    @Res() response: Pick<Response, 'status' | 'json'>,
  ): Promise<void> {
    const health = await this.healthService.check();
    response.status(health.status === 'ok' ? 200 : 503).json(health);
  }
}
