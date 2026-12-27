import { Module } from '@nestjs/common';
import { AdGuardModule } from '../../adapters/adguard/adguard.module';
import { ConfigurationModule } from '../../common/config/configuration.module';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { AuthModule } from '../auth/auth.module';
import { PolicyEnforcementController } from './policy-enforcement.controller';
import { PolicyLeaseService } from './policy-lease.service';
import { PolicyOperationService } from './policy-operation.service';
import { PolicyReconciliationService } from './policy-reconciliation.service';
import { PolicyTargetOwnershipService } from './policy-target-ownership.service';

@Module({
  imports: [
    ConfigurationModule,
    DatabaseModule,
    SecurityModule,
    AuthModule,
    AdGuardModule,
  ],
  controllers: [PolicyEnforcementController],
  providers: [
    PolicyLeaseService,
    PolicyTargetOwnershipService,
    PolicyReconciliationService,
    PolicyOperationService,
  ],
  exports: [
    PolicyLeaseService,
    PolicyReconciliationService,
    PolicyOperationService,
  ],
})
export class PolicyEnforcementModule {}
