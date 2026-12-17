import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { LiveKitModule } from '../../adapters/livekit/livekit.module';
import { AdmissionCoreModule } from './admission-core.module';
import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../../common/security/security.module';
import { DatabaseModule } from '../../common/database/database.module';
import { ParticipantsModule } from '../participants/participants.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { ParticipantActionController } from './participant-action.controller';
import { ParticipantDirectoryController } from './participant-directory.controller';
import { ParticipantDirectoryService } from './participant-directory.service';
import { ParticipantRemovalService } from './participant-removal.service';
import { StudentAdmissionController } from './student-admission.controller';

@Module({
  imports: [
    ConfigurationModule,
    AdmissionCoreModule,
    AuthModule,
    SecurityModule,
    DatabaseModule,
    LiveKitModule,
    ParticipantsModule,
    RealtimeModule,
  ],
  controllers: [
    ParticipantActionController,
    ParticipantDirectoryController,
    StudentAdmissionController,
  ],
  providers: [ParticipantDirectoryService, ParticipantRemovalService],
})
export class AdmissionModule {}
