import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { AuthModule } from '../auth/auth.module';
import { ParticipantsModule } from '../participants/participants.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { LiveKitModule } from '../../adapters/livekit/livekit.module';
import { BroadcastService } from './broadcast.service';
import { MediaClosureService } from './media-closure.service';
import { MediaTokenService } from './media-token.service';
import { ParticipantMediaRevocationService } from './participant-media-revocation.service';
import { StudentStreamService } from './student-stream.service';
import { BroadcastController } from './broadcast.controller';
import { MediaClosureController } from './media-closure.controller';
import { MediaTokenController } from './media-token.controller';
import { ParticipantMediaRevocationController } from './participant-media-revocation.controller';
import { StudentStreamController } from './student-stream.controller';
import { RealtimeModule } from '../realtime/realtime.module';

@Module({
  imports: [
    ConfigurationModule,
    DatabaseModule,
    SecurityModule,
    AuthModule,
    ParticipantsModule,
    RealtimeModule,
    LiveKitModule,
    RealtimeModule,
  ],
  controllers: [
    BroadcastController,
    MediaClosureController,
    MediaTokenController,
    ParticipantMediaRevocationController,
    StudentStreamController,
  ],
  providers: [
    BroadcastService,
    MediaClosureService,
    MediaTokenService,
    ParticipantMediaRevocationService,
    StudentStreamService,
  ],
  exports: [MediaClosureService, ParticipantMediaRevocationService],
})
export class BroadcastModule {}
