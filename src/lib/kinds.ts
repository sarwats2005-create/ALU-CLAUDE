// Which page owns each transaction type (drives edit/delete permission in UI and API).
import type { Page } from './permissions';

export type Kind =
  | 'SALE'
  | 'PURCHASE'
  | 'CUSTOMER_PAYMENT'
  | 'CUSTOMER_REFUND'
  | 'BENEFICIARY_PAYMENT'
  | 'BENEFICIARY_REFUND'
  | 'VAULT_DEPOSIT'
  | 'VAULT_WITHDRAWAL'
  | 'VAULT_TRANSFER'
  | 'PROCESSING'
  | 'EXPENSE'
  | 'STOCK_TRANSFER'
  | 'USER_VAULT_FUND'
  | 'USER_VAULT_COLLECT'
  | 'SALARY'
  | 'DIRECT_PAYMENT';

/** Which way a direct payment went (DIRECT_PAYMENT only). */
export type DirectDirection = 'CUSTOMER_TO_SUPPLIER' | 'SUPPLIER_TO_CUSTOMER';

export const KINDS: Kind[] = [
  'SALE',
  'PURCHASE',
  'CUSTOMER_PAYMENT',
  'CUSTOMER_REFUND',
  'BENEFICIARY_PAYMENT',
  'BENEFICIARY_REFUND',
  'VAULT_DEPOSIT',
  'VAULT_WITHDRAWAL',
  'VAULT_TRANSFER',
  'PROCESSING',
  'EXPENSE',
  'STOCK_TRANSFER',
  'USER_VAULT_FUND',
  'USER_VAULT_COLLECT',
  'SALARY',
  'DIRECT_PAYMENT',
];

export const KIND_PAGE: Record<Kind, Page> = {
  SALE: 'pos',
  PURCHASE: 'beneficiaries',
  CUSTOMER_PAYMENT: 'customers',
  CUSTOMER_REFUND: 'customers',
  BENEFICIARY_PAYMENT: 'beneficiaries',
  BENEFICIARY_REFUND: 'beneficiaries',
  VAULT_DEPOSIT: 'vault',
  VAULT_WITHDRAWAL: 'vault',
  VAULT_TRANSFER: 'vault',
  PROCESSING: 'inventory',
  EXPENSE: 'expenses',
  STOCK_TRANSFER: 'inventory',
  USER_VAULT_FUND: 'vault',
  USER_VAULT_COLLECT: 'vault',
  SALARY: 'employees',
  DIRECT_PAYMENT: 'vault',
};

/** Pages from which a transaction of this kind may be viewed (its own page, the dashboard, and party pages). */
export function viewPages(kind: Kind): Page[] {
  const own = KIND_PAGE[kind];
  const extra: Page[] = ['dashboard'];
  if (kind === 'SALE') extra.push('customers');
  if (kind.startsWith('CUSTOMER')) extra.push('customers');
  if (kind === 'PURCHASE' || kind.startsWith('BENEFICIARY')) extra.push('beneficiaries', 'inventory');
  if (kind === 'PROCESSING' || kind === 'STOCK_TRANSFER') extra.push('inventory');
  if (kind === 'USER_VAULT_FUND' || kind === 'USER_VAULT_COLLECT') extra.push('vault', 'settings');
  if (kind === 'SALE' || kind === 'PURCHASE') extra.push('invoices');
  if (kind === 'DIRECT_PAYMENT') extra.push('customers', 'beneficiaries');
  extra.push('vault');
  return [...new Set([own, ...extra])];
}

/** Where the edit form for a transaction lives. */
export function editHref(kind: Kind, id: string, partyId?: string | null): string {
  switch (kind) {
    case 'SALE':
      return `/pos?edit=${id}`;
    case 'PURCHASE':
      return `/beneficiaries/purchase?edit=${id}`;
    case 'CUSTOMER_PAYMENT':
    case 'CUSTOMER_REFUND':
      return `/customers/${partyId}?edit=${id}`;
    case 'BENEFICIARY_PAYMENT':
    case 'BENEFICIARY_REFUND':
      return `/beneficiaries/${partyId}?edit=${id}`;
    case 'PROCESSING':
      return `/inventory?edit=${id}`;
    case 'STOCK_TRANSFER':
      return `/inventory`;
    case 'EXPENSE':
      return `/expenses?edit=${id}`;
    case 'SALARY':
      return `/employees`;
    case 'DIRECT_PAYMENT':
      return `/direct-payments?edit=${id}`;
    default:
      return `/vault?edit=${id}`;
  }
}

export type DocKind = 'invoice' | 'receipt' | 'voucher';
export function docKindOf(kind: Kind): DocKind {
  if (kind === 'SALE') return 'invoice';
  if (kind.startsWith('CUSTOMER') || kind.startsWith('BENEFICIARY') || kind === 'DIRECT_PAYMENT') return 'receipt';
  return 'voucher';
}
