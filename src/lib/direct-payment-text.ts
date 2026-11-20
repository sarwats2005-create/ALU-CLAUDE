// Plain-language sentences for a direct payment (DIR). Pure: used by the page, the detail pop-up, both parties'
// statements and the printout, so the wording is identical everywhere. Balances follow PartyEntry signs
// (customer: + owes the factory, − credit; supplier: + the factory owes them, − they hold an advance) and are
// shown to people as positive amounts with plain labels.
import type { DictKey } from './i18n/dict';
import type { Params } from './i18n';
import type { DirectDirection } from './kinds';
import { D, fmtMoney, fmtNum } from './money';

export type TFn = (key: DictKey, params?: Params) => string;

export type DirectPaymentFacts = {
  direction: DirectDirection;
  customerName: string;
  beneficiaryName: string;
  currency: 'USD' | 'IQD';
  /** Amount in `currency`. */
  amount: string;
  amountUsd: string;
  /** IQD per 1 USD, as stored on the document. */
  rate: string;
  custBalBeforeUsd: string;
  benBalBeforeUsd: string;
};

export type DirectPaymentText = {
  headline: string;
  lines: { label: string; before: string; after: string }[];
  vaults: string;
  amountText: string;
};

export function describeDirectPayment(d: DirectPaymentFacts, t: TFn): DirectPaymentText {
  const names = { customer: d.customerName, supplier: d.beneficiaryName };
  const amt = D(d.amountUsd);
  const c = D(d.custBalBeforeUsd);
  const b = D(d.benBalBeforeUsd);
  const c2s = d.direction === 'CUSTOMER_TO_SUPPLIER';
  // Customer → supplier: debt and payable both shrink. Supplier → customer: credit and advance both shrink.
  const lines = c2s
    ? [
        { label: t('dp.line.custOwes', names), before: fmtMoney(c), after: fmtMoney(c.minus(amt)) },
        { label: t('dp.line.youOwe', names), before: fmtMoney(b), after: fmtMoney(b.minus(amt)) },
      ]
    : [
        { label: t('dp.line.custCredit', names), before: fmtMoney(c.neg()), after: fmtMoney(c.neg().minus(amt)) },
        { label: t('dp.line.supAdvance', names), before: fmtMoney(b.neg()), after: fmtMoney(b.neg().minus(amt)) },
      ];
  const amountText =
    d.currency === 'IQD'
      ? t('dp.iqdAmount', { iqd: fmtMoney(d.amount, 'IQD'), usd: fmtMoney(amt), rate: fmtNum(d.rate, 0) })
      : fmtMoney(amt);
  return { headline: t(c2s ? 'dp.head.c2s' : 'dp.head.s2c', names), lines, vaults: t('dp.vaults'), amountText };
}

/** One line for a party's statement, written from that party's side. */
export function statementText(side: 'customer' | 'supplier', d: DirectPaymentFacts, t: TFn): string {
  const names = { customer: d.customerName, supplier: d.beneficiaryName };
  const c2s = d.direction === 'CUSTOMER_TO_SUPPLIER';
  if (side === 'customer') return t(c2s ? 'dp.stmt.c2s.customer' : 'dp.stmt.s2c.customer', names);
  return t(c2s ? 'dp.stmt.c2s.supplier' : 'dp.stmt.s2c.supplier', names);
}
