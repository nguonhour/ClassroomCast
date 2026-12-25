import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../../common/config/configuration.module';
import { AdGuardClient } from './adguard.client';
import { AdGuardHealthService } from './adguard-health.service';
import { AdGuardPolicyAdapter } from './adguard-policy.adapter';
import {
  DNS_RESOLVER_EXECUTOR,
  DnsVerificationService,
  NodeDnsResolverExecutor,
} from './dns-verification.service';

@Module({
  imports: [ConfigurationModule],
  providers: [
    AdGuardClient,
    AdGuardHealthService,
    { provide: DNS_RESOLVER_EXECUTOR, useClass: NodeDnsResolverExecutor },
    DnsVerificationService,
    AdGuardPolicyAdapter,
  ],
  exports: [
    AdGuardClient,
    AdGuardHealthService,
    DnsVerificationService,
    AdGuardPolicyAdapter,
  ],
})
export class AdGuardModule {}
