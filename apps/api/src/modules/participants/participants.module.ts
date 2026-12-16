import { ConfigurationModule } from '../../common/config/configuration.module';
import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';

import { ParticipantSessionMiddleware } from './participant-session.middleware';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { ParticipantSessionService } from './participant-session.service';
import { AdmittedParticipantGuard } from './admitted-participant.guard';

@Module({
  imports: [ConfigurationModule, DatabaseModule, SecurityModule],
  providers: [ParticipantSessionService, AdmittedParticipantGuard],
  exports: [ParticipantSessionService, AdmittedParticipantGuard],
})
export class ParticipantsModule implements NestModule {
  // Reads the admitted participant session cookie (T13.47) for
  // AdmittedParticipantGuard on the student media routes.
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(ParticipantSessionMiddleware).forRoutes('*');
  }
}
