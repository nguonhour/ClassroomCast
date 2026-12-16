import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { RestrictionProfilesService } from './restriction-profiles.service';

@Module({
  imports: [DatabaseModule],
  providers: [RestrictionProfilesService],
  exports: [RestrictionProfilesService],
})
export class RestrictionProfilesModule {}
