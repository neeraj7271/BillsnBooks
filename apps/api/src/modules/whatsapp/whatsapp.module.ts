import { Global, Module } from '@nestjs/common';
import { InvoiceModule } from '../invoice/invoice.module';
import { ReportsModule } from '../reports/reports.module';
import { SettingsModule } from '../settings/settings.module';
import {
  InvoiceSharingController,
  PublicInvoiceController,
  WhatsAppAdminController,
  WhatsAppController,
} from './whatsapp.controller';
import { WhatsAppCloudClient } from './whatsapp-cloud.client';
import { WhatsAppService } from './whatsapp.service';
import { InvoiceShareService } from './invoice-share.service';

/** Global so reminders, notifications and the delivery worker can send on WhatsApp. */
@Global()
@Module({
  imports: [InvoiceModule, ReportsModule, SettingsModule],
  controllers: [InvoiceSharingController, PublicInvoiceController, WhatsAppController, WhatsAppAdminController],
  providers: [WhatsAppCloudClient, WhatsAppService, InvoiceShareService],
  exports: [WhatsAppService, InvoiceShareService, WhatsAppCloudClient],
})
export class WhatsAppModule {}
