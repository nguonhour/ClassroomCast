import { ConfigurationModule } from '../config/configuration.module';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { STAFF_JWT_AUDIENCE, STAFF_JWT_ISSUER } from './jwt-security';
import { SecurityEventsService } from './security-events.service';
import { RequestOriginGuard } from '../guards/request-origin.guard';

@Module({
  imports: [
    ConfigurationModule,
    JwtModule.registerAsync({
      imports: [ConfigurationModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('STAFF_JWT_SECRET'),
        signOptions: {
          algorithm: 'HS256' as const,
          issuer: STAFF_JWT_ISSUER,
          audience: STAFF_JWT_AUDIENCE,
        },
      }),
    }),
  ],
  providers: [SecurityEventsService, RequestOriginGuard],
  exports: [JwtModule, SecurityEventsService, RequestOriginGuard],
})
export class SecurityModule {}
