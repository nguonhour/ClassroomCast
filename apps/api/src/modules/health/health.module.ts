import { LiveKitModule } from '../../adapters/livekit/livekit.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { HealthService } from './health.service';
import { HealthController } from './health.controller';

@Module({
  imports: [DatabaseModule, LiveKitModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
