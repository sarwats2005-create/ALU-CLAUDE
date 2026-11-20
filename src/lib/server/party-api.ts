import 'server-only';
import { NextResponse } from 'next/server';
import type { TxnKind } from '@prisma/client';
import { prisma } from '@/lib/db';
import { t } from '@/lib/i18n';
import { seesAll, seesProfit, type ActivityPage, type Page } from '@/lib/permissions';
import { route, body, listParams } from './api';
import { saveParty, deleteParty, type PartyInput } from './catalog';
import { notFound } from './errors';
import { balanceSeries, listParties, lookupParties, pageStatement, partyDetail, statementRows, type BalanceFilter, type PartyKind } from './q/parties';

const PAGE: Record<PartyKind, ActivityPage> = { customer: 'customers', beneficiary: 'beneficiaries' };

/** GET list (paginated, filterable by balance state) + POST create. */
export function partyCollection(kind: PartyKind) {
  const page = PAGE[kind];
  return {
    GET: route({ pages: [page] }, async ({ url, user }) => {
      const p = listParams(url, ['name', 'balance', 'total', 'count', 'createdAt'], 'name', 'asc');
      const st = url.searchParams.get('state') ?? '';
      const state: BalanceFilter = st === 'owes' || st === 'settled' || st === 'credit' ? st : '';
      // Staff who see only their own records: totals/counts from their own documents (balance stays complete).
      return listParties(kind, { ...p, state, createdById: seesAll(user, page) ? undefined : user.id });
    }),
    POST: route({ pages: kind === 'customer' ? ['customers', 'pos'] : ['beneficiaries'] }, async ({ req, user }) => {
      const b = await body<PartyInput>(req);
      const p = await saveParty(kind, b, user);
      return { id: p.id, name: p.name, phone: p.phone, balance: '0' };
    }),
  };
}

/** GET profile + cards + balance series, PUT update, DELETE (blocked when the party has transactions). */
export function partyItem(kind: PartyKind) {
  const page = PAGE[kind];
  return {
    GET: route<{ id: string }>({ pages: [page] }, async ({ params, user }) => {
      const own = seesAll(user, page) ? undefined : user.id;
      const [detail, rows] = await Promise.all([partyDetail(kind, params.id, own), statementRows(kind, params.id)]);
      // Profit is owner only. Staff without "see everyone's activity" see only their own documents.
      const cards = seesProfit(user) ? detail.cards : { ...detail.cards, profit: null };
      return { ...detail, cards, ownOnly: !seesAll(user, page), series: balanceSeries(rows) };
    }),
    PUT: route<{ id: string }>({ pages: [page] }, async ({ req, user, params }) => {
      const b = await body<PartyInput>(req);
      const p = await saveParty(kind, b, user, params.id);
      return { id: p.id, name: p.name };
    }),
    DELETE: route<{ id: string }>({ pages: [page] }, async ({ user, params }) => deleteParty(kind, params.id, user)),
  };
}

/** Statement rows (running balance always computed over full history, then filtered/paged). */
export function partyStatement(kind: PartyKind) {
  return {
    GET: route<{ id: string }>({ pages: [PAGE[kind]] }, async ({ params, url, lang, user }) => {
      const all = await statementRows(kind, params.id, lang);
      // Running balance stays computed over the full history; staff without the toggle see only their own lines.
      const rows = seesAll(user, PAGE[kind]) ? all : all.filter((r) => r.createdById === user.id);
      const p = listParams(url, ['date', 'number', 'amount', 'effect'], 'date', 'desc');
      return pageStatement(rows, {
        ...p,
        from: url.searchParams.get('from') ?? undefined,
        to: url.searchParams.get('to') ?? undefined,
        kindLabel: (k: TxnKind) => t(`kind.${k}`, lang),
      });
    }),
  };
}

export function partyLookup(kind: PartyKind, pages: Page[]) {
  return {
    GET: route({ pages }, async ({ url }) => {
      const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean).slice(0, 50);
      return lookupParties(kind, (url.searchParams.get('q') ?? '').trim().slice(0, 100), 20, ids);
    }),
  };
}

/** Customer avatar as an image response (cached by version query). */
export const customerAvatar = route<{ id: string }>({ pages: ['customers', 'pos', 'dashboard'] }, async ({ params }) => {
  const c = await prisma.customer.findUnique({ where: { id: params.id }, select: { avatar: true } });
  if (!c?.avatar) throw notFound();
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(c.avatar);
  if (!m) throw notFound();
  return new NextResponse(Buffer.from(m[2], 'base64'), {
    headers: { 'content-type': m[1], 'cache-control': 'private, max-age=31536000, immutable' },
  });
});
