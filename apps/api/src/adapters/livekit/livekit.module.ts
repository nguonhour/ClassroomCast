import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { LiveKitRoomService } from './livekit-room.service';
import { LiveKitTokenService } from './livekit-token.service';
import { LiveKitHealthService } from './livekit-health.service';

@Module({
  imports: [ConfigurationModule],
  providers: [LiveKitRoomService, LiveKitTokenService, LiveKitHealthService],
  exports: [LiveKitRoomService, LiveKitTokenService, LiveKitHealthService],
})
export class LiveKitModule {}
