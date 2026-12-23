import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../../common/config/configuration.module';
import { DatabaseModule } from '../../common/database/database.module';
import { SecurityModule } from '../../common/security/security.module';
import { AuthModule } from '../auth/auth.module';
import { RestrictionProfilesController } from './restriction-profiles.controller';
import { RestrictionProfilesService } from './restriction-profiles.service';

@Module({
  imports: [ConfigurationModule, DatabaseModule, SecurityModule, AuthModule],
  controllers: [RestrictionProfilesController],
  providers: [RestrictionProfilesService],
  exports: [RestrictionProfilesService],
})
export class RestrictionProfilesModule {}
