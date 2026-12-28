import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../../common/config/configuration.module';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { AuthModule } from '../auth/auth.module';
import { RosterController } from './roster.controller';
import { RosterService } from './roster.service';

import { RealtimeModule } from '../realtime/realtime.module';

@Module({
  imports: [
    RealtimeModule,
    ConfigurationModule,
    DatabaseModule,
    SecurityModule,
    AuthModule,
  ],
  controllers: [RosterController],
  providers: [RosterService],
})
export class RosterModule {}
