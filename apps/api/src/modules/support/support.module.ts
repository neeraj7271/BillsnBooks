import { Global, Module } from '@nestjs/common';
import { SupportAdminController, SupportController } from './support.controller';
import { SupportService } from './support.service';

/** Global so the daily job can auto-close resolved tickets. */
@Global()
@Module({
  controllers: [SupportController, SupportAdminController],
  providers: [SupportService],
  exports: [SupportService],
})
export class SupportModule {}
