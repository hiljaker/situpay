export interface PaymentApplicationListFilter {
  status?: string;
  periodId?: string;
  owner?: boolean;
}

export const queryKeys = {
  me: () => ['me'] as const,
  organization: {
    members: () => ['organization-members'] as const,
  },
  dashboard: () => ['dashboard'] as const,
  invitations: {
    preview: (token: string) => ['invitation-preview', token] as const,
  },
  projects: {
    ownerList: () => ['owner-projects'] as const,
  },
  portal: {
    activity: (contractId: string) => ['portal-activity', contractId] as const,
    pendingAddenda: (projectIds: string) => ['portal-pending-addenda', projectIds] as const,
    pendingAddendaAll: () => ['portal-pending-addenda'] as const,
    pendingApplications: (projectIds: string) =>
      ['portal-pending-applications', projectIds] as const,
    pendingApplicationsAll: () => ['portal-pending-applications'] as const,
    pendingHandovers: (projectIds: string) => ['portal-pending-handovers', projectIds] as const,
    pendingHandoversAll: () => ['portal-pending-handovers'] as const,
  },
  contracts: {
    detail: (contractId: string) => ['contract', contractId] as const,
    version: (contractId: string, versionNo: number) =>
      ['contract-version', contractId, versionNo] as const,
    versionSov: (contractId: string, versionNo: number) =>
      ['contract-version-sov', contractId, versionNo] as const,
    versionSovPrefix: (contractId: string) => ['contract-version-sov', contractId] as const,
    draftSov: (contractId: string) => ['sov-draft', contractId] as const,
    position: (contractId: string, asOf: string) =>
      ['contract-position', contractId, asOf] as const,
    positionPrefix: (contractId: string) => ['contract-position', contractId] as const,
    payments: (contractId: string) => ['payments', contractId] as const,
    receivables: (contractId: string, asOf: string) => ['receivables', contractId, asOf] as const,
    arAging: (contractId: string, asOf: string) => ['ar-aging', contractId, asOf] as const,
    retentionLedger: (contractId: string) => ['retention-ledger', contractId] as const,
    advanceLedger: (contractId: string) => ['advance-ledger', contractId] as const,
    handoverEvents: (contractId: string) => ['handover-events', contractId] as const,
    certificates: (contractId: string) => ['certificates', contractId] as const,
    billingSummary: (contractId: string) => ['billing-summary', contractId] as const,
  },
  policyPresets: {
    list: () => ['policy-presets'] as const,
  },
  periods: {
    list: (contractId: string) => ['periods', contractId] as const,
    detail: (periodId: string) => ['period', periodId] as const,
    measurements: (periodId: string) => ['measurements', periodId] as const,
  },
  measurements: {
    detail: (measurementId: string) => ['measurement', measurementId] as const,
  },
  paymentApplications: {
    list: (contractId: string, filter: PaymentApplicationListFilter = {}) =>
      ['payment-applications', contractId, filter] as const,
    listPrefix: (contractId: string) => ['payment-applications', contractId] as const,
    detail: (applicationId: string) => ['payment-application', applicationId] as const,
    preview: (applicationId: string, updatedAt?: string) =>
      ['payment-application-preview', applicationId, updatedAt ?? ''] as const,
    previewPrefix: (applicationId: string) =>
      ['payment-application-preview', applicationId] as const,
    revisions: (applicationId: string) => ['payment-application-revisions', applicationId] as const,
  },
  approvals: {
    pending: () => ['approvals', 'pending'] as const,
  },
  changeOrders: {
    list: (contractId: string) => ['change-orders', contractId] as const,
    detail: (changeOrderId: string) => ['change-order', changeOrderId] as const,
    preview: (changeOrderId: string) => ['change-order-preview', changeOrderId] as const,
  },
  certificates: {
    detail: (certificateId: string) => ['certificate', certificateId] as const,
    all: () => ['certificate'] as const,
  },
  taxRuleSets: {
    list: () => ['tax-rule-sets'] as const,
  },
  documents: {
    list: (entityType: string, entityId: string) => ['documents', entityType, entityId] as const,
  },
  verify: {
    detail: (code: string) => ['verify', code] as const,
  },
  notifications: {
    list: () => ['notifications'] as const,
  },
} as const;
