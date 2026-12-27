import { Module } from '@nestjs/common';
import { ConfigurationModule } from './common/config/configuration.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { ClassroomModule } from './modules/classroom/classroom.module';
import { AdmissionModule } from './modules/admission/admission.module';
import { BroadcastModule } from './modules/broadcast/broadcast.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { ParticipantsModule } from './modules/participants/participants.module';
import { PolicyEnforcementModule } from './modules/policy-enforcement/policy-enforcement.module';
import { RestrictionProfilesModule } from './modules/restriction-profiles/restriction-profiles.module';
import { RosterModule } from './modules/roster/roster.module';
import { AttendanceModule } from './modules/attendance/attendance.module';

import { StaffAdministrationModule } from './modules/administration/staff-administration.module';

import { AuditLogModule } from './modules/audit/audit-log.module';

import { SettingsModule } from './modules/settings/settings.module';

@Module({
  imports: [
    ConfigurationModule,
    HealthModule,
    AuthModule,
    ClassroomModule,
    AdmissionModule,
    BroadcastModule,
    RealtimeModule,
    ParticipantsModule,
    PolicyEnforcementModule,
    RestrictionProfilesModule,
    RosterModule,
    AttendanceModule,
    StaffAdministrationModule,
    AuditLogModule,
    SettingsModule,
  ],
})
export class AppModule {}
