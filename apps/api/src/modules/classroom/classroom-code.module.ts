import { ConfigurationModule } from '../../common/config/configuration.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { ClassroomCodeService } from './classroom-code.service';
import { JoinCodeService } from './join-code.service';

@Module({
  imports: [ConfigurationModule, DatabaseModule],
  providers: [ClassroomCodeService, JoinCodeService],
  exports: [ClassroomCodeService],
})
export class ClassroomCodeModule {}
