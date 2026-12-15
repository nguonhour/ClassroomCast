import { RealtimeServer } from './modules/realtime/realtime.server';
import { ClassroomManagementController } from './modules/classroom/classroom-management.controller';
import { ClassroomManagementService } from './modules/classroom/classroom-management.service';
import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import Joi from 'joi';
import { AppController } from './app.controller';
import { StaffRoleGuard } from './modules/auth/staff-role.guard';
import { StaffAuthGuard } from './modules/auth/staff-auth.guard';
import { RequestOriginGuard } from './modules/auth/request-origin.guard';
import { StaffCredentialsService } from './modules/auth/staff-credentials.service';
import { StaffSessionsService } from './modules/auth/staff-sessions.service';
import { StaffSessionCleanupService } from './modules/auth/staff-session-cleanup.service';
import { AdmissionApprovalService } from './modules/classroom/admission-approval.service';
import { ClassroomCodeService } from './modules/classroom/classroom-code.service';
import { JoinCodeService } from './modules/classroom/join-code.service';
import { JoinEligibilityService } from './modules/classroom/join-eligibility.service';
import { ParticipantActionController } from './modules/classroom/participant-action.controller';
import { ParticipantSessionMiddleware } from './modules/classroom/participant-session.middleware';
import { ParticipantSessionService } from './modules/classroom/participant-session.service';
import { PendingRequestService } from './modules/classroom/pending-request.service';
import { SeatAllocationService } from './modules/classroom/seat-allocation.service';
import { StudentAdmissionController } from './modules/classroom/student-admission.controller';
import { StudentAdmissionService } from './modules/classroom/student-admission.service';
import { StudentJoinService } from './modules/classroom/student-join.service';
import { HealthService } from './health.service';
import { AdmittedParticipantGuard } from './modules/media/admitted-participant.guard';
import { BroadcastController } from './modules/media/broadcast.controller';
import { BroadcastService } from './modules/media/broadcast.service';
import { LiveKitRoomService } from './modules/media/livekit-room.service';
import { LiveKitTokenService } from './modules/media/livekit-token.service';
import { MediaClosureController } from './modules/media/media-closure.controller';
import { MediaClosureService } from './modules/media/media-closure.service';
import { MediaTokenController } from './modules/media/media-token.controller';
import { MediaTokenService } from './modules/media/media-token.service';
import { StudentStreamController } from './modules/media/student-stream.controller';
import { StudentStreamService } from './modules/media/student-stream.service';
import { TeacherSessionGuard } from './modules/media/teacher-session.guard';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';
import { SecurityEventsService } from './security-events.service';
import {
  STAFF_JWT_AUDIENCE,
  STAFF_JWT_ISSUER,
} from './modules/auth/jwt-security';
import {
  securityConfigurationErrors,
  type ProductionSecuritySettings,
} from './config/production-security';

import { StaffAuthController } from './modules/auth/staff-auth.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'test', 'production')
          .default('development'),
        PORT: Joi.number().port().default(4000),
        WEB_ORIGIN: Joi.string().uri().required(),
        DATABASE_URL: Joi.string().required(),
        LIVEKIT_URL: Joi.string()
          .uri({ scheme: ['http', 'https', 'ws', 'wss'] })
          .required(),
        LIVEKIT_API_KEY: Joi.string().required(),
        LIVEKIT_API_SECRET: Joi.string().min(32).required(),
        LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS: Joi.number()
          .integer()
          .min(60)
          .max(3600)
          .default(600),
        LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS: Joi.number()
          .integer()
          .min(60)
          .max(3600)
          .default(300),
        STAFF_LOGIN_MAX_ATTEMPTS: Joi.number()
          .integer()
          .positive()
          .default(120),
        STAFF_LOGIN_WINDOW_SECONDS: Joi.number()
          .integer()
          .positive()
          .default(60),
        STAFF_LOGIN_USERNAME_MAX_ATTEMPTS: Joi.number()
          .integer()
          .positive()
          .default(10),
        STAFF_LOGIN_USERNAME_WINDOW_SECONDS: Joi.number()
          .integer()
          .positive()
          .default(300),
        REDIS_HOST: Joi.string().default('localhost'),
        REDIS_PORT: Joi.number().port().default(6379),
        ADMISSION_MAX_ATTEMPTS: Joi.number().integer().positive().default(30),
        ADMISSION_WINDOW_SECONDS: Joi.number()
          .integer()
          .min(1)
          .max(3600)
          .default(60),
        JOIN_CODE_SECRET: Joi.string().min(32).required(),
        STAFF_JWT_SECRET: Joi.string().min(32).required(),
        JOIN_CODE_VALIDITY_MINUTES: Joi.number()
          .integer()
          .min(1)
          .max(1440)
          .default(120),
      })
        .custom((settings: ProductionSecuritySettings, helpers) => {
          const errors = securityConfigurationErrors(settings);
          return errors.length
            ? helpers.error('any.custom', { errors: errors.join(' ') })
            : settings;
        })
        .messages({ 'any.custom': '{{#errors}}' }),
    }),
    JwtModule.registerAsync({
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
  controllers: [
    AppController,
    ClassroomManagementController,
    BroadcastController,
    MediaClosureController,
    MediaTokenController,
    ParticipantActionController,
    StaffAuthController,
    StudentAdmissionController,
    StudentStreamController,
  ],
  providers: [
    AdmissionApprovalService,
    AdmittedParticipantGuard,
    BroadcastService,
    StaffAuthGuard,
    RequestOriginGuard,
    StaffRoleGuard,
    StaffCredentialsService,
    StaffSessionCleanupService,
    StaffSessionsService,
    ClassroomCodeService,
    ClassroomManagementService,
    HealthService,
    JoinCodeService,
    JoinEligibilityService,
    LiveKitRoomService,
    LiveKitTokenService,
    MediaClosureService,
    MediaTokenService,
    ParticipantSessionService,
    PendingRequestService,
    PrismaService,
    RedisService,
    RealtimeServer,
    SecurityEventsService,
    SeatAllocationService,
    StudentAdmissionService,
    StudentJoinService,
    StudentStreamService,
    TeacherSessionGuard,
  ],
})
export class AppModule implements NestModule {
  // Reads the admitted participant session cookie (T13.47) for
  // AdmittedParticipantGuard on the student media routes.
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(ParticipantSessionMiddleware).forRoutes('*');
  }
}
