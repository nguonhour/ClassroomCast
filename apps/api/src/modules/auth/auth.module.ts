import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { StaffRoleGuard } from './staff-role.guard';
import { StaffAuthGuard } from './staff-auth.guard';
import { StaffCredentialsService } from './staff-credentials.service';
import { StaffSessionsService } from './staff-sessions.service';
import { StaffSessionCleanupService } from './staff-session-cleanup.service';
import { TeacherSessionGuard } from './teacher-session.guard';
import { StaffAuthController } from './staff-auth.controller';

@Module({
  imports: [ConfigurationModule, DatabaseModule, SecurityModule],
  controllers: [StaffAuthController],
  providers: [
    StaffRoleGuard,
    StaffAuthGuard,
    StaffCredentialsService,
    StaffSessionsService,
    StaffSessionCleanupService,
    TeacherSessionGuard,
  ],
  exports: [
    StaffAuthGuard,
    StaffRoleGuard,
    TeacherSessionGuard,
    StaffSessionsService,
  ],
})
export class AuthModule {}
