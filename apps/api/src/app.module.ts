import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import Joi from 'joi';
import { AppController } from './app.controller';
import { HealthService } from './health.service';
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
        REDIS_HOST: Joi.string().default('localhost'),
        REDIS_PORT: Joi.number().port().default(6379),
      }),
    }),
  ],
  controllers: [AppController],
  providers: [HealthService, PrismaService, RedisService],
})
export class AppModule {}
