import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors({
    credentials: true,
    origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
    exposedHeaders: ['Retry-After'],
  });
  if (app.get(ConfigService).get<string>('NODE_ENV') === 'development') {
    const config = new DocumentBuilder()
      .setTitle('ClassroomCast API')
      .setDescription(
        'Local MVP endpoints. Sign in through the login operation to test the current profile and logout with browser-managed cookies.',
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
