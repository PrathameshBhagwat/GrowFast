import { Module, forwardRef } from '@nestjs/common';
import { NotificationService } from './notification.service';
import { NotificationController } from './notification.controller';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';
import { NotificationWorkerService } from './notification.worker';
import { BillPdfService } from './bill-pdf.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { CustomerModule } from '../customer/customer.module';

@Module({
  imports: [PrismaModule, AuthModule, forwardRef(() => CustomerModule)],
  controllers: [NotificationController, WhatsAppWebhookController],
  providers: [NotificationService, NotificationWorkerService, BillPdfService],
  exports: [NotificationService, BillPdfService],
})
export class NotificationModule {}
