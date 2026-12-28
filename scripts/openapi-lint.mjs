import path from 'node:path';
import { fileURLToPath } from 'node:url';
import SwaggerParser from '@apidevtools/swagger-parser';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const specPath = path.join(rootDir, 'api', 'openapi.yaml');

const requiredOperations = [
  'get /healthz',
  'post /api/v1/auth/register-contractor',
  'post /api/v1/auth/login',
  'post /api/v1/auth/logout',
  'get /api/v1/auth/me',
  'post /api/v1/auth/switch-org',
  'patch /api/v1/auth/profile',
  'post /api/v1/auth/change-password',
  'get /api/v1/organizations/current',
  'patch /api/v1/organizations/current',
  'get /api/v1/organizations/current/members',
  'patch /api/v1/members/{membershipId}/roles',
  'delete /api/v1/members/{membershipId}',
  'get /api/v1/invitations',
  'post /api/v1/invitations',
  'delete /api/v1/invitations/{invitationId}',
  'get /api/v1/invitations/{token}/preview',
  'post /api/v1/invitations/accept',
  'get /api/v1/audit-events',
  'get /api/v1/notifications',
  'post /api/v1/notifications/{notificationId}/read',
  'post /api/v1/notifications/read-all',
  'get /api/v1/portal/activity',
  'get /api/v1/projects',
  'post /api/v1/projects',
  'get /api/v1/projects/{projectId}',
  'patch /api/v1/projects/{projectId}',
  'post /api/v1/projects/{projectId}/contracts',
  'get /api/v1/tax-rule-sets',
  'post /api/v1/tax-rule-sets',
  'get /api/v1/tax-rule-sets/effective',
  'patch /api/v1/tax-rule-sets/{ruleSetId}',
  'get /api/v1/contracts/{contractId}/advance-ledger',
  'post /api/v1/documents/{documentId}/revisions',
  'get /api/v1/verify/{code}',
  'get /api/v1/documents',
  'get /api/v1/documents/{documentId}',
  'get /api/v1/documents/{documentId}/download',
  'get /api/v1/dashboard',
  'get /api/v1/contracts/{contractId}/receivables',
  'get /api/v1/contracts/{contractId}/ar-aging',
  'get /api/v1/contracts/{contractId}/payments',
  'post /api/v1/contracts/{contractId}/payments',
  'get /api/v1/payments/{paymentId}',
  'post /api/v1/payments/{paymentId}/allocations',
  'post /api/v1/payments/{paymentId}/void',
  'post /api/v1/payment-allocations/{allocationId}/reverse',
  'get /api/v1/contracts/{contractId}/retention-ledger',
  'post /api/v1/contracts/{contractId}/retention-releases',
  'get /api/v1/contracts/{contractId}/handover-events',
  'post /api/v1/contracts/{contractId}/handover-events',
  'post /api/v1/handover-events/{eventId}/owner-decision',
  'get /api/v1/contracts/{contractId}/certificates',
  'get /api/v1/certificates/{certificateId}',
  'get /api/v1/contracts/{contractId}/position',
  'get /api/v1/contracts/{contractId}/billing-summary',
  'get /api/v1/contracts/{contractId}/reports/summary',
  'get /api/v1/contracts/{contractId}/reports/underbilling',
  'post /api/v1/contracts/{contractId}/periods',
  'get /api/v1/contracts/{contractId}/periods',
  'post /api/v1/periods/{periodId}/measurements',
  'get /api/v1/periods/{periodId}/measurements',
  'get /api/v1/measurements/{measurementId}',
  'put /api/v1/measurements/{measurementId}/lines',
  'post /api/v1/measurements/{measurementId}/confirm',
  'post /api/v1/periods/{periodId}/payment-applications',
  'get /api/v1/contracts/{contractId}/payment-applications',
  'get /api/v1/payment-applications/{applicationId}',
  'get /api/v1/payment-applications/{applicationId}/revisions',
  'put /api/v1/payment-applications/{applicationId}/draft',
  'get /api/v1/payment-applications/{applicationId}/preview',
  'post /api/v1/payment-applications/{applicationId}/submit',
  'post /api/v1/payment-applications/{applicationId}/revisions',
  'post /api/v1/payment-applications/{applicationId}/cancel',
  'post /api/v1/payment-applications/{applicationId}/owner-decision',
  'get /api/v1/periods/{periodId}',
  'patch /api/v1/periods/{periodId}',
  'post /api/v1/periods/{periodId}/close',
  'get /api/v1/contracts/{contractId}',
  'patch /api/v1/contracts/{contractId}',
  'get /api/v1/contracts/{contractId}/draft/sov-items',
  'post /api/v1/contracts/{contractId}/draft/sov-items',
  'patch /api/v1/contracts/{contractId}/draft/sov-items/{itemId}',
  'delete /api/v1/contracts/{contractId}/draft/sov-items/{itemId}',
  'post /api/v1/contracts/{contractId}/draft/sov-import',
  'post /api/v1/contracts/{contractId}/draft/sov-import/{importId}/commit',
  'post /api/v1/contracts/{contractId}/change-orders',
  'get /api/v1/contracts/{contractId}/change-orders',
  'get /api/v1/change-orders/{changeOrderId}',
  'patch /api/v1/change-orders/{changeOrderId}',
  'get /api/v1/change-orders/{changeOrderId}/preview',
  'post /api/v1/change-orders/{changeOrderId}/submit',
  'post /api/v1/change-orders/{changeOrderId}/owner-decision',
  'get /api/v1/approvals',
  'get /api/v1/approvals/{requestId}',
  'post /api/v1/approvals/{requestId}/steps/{stepNo}/decision',
  'post /api/v1/change-orders/{changeOrderId}/cancel',
  'get /api/v1/contracts/{contractId}/draft/policy-validation',
  'post /api/v1/contracts/{contractId}/draft/policy-validation',
  'get /api/v1/policy-presets',
  'post /api/v1/policy-presets',
  'patch /api/v1/policy-presets/{presetId}',
  'delete /api/v1/policy-presets/{presetId}',
  'post /api/v1/contracts/{contractId}/activate',
  'post /api/v1/contracts/{contractId}/close',
  'get /api/v1/contracts/{contractId}/versions',
  'get /api/v1/contracts/{contractId}/versions/{versionNo}',
  'get /api/v1/contracts/{contractId}/versions/{versionNo}/sov',
];

