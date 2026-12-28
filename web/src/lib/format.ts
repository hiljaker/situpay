const rupiahFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});

const numberFormatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

export function formatRupiah(amount: number): string {
  if (!Number.isInteger(amount)) {
    throw new Error('Nominal rupiah harus berupa integer');
  }
  return rupiahFormatter.format(amount);
}

export function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

export function formatBasisPoints(bp: number): string {
  return `${numberFormatter.format(bp / 100)}%`;
}
