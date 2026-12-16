import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { AuthModule } from '../auth/auth.module';
import { ParticipantsModule } from '../participants/participants.module';
import { LiveKitModule } from '../../adapters/livekit/livekit.module';
import { BroadcastService } from './broadcast.service';
import { MediaClosureService } from './media-closure.service';
import { MediaTokenService } from './media-token.service';
import { StudentStreamService } from './student-stream.service';
import { BroadcastController } from './broadcast.controller';
import { MediaClosureController } from './media-closure.controller';
import { MediaTokenController } from './media-token.controller';
import { StudentStreamController } from './student-stream.controller';

@Module({
  imports: [
    ConfigurationModule,
    DatabaseModule,
    SecurityModule,
    AuthModule,
    ParticipantsModule,
    LiveKitModule,
  ],
  controllers: [
    BroadcastController,
    MediaClosureController,
    MediaTokenController,
    StudentStreamController,
  ],
  providers: [
    BroadcastService,
    MediaClosureService,
    MediaTokenService,
    StudentStreamService,
  ],
  exports: [MediaClosureService],
})
export class BroadcastModule {}
