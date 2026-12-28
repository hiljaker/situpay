export function describeApiDetails(details: unknown[] | undefined): string[] {
  if (!details) {
    return [];
  }
  return details.map((detail) => {
    if (typeof detail === 'string') {
      return detail;
    }
    if (detail !== null && typeof detail === 'object') {
      const record = detail as Record<string, unknown>;
      const parts = [
        typeof record.field === 'string' ? record.field : null,
        typeof record.reason === 'string' ? record.reason : null,
        typeof record.code === 'string' ? `item ${record.code}` : null,
        typeof record.earnedProgress === 'string' || typeof record.earnedProgress === 'number'
          ? `earned ${String(record.earnedProgress)}`
          : null,
        typeof record.certifiedProgress === 'string' || typeof record.certifiedProgress === 'number'
          ? `certified ${String(record.certifiedProgress)}`
          : null,
        typeof record.claimedProgress === 'string' || typeof record.claimedProgress === 'number'
          ? `klaim ${String(record.claimedProgress)}`
          : null,
        typeof record.previousProgress === 'string' || typeof record.previousProgress === 'number'
          ? `prev ${String(record.previousProgress)}`
          : null,
        typeof record.message === 'string' ? record.message : null,
      ].filter((part): part is string => part !== null);
      return parts.length > 0 ? parts.join(' · ') : JSON.stringify(record);
    }
    return String(detail);
  });
}
