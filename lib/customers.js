/** Shared bits for the Customers screens. */

export const CUSTOMER_SERVICES = [
  { value: 'coworking', label: 'Coworking', icon: 'people-outline' },
  { value: 'managed_office', label: 'Managed office', icon: 'business-outline' },
  { value: 'virtual_office', label: 'Virtual office', icon: 'mail-outline' },
];
export const SEAT_TYPES = ['Hot desk', 'Dedicated desk', 'Private cabin'];
export const VO_PLANS = ['Business address', 'GST registration', 'Company registration', 'Mailing address'];
export const PAYMENT_STATUSES = ['Paid', 'Partial', 'Pending'];
export const LEASE_TERMS = [1, 3, 6, 11, 12, 24, 36];

export const STATUS_META = {
  active: { label: 'Active', bg: '#E8F5E9', fg: '#2E7D32' },
  expiring: { label: 'Expiring soon', bg: '#FFF4E0', fg: '#9A5B00' },
  expired: { label: 'Expired', bg: '#FDECEC', fg: '#B42318' },
};

export function serviceLabel(value) {
  return CUSTOMER_SERVICES.find((s) => s.value === value)?.label || 'Other';
}

export function formatInr(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return `₹${Math.round(Number(n)).toLocaleString('en-IN')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-12-02` → `2 Dec 2026`. */
export function formatDay(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return '—';
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Start + months, less a day (a 12-month lease from 1 Jan ends 31 Dec). */
export function leaseEndFrom(start, months) {
  if (!start || !months) return '';
  const [y, m, d] = start.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + Number(months), 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  target.setUTCDate(target.getUTCDate() - 1);
  return target.toISOString().slice(0, 10);
}

/** "12 dedicated desks", "3,000 sq ft · 40 seats", "GST registration". */
export function takenLine(c) {
  if (c.service === 'virtual_office') return c.voPlan || 'Virtual office';
  const parts = [];
  if (c.service === 'managed_office' && c.areaSqft) parts.push(`${Number(c.areaSqft).toLocaleString('en-IN')} sq ft`);
  if (c.seats) parts.push(`${c.seats} ${c.seatType ? c.seatType.toLowerCase() : 'seat'}${c.seats === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
