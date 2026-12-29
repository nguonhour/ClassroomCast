import { PolicyEnforcementModule } from '../policy-enforcement/policy-enforcement.module';
import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { ClassroomCodeModule } from './classroom-code.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../../common/security/security.module';
import { DatabaseModule } from '../../common/database/database.module';
import { BroadcastModule } from '../broadcast/broadcast.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { NetworkScopesModule } from '../network-scopes/network-scopes.module';
import { RestrictionProfilesModule } from '../restriction-profiles/restriction-profiles.module';
import { ClassroomManagementService } from './classroom-management.service';
import { ClassroomManagementController } from './classroom-management.controller';
import { restrictedStartApproval } from './restricted-start-approval';

@Module({
  imports: [
    ConfigurationModule,
    ClassroomCodeModule,
    AttendanceModule,
    AuthModule,
    SecurityModule,
    DatabaseModule,
    BroadcastModule,
    RealtimeModule,
    NetworkScopesModule,
    RestrictionProfilesModule,
    PolicyEnforcementModule,
  ],
  controllers: [ClassroomManagementController],
  providers: [ClassroomManagementService, restrictedStartApproval],
})
export class ClassroomModule {}
