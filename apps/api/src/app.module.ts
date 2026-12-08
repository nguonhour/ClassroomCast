import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import Joi from 'joi';
import { AppController } from './app.controller';
import { ClassroomCodeService } from './classroom/classroom-code.service';
import { JoinCodeService } from './classroom/join-code.service';
import { JoinEligibilityService } from './classroom/join-eligibility.service';
import { HealthService } from './health.service';
import { LiveKitTokenService } from './media/livekit-token.service';
import { MediaTokenController } from './media/media-token.controller';
import { MediaTokenService } from './media/media-token.service';
import { TeacherSessionGuard } from './media/teacher-session.guard';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';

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
        LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS: Joi.number()
          .integer()
          .min(60)
          .max(3600)
          .default(600),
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
  controllers: [AppController, MediaTokenController],
  providers: [
    ClassroomCodeService,
    HealthService,
    JoinCodeService,
    JoinEligibilityService,
    LiveKitTokenService,
    MediaTokenService,
    PrismaService,
    RedisService,
    TeacherSessionGuard,
  ],
})
export class AppModule {}
