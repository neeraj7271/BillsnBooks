import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationOrmEntity } from '../../infrastructure/persistence/entities/notification.orm-entity';
import { NotificationSettingOrmEntity } from '../../infrastructure/persistence/entities/notification-setting.orm-entity';
import { NotificationDispatchLogOrmEntity } from '../../infrastructure/persistence/entities/notification-dispatch-log.orm-entity';
import { NotificationService } from './notification.service';
import { NotificationSettingsService } from './notification-settings.service';
import { NotificationSchedulerService } from './notification-scheduler.service';
import { NotificationController } from './notification.controller';
import { MessageDeliveryService } from './message-delivery.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      NotificationOrmEntity,
      NotificationSettingOrmEntity,
      NotificationDispatchLogOrmEntity,
    ]),
  ],
  controllers: [NotificationController],
  providers: [
    NotificationService,
    NotificationSettingsService,
    NotificationSchedulerService,
    MessageDeliveryService,
  ],
  exports: [
    NotificationService,
    NotificationSettingsService,
    NotificationSchedulerService,
    MessageDeliveryService,
  ],
})
export class NotificationModule {}
