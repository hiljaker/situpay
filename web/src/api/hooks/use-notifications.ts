import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { queryKeys } from '../query-keys';

export type NotificationType =
  | 'PAYMENT_APPLICATION_SUBMITTED'
  | 'PAYMENT_APPLICATION_OWNER_REVIEW'
  | 'PAYMENT_APPLICATION_CHANGES_REQUESTED'
  | 'PAYMENT_APPLICATION_REJECTED'
  | 'CERTIFICATE_ISSUED'
  | 'CHANGE_ORDER_SUBMITTED'
  | 'CHANGE_ORDER_OWNER_REVIEW'
  | 'CHANGE_ORDER_CHANGES_REQUESTED'
  | 'CHANGE_ORDER_APPROVED'
  | 'CHANGE_ORDER_REJECTED'
  | 'HANDOVER_PENDING_OWNER'
  | 'HANDOVER_CONFIRMED'
  | 'HANDOVER_REJECTED'
  | 'PAYMENT_RECORDED';

export interface NotificationView {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  entityType: string;
  entityId: string;
  contractId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListResponse {
  items: NotificationView[];
  unreadCount: number;
}

export interface MarkAllReadResponse {
  updated: number;
  unreadCount: number;
}

export function useNotifications(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.notifications.list(),
    queryFn: () => apiFetch<NotificationListResponse>('/api/v1/notifications?limit=50'),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) =>
      apiFetch<NotificationView>(`/api/v1/notifications/${notificationId}/read`, {
        method: 'POST',
      }),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.notifications.list() });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<MarkAllReadResponse>('/api/v1/notifications/read-all', { method: 'POST' }),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.notifications.list() });
    },
  });
}