const httpMethods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

function fail(message) {
  console.error(`openapi-lint: ${message}`);
  process.exit(1);
}

let api;
try {
  api = await SwaggerParser.validate(specPath);
} catch (error) {
  fail(`SwaggerParser.validate gagal: ${error instanceof Error ? error.message : String(error)}`);
}

if (!api.paths || typeof api.paths !== 'object') {
  fail('Spesifikasi tidak memiliki paths');
}

const documented = new Set();
for (const [route, methods] of Object.entries(api.paths)) {
  for (const method of Object.keys(methods ?? {})) {
    if (httpMethods.has(method)) {
      documented.add(`${method} ${route}`);
    }
  }
}

const missing = requiredOperations.filter((operation) => !documented.has(operation));
if (missing.length > 0) {
  fail(`Operasi wajib belum terdokumentasi: ${missing.join(', ')}`);
}

const missingOperationIds = [];
for (const [route, methods] of Object.entries(api.paths)) {
  for (const [method, operation] of Object.entries(methods ?? {})) {
    if (
      httpMethods.has(method) &&
      (!operation || typeof operation !== 'object' || !operation.operationId)
    ) {
      missingOperationIds.push(`${method} ${route}`);
    }
  }
}
if (missingOperationIds.length > 0) {
  fail(`Operasi tanpa operationId: ${missingOperationIds.join(', ')}`);
}

console.log(
  `openapi-lint: OK — ${documented.size} operasi terdokumentasi, ${requiredOperations.length} operasi wajib lengkap.`,
);
