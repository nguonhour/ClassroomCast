import { Module } from '@nestjs/common';
import { AdGuardModule } from '../../adapters/adguard/adguard.module';
import { ConfigurationModule } from '../../common/config/configuration.module';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AffectedClientProbeController } from './affected-client-probe.controller';
import {
  AFFECTED_CLIENT_PROBE_CLOCK,
  AFFECTED_CLIENT_PROBE_SETTINGS,
  AffectedClientProbeService,
  DEFAULT_AFFECTED_CLIENT_PROBE_SETTINGS,
} from './affected-client-probe.service';
import { AffectedClientProbeStore } from './affected-client-probe.store';
import { PolicyEnforcementController } from './policy-enforcement.controller';
import { PolicyLeaseService } from './policy-lease.service';
import { PolicyOperationService } from './policy-operation.service';
import { PolicyReconciliationService } from './policy-reconciliation.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';
import { PolicyRecoveryService } from './policy-recovery.service';
import { PolicyRecoveryInspectionService } from './policy-recovery-inspection.service';
import { PolicyRecoveryDecisionService } from './policy-recovery-decision.service';
import { PolicyRecoveryPreflightService } from './policy-recovery-preflight.service';
import { PolicyRecoveryExecutionService } from './policy-recovery-execution.service';
import { PolicyRecoveryVerificationService } from './policy-recovery-verification.service';
import { PolicyRecoveryFinalizationService } from './policy-recovery-finalization.service';
import { PolicyRecoveryFenceService } from './policy-recovery-fence.service';
import { PolicyRecoverySupersessionService } from './policy-recovery-supersession.service';
import { PolicyTargetTakeoverService } from './policy-target-takeover.service';

@Module({
  imports: [
    ConfigurationModule,
    DatabaseModule,
    SecurityModule,
    AuthModule,
    AdGuardModule,
    RealtimeModule,
  ],
  controllers: [PolicyEnforcementController, AffectedClientProbeController],
  providers: [
    PolicyLeaseService,
    PolicyTargetOwnershipService,
    PolicyRecoveryService,
    PolicyRecoveryInspectionService,
    PolicyRecoveryDecisionService,
    PolicyRecoveryPreflightService,
    PolicyRecoveryExecutionService,
    PolicyRecoveryVerificationService,
    PolicyRecoveryFinalizationService,
    PolicyRecoveryFenceService,
    PolicyRecoverySupersessionService,
    PolicyTargetTakeoverService,
    PolicyReconciliationService,
    PolicyOperationService,
    AffectedClientProbeStore,
    AffectedClientProbeService,
    {
      provide: AFFECTED_CLIENT_PROBE_SETTINGS,
      useValue: DEFAULT_AFFECTED_CLIENT_PROBE_SETTINGS,
    },
    { provide: AFFECTED_CLIENT_PROBE_CLOCK, useValue: () => Date.now() },
  ],
  exports: [
    PolicyLeaseService,
    PolicyReconciliationService,
    PolicyOperationService,
  ],
})
export class PolicyEnforcementModule {}
