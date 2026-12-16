import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { AuthModule } from '../auth/auth.module';
import { ParticipantsModule } from '../participants/participants.module';
import { AdmissionCoreModule } from '../admission/admission-core.module';
import { RealtimeServer } from './realtime.server';

@Module({
  imports: [
    ConfigurationModule,
    DatabaseModule,
    AuthModule,
    ParticipantsModule,
    AdmissionCoreModule,
  ],
  providers: [RealtimeServer],
  exports: [RealtimeServer],
})
export class RealtimeModule {}
