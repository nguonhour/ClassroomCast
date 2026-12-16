import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { AdmissionCoreModule } from './admission-core.module';
import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../../common/security/security.module';
import { DatabaseModule } from '../../common/database/database.module';
import { ParticipantsModule } from '../participants/participants.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { ParticipantActionController } from './participant-action.controller';
import { StudentAdmissionController } from './student-admission.controller';

@Module({
  imports: [
    ConfigurationModule,
    AdmissionCoreModule,
    AuthModule,
    SecurityModule,
    DatabaseModule,
    ParticipantsModule,
    RealtimeModule,
  ],
  controllers: [ParticipantActionController, StudentAdmissionController],
})
export class AdmissionModule {}
