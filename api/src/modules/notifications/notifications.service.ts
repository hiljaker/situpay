import { Injectable } from '@nestjs/common';
import { Prisma, type Notification, type NotificationType } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../identity/auth.types';
import type { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';

type DbClient = Prisma.TransactionClient | PrismaService;

export interface NotificationView {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  entityType: string;
  entityId: string;
  contractId: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationListResponse {
  items: NotificationView[];
  unreadCount: number;
}

export interface NotifyInput {
  type: NotificationType;
  title: string;
  body: string;
  entityType: string;
  entityId: string;
}

interface Recipient {
  userId: string;
  email: string;
  name: string;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    auth: AuthContext,
    query: ListNotificationsQueryDto,
  ): Promise<NotificationListResponse> {
    const unreadOnly = query.unreadOnly === 'true';
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: {
          userId: auth.userId,
          organizationId: auth.organizationId,
          ...(unreadOnly ? { readAt: null } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit ?? 50,
      }),
      this.prisma.notification.count({
        where: { userId: auth.userId, organizationId: auth.organizationId, readAt: null },
      }),
    ]);
    return { items: rows.map((row) => this.toView(row)), unreadCount };
  }

  async markRead(auth: AuthContext, notificationId: string): Promise<NotificationView> {
    const existing = await this.prisma.notification.findFirst({
      where: {
        id: notificationId,
        userId: auth.userId,
        organizationId: auth.organizationId,
      },
    });
    if (!existing) {
      throw ApiError.notFound('Notifikasi tidak ditemukan');
    }
    if (existing.readAt === null) {
      await this.prisma.notification.updateMany({
        where: {
          id: existing.id,
          userId: auth.userId,
          organizationId: auth.organizationId,
          readAt: null,
        },
        data: { readAt: new Date() },
      });
    }
    const updated = await this.prisma.notification.findUniqueOrThrow({
      where: { id: existing.id },
    });
    return this.toView(updated);
  }

  async markAllRead(auth: AuthContext): Promise<{ updated: number; unreadCount: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId: auth.userId, organizationId: auth.organizationId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count, unreadCount: 0 };
  }

  /** Creates in-app notifications + email jobs for all active members of the contract's contractor org. */
  async notifyContractor(
    client: DbClient,
    contractId: string,
    input: NotifyInput,
  ): Promise<number> {
    const target = await this.contractTarget(client, contractId);
    if (!target) {
      return 0;
    }
    const recipients = await this.contractorRecipients(client, target.contractorOrgId);
    return this.dispatch(client, target.contractorOrgId, target.contractId, recipients, input);
  }

  /** Creates in-app notifications + email jobs for owner org users granted access to the project. */
  async notifyOwner(client: DbClient, contractId: string, input: NotifyInput): Promise<number> {
    const target = await this.contractTarget(client, contractId);
    if (!target || !target.ownerOrgId) {
      return 0;
    }
    const recipients = await this.ownerRecipients(client, target.ownerOrgId, target.projectId);
    return this.dispatch(client, target.ownerOrgId, target.contractId, recipients, input);
  }

  private async contractTarget(client: DbClient, contractId: string) {
    const contract = await client.contract.findUnique({
      where: { id: contractId },
      select: {
        id: true,
        contractorOrgId: true,
        project: { select: { id: true, ownerOrgId: true } },
      },
    });
    if (!contract) {
      return null;
    }
    return {
      contractId: contract.id,
      contractorOrgId: contract.contractorOrgId,
      projectId: contract.project.id,
      ownerOrgId: contract.project.ownerOrgId,
    };
  }

  private async contractorRecipients(
    client: DbClient,
    organizationId: string,
  ): Promise<Recipient[]> {
    const memberships = await client.membership.findMany({
      where: { organizationId, user: { isActive: true } },
      select: { user: { select: { id: true, email: true, name: true } } },
    });
    return this.uniqueRecipients(
      memberships.map((membership) => ({
        userId: membership.user.id,
        email: membership.user.email,
        name: membership.user.name,
      })),
    );
  }

  private async ownerRecipients(
    client: DbClient,
    organizationId: string,
    projectId: string,
  ): Promise<Recipient[]> {
    const memberships = await client.membership.findMany({
      where: {
        organizationId,
        user: {
          isActive: true,
          projectAccess: { some: { projectId } },
        },
        roles: { some: { role: { in: ['OWNER_REVIEWER', 'OWNER_VIEWER'] } } },
      },
      select: { user: { select: { id: true, email: true, name: true } } },
    });
    return this.uniqueRecipients(
      memberships.map((membership) => ({
        userId: membership.user.id,
        email: membership.user.email,
        name: membership.user.name,
      })),
    );
  }

  private uniqueRecipients(recipients: Recipient[]): Recipient[] {
    const seen = new Set<string>();
    const unique: Recipient[] = [];
    for (const recipient of recipients) {
      if (seen.has(recipient.userId)) {
        continue;
      }
      seen.add(recipient.userId);
      unique.push(recipient);
    }
    return unique;
  }

  private async dispatch(
    client: DbClient,
    organizationId: string,
    contractId: string,
    recipients: Recipient[],
    input: NotifyInput,
  ): Promise<number> {
    if (recipients.length === 0) {
      return 0;
    }
    const title = input.title.slice(0, 200);
    const body = input.body.slice(0, 500);
    await client.notification.createMany({
      data: recipients.map((recipient) => ({
        userId: recipient.userId,
        organizationId,
        type: input.type,
        title,
        body,
        entityType: input.entityType,
        entityId: input.entityId,
        contractId,
      })),
    });
    for (const recipient of recipients) {
      await client.job.create({
        data: {
          type: 'EMAIL_SEND',
          payload: {
            kind: 'notification',
            to: recipient.email,
            recipientName: recipient.name,
            subject: `Situpay — ${title}`,
            title,
            body,
          } satisfies Prisma.InputJsonObject,
          maxAttempts: 5,
        },
      });
    }
    return recipients.length;
  }

  private toView(row: Notification): NotificationView {
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body,
      entityType: row.entityType,
      entityId: row.entityId,
      contractId: row.contractId,
      readAt: row.readAt,
      createdAt: row.createdAt,
    };
  }
}
