import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envValidationSchema } from './env.validation';

@Module({
  imports: [ConfigModule.forRoot({ validationSchema: envValidationSchema })],
  exports: [ConfigModule],
})
export class ConfigurationModule {}
