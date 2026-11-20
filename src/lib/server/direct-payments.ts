import 'server-only';
import type { Prisma } from '@prisma/client';
import { prisma, withTx, type Tx } from '@/lib/db';
import { D, Dec, fmtMoney, round2, roundMoney, toUsd } from '@/lib/money';
import { dbToIso, isoToDb } from '@/lib/dates';
import type { DirectDirection } from '@/lib/kinds';
import { Validator, fieldError } from './errors';
import { beneficiaryBalance, customerBalance, nextNumber, partyMove, reverseEffects, type Src } from './ledger';
import { cleanMultiline, currentRate, reqCurrency, reqDate, reqPositive } from './common';
import { audit } from './audit';
import { loadForEdit, lockParties, snapshotTxn, stamp, type Actor, type Saved } from './txns';

// ─── Direct payments (DIR) ───────────────────────────────────────────────────────────────────────
// A customer pays a supplier directly (or a supplier pays a customer for the factory). One document,
// two party balances change, no factory vault is touched. Owner only (enforced by the routes).
//
// PartyEntry signs (customer: + owes the factory; supplier: + the factory owes them):
//   customer → supplier: customer −amountUsd, supplier −amountUsd   (debt and payable both shrink)
//   supplier → customer: customer +amountUsd, supplier +amountUsd   (credit and advance both used up)

export const DIRECTIONS: DirectDirection[] = ['CUSTOMER_TO_SUPPLIER', 'SUPPLIER_TO_CUSTOMER'];
export const isDirection = (v: unknown): v is DirectDirection => typeof v === 'string' && (DIRECTIONS as string[]).includes(v);

export type DirectPaymentInput = {
  direction?: string;
  customerId?: string;
  beneficiaryId?: string;
  date?: string;
  amount?: string;
  currency?: string;
  notes?: string;
};

type Reason = null | 'customerOwesNothing' | 'youOweNothing' | 'customerNoCredit' | 'supplierNoAdvance';

/** The most a direct payment may settle, from the two balances (USD), and why it's 0 when it is. */
function limitOf(direction: DirectDirection, c: Dec, b: Dec): { max: Dec; reason: Reason; field: 'customerId' | 'beneficiaryId' | null } {
  if (direction === 'CUSTOMER_TO_SUPPLIER') {
    if (!c.gt(0)) return { max: D(0), reason: 'customerOwesNothing', field: 'customerId' };
    if (!b.gt(0)) return { max: D(0), reason: 'youOweNothing', field: 'beneficiaryId' };
    return { max: Dec.min(c, b), reason: null, field: null };
  }
  if (!c.lt(0)) return { max: D(0), reason: 'customerNoCredit', field: 'customerId' };
  if (!b.lt(0)) return { max: D(0), reason: 'supplierNoAdvance', field: 'beneficiaryId' };
  return { max: Dec.min(c.neg(), b.neg()), reason: null, field: null };
}

/** Balances without one document's own entries (so an edit isn't limited by what it already settled). */
async function balancesExcluding(customerId: string, beneficiaryId: string, excludeTxnId?: string) {
  const not = excludeTxnId ? { NOT: { txnId: excludeTxnId } } : {};
  const [c, b] = await Promise.all([
    prisma.partyEntry.aggregate({ where: { customerId, ...not }, _sum: { amountUsd: true } }),
    prisma.partyEntry.aggregate({ where: { beneficiaryId, ...not }, _sum: { amountUsd: true } }),
  ]);
  return { c: D(c._sum.amountUsd), b: D(b._sum.amountUsd) };
}

/** Live limit for the form: both balances, the maximum allowed, and the plain reason when nothing is allowed. */
export async function directLimit(customerId: string, beneficiaryId: string, direction: DirectDirection, excludeTxnId?: string) {
  const { c, b } = await balancesExcluding(customerId, beneficiaryId, excludeTxnId);
  const l = limitOf(direction, c, b);
  return { customerUsd: c.toString(), beneficiaryUsd: b.toString(), maxUsd: round2(l.max).toString(), reason: l.reason };
}

