import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { NetworkScopesService } from './network-scopes.service';

@Module({
  imports: [DatabaseModule],
  providers: [NetworkScopesService],
  exports: [NetworkScopesService],
})
export class NetworkScopesModule {}
