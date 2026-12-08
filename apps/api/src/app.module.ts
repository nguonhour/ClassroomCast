import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import Joi from 'joi';
import { AppController } from './app.controller';
import { StaffCredentialsService } from './auth/staff-credentials.service';
import { ClassroomCodeService } from './classroom/classroom-code.service';
import { JoinCodeService } from './classroom/join-code.service';
import { JoinEligibilityService } from './classroom/join-eligibility.service';
import { HealthService } from './health.service';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';

import { StaffAuthController } from './auth/staff-auth.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'test', 'production')
          .default('development'),
        PORT: Joi.number().port().default(4000),
        WEB_ORIGIN: Joi.string().uri().default('http://localhost:5173'),
        DATABASE_URL: Joi.string().required(),
        LIVEKIT_URL: Joi.string()
          .uri({ scheme: ['http', 'https', 'ws', 'wss'] })
          .required(),
        LIVEKIT_API_KEY: Joi.string().required(),
        LIVEKIT_API_SECRET: Joi.string().required(),
        REDIS_HOST: Joi.string().default('localhost'),
        REDIS_PORT: Joi.number().port().default(6379),
        JOIN_CODE_SECRET: Joi.string().min(32).required(),
        JOIN_CODE_VALIDITY_MINUTES: Joi.number()
          .integer()
          .min(1)
          .max(1440)
          .default(120),
      }),
    }),
  ],
  controllers: [AppController, StaffAuthController],
  providers: [
    StaffCredentialsService,
    ClassroomCodeService,
    HealthService,
    JoinCodeService,
    JoinEligibilityService,
    PrismaService,
    RedisService,
  ],
})
export class AppModule {}
