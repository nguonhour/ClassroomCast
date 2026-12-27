import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../../common/config/configuration.module';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { StaffAdministrationController } from './staff-administration.controller';
import { StaffAdministrationService } from './staff-administration.service';

@Module({
  imports: [
    ConfigurationModule,
    DatabaseModule,
    SecurityModule,
    AuthModule,
    RealtimeModule,
  ],
  controllers: [StaffAdministrationController],
  providers: [StaffAdministrationService],
})
export class StaffAdministrationModule {}
