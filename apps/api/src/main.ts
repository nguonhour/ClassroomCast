import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { trustProxySetting } from './common/http/trust-proxy';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  app.setGlobalPrefix('api');
  app.set('trust proxy', trustProxySetting(config.get<string>('TRUST_PROXY')));
  app.enableCors({
    credentials: true,
    origin: config.getOrThrow<string>('WEB_ORIGIN'),
    exposedHeaders: ['Retry-After'],
  });
  if (config.get<string>('NODE_ENV') === 'development') {
    const config = new DocumentBuilder()
      .setTitle('ClassroomCast API')
      .setDescription(
        'Local API endpoints. Unsafe browser requests require the exact configured Origin. Development Swagger is allowed at this API origin; production does not include that exception. Sign in through the login operation to test the current profile and logout with browser-managed cookies.',
      )
      .setVersion('0.1.0')
      .addCookieAuth('staff_access', undefined, 'staff_access')
      .addCookieAuth('staff_refresh', undefined, 'staff_refresh')
      .build();
    SwaggerModule.setup(
      'api/docs',
      app,
      () => SwaggerModule.createDocument(app, config),
      {
        customSiteTitle: 'ClassroomCast API',
        raw: ['json'],
        swaggerOptions: { validatorUrl: null },
      },
    );
  }
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 4000, '0.0.0.0');
}

void bootstrap();
