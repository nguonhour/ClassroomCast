import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { ClassroomCodeModule } from '../classroom/classroom-code.module';
import { ParticipantsModule } from '../participants/participants.module';
import { AdmissionApprovalService } from './admission-approval.service';
import { JoinEligibilityService } from './join-eligibility.service';
import { PendingRequestService } from './pending-request.service';
import { SeatAllocationService } from './seat-allocation.service';
import { StudentAdmissionService } from './student-admission.service';
import { StudentJoinService } from './student-join.service';

@Module({
  imports: [
    ConfigurationModule,
    DatabaseModule,
    ClassroomCodeModule,
    ParticipantsModule,
  ],
  providers: [
    AdmissionApprovalService,
    JoinEligibilityService,
    PendingRequestService,
    SeatAllocationService,
    StudentAdmissionService,
    StudentJoinService,
  ],
  exports: [
    StudentAdmissionService,
    StudentJoinService,
    AdmissionApprovalService,
  ],
})
export class AdmissionCoreModule {}