/** Record or edit a direct payment. */
export async function saveDirectPayment(input: DirectPaymentInput, actor: Actor, editId?: string): Promise<Saved> {
  const v = new Validator();
  if (!isDirection(input.direction)) v.add('direction', 'v.required');
  if (!input.customerId) v.add('customerId', 'dp.needCustomer');
  if (!input.beneficiaryId) v.add('beneficiaryId', 'dp.needSupplier');
  const date = reqDate(v, 'date', input.date);
  const amount = reqPositive(v, 'amount', input.amount);
  const currency = reqCurrency(v, 'currency', input.currency);
  v.throwIfAny();
  const direction = input.direction as DirectDirection;

  return withTx(async (tx: Tx) => {
    const old = editId ? await loadForEdit(tx, editId, ['DIRECT_PAYMENT'], actor) : null;
    await lockParties(tx, [input.customerId, input.beneficiaryId, old?.customerId, old?.beneficiaryId]);
    const [cust, ben] = await Promise.all([
      tx.customer.findUnique({ where: { id: input.customerId! }, select: { id: true, name: true } }),
      tx.beneficiary.findUnique({ where: { id: input.beneficiaryId! }, select: { id: true, name: true } }),
    ]);
    if (!cust) throw fieldError('customerId', 'dp.needCustomer');
    if (!ben) throw fieldError('beneficiaryId', 'dp.needSupplier');
    const before = old ? await snapshotTxn(tx, old.id) : null;
    // Undo the old entries first: the limit and the "before" snapshot then describe this document alone.
    if (old) await reverseEffects(tx, { txnId: old.id, kind: old.kind, date: old.date });

    const rate = old ? D(old.rate) : await currentRate(tx);
    const amt = roundMoney(amount, currency);
    if (amt.isZero()) throw fieldError('amount', 'v.positive');
    const amtUsd = round2(toUsd(amt, currency, rate));

    const c = await customerBalance(tx, cust.id);
    const b = await beneficiaryBalance(tx, ben.id);
    const l = limitOf(direction, c, b);
    if (l.reason) throw fieldError(l.field!, `dp.${l.reason}`);
    if (amtUsd.gt(round2(l.max))) throw fieldError('amount', 'dp.tooHigh', { max: fmtMoney(round2(l.max)) });

    const data = {
      date,
      direction,
      customerId: cust.id,
      beneficiaryId: ben.id,
      currency,
      rate: rate.toString(),
      total: amt.toString(),
      totalUsd: amtUsd.toString(),
      cashPaid: '0',
      cashPaidUsd: '0',
      vault: null,
      vaultAmount: '0',
      vaultOwnerUserId: null,
      label: `${cust.name} → ${ben.name}`,
      custBalBeforeUsd: c.toString(),
      benBalBeforeUsd: b.toString(),
      notes: cleanMultiline(input.notes),
    };

    let txnId: string;
    let number: string;
    if (old) {
      await tx.txn.update({ where: { id: old.id }, data: { ...data, ...stamp(actor, false) } });
      txnId = old.id;
      number = old.number;
    } else {
      number = await nextNumber(tx, 'DIRECT_PAYMENT');
      const t = await tx.txn.create({ data: { ...data, number, kind: 'DIRECT_PAYMENT', ...stamp(actor, true) } });
      txnId = t.id;
    }
    const src: Src = { txnId, kind: 'DIRECT_PAYMENT', date };
    const sign = direction === 'CUSTOMER_TO_SUPPLIER' ? amtUsd.neg() : amtUsd;
    await partyMove(tx, src, { customerId: cust.id }, sign);
    await partyMove(tx, src, { beneficiaryId: ben.id }, sign);
    await audit({ user: actor, action: old ? 'update' : 'create', module: 'vault', reference: number, before, after: await snapshotTxn(tx, txnId) }, tx);
    return { id: txnId, number };
  });
}

export type DirectPaymentRow = {
  id: string;
  number: string;
  date: string;
  direction: DirectDirection;
  customerId: string;
  customerName: string;
  beneficiaryId: string;
  beneficiaryName: string;
  currency: 'USD' | 'IQD';
  amount: string;
  amountUsd: string;
  rate: string;
  custBalBeforeUsd: string;
  benBalBeforeUsd: string;
  notes: string;
  createdByName: string;
  createdAt: string;
};

/** History of direct payments (search by number, party name or notes; date range). */
export async function listDirectPayments(p: { q?: string; from?: string; to?: string; size: number; offset: number; dir: 'asc' | 'desc' }) {
  const where: Prisma.TxnWhereInput = { kind: 'DIRECT_PAYMENT', deletedAt: null };
  if (p.from || p.to) where.date = { ...(p.from ? { gte: isoToDb(p.from) } : {}), ...(p.to ? { lte: isoToDb(p.to) } : {}) };
  if (p.q) {
    where.OR = [
      { number: { contains: p.q, mode: 'insensitive' } },
      { notes: { contains: p.q, mode: 'insensitive' } },
      { customer: { name: { contains: p.q, mode: 'insensitive' } } },
      { beneficiary: { name: { contains: p.q, mode: 'insensitive' } } },
    ];
  }
  const [rows, total] = await Promise.all([
    prisma.txn.findMany({
      where,
      orderBy: [{ date: p.dir }, { createdAt: p.dir }],
      take: p.size,
      skip: p.offset,
      include: { customer: { select: { name: true } }, beneficiary: { select: { name: true } } },
    }),
    prisma.txn.count({ where }),
  ]);
  return {
    total,
    rows: rows.map(
      (t): DirectPaymentRow => ({
        id: t.id,
        number: t.number,
        date: dbToIso(t.date),
        direction: t.direction as DirectDirection,
        customerId: t.customerId ?? '',
        customerName: t.customer?.name ?? '',
        beneficiaryId: t.beneficiaryId ?? '',
        beneficiaryName: t.beneficiary?.name ?? '',
        currency: t.currency,
        amount: t.total.toString(),
        amountUsd: t.totalUsd.toString(),
        rate: t.rate.toString(),
        custBalBeforeUsd: t.custBalBeforeUsd?.toString() ?? '0',
        benBalBeforeUsd: t.benBalBeforeUsd?.toString() ?? '0',
        notes: t.notes,
        createdByName: t.createdByName,
        createdAt: t.createdAt.toISOString(),
      }),
    ),
  };
}

