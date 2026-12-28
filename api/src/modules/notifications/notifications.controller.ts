import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';
import { NotificationsService } from './notifications.service';
import type { NotificationListResponse, NotificationView } from './notifications.service';

@Controller('notifications')
@UseGuards(SessionAuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query() query: ListNotificationsQueryDto,
  ): Promise<NotificationListResponse> {
    return this.notifications.list(auth, query);
  }

  @Post('read-all')
  @HttpCode(200)
  markAllRead(@CurrentAuth() auth: AuthContext): Promise<{ updated: number; unreadCount: number }> {
    return this.notifications.markAllRead(auth);
  }

  @Post(':notificationId/read')
  @HttpCode(200)
  markRead(
    @CurrentAuth() auth: AuthContext,
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
  ): Promise<NotificationView> {
    return this.notifications.markRead(auth, notificationId);
  }
}
