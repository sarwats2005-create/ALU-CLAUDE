import { route, body, listParams } from '@/lib/server/api';
import { listDirectPayments, saveDirectPayment, type DirectPaymentInput } from '@/lib/server/direct-payments';

/** Direct payments history (owner only): search, date range, paging. */
export const GET = route({ owner: true }, async ({ url }) => {
  const p = listParams(url, ['date'], 'date', 'desc');
  return listDirectPayments({ q: p.q, from: url.searchParams.get('from') ?? undefined, to: url.searchParams.get('to') ?? undefined, size: p.size, offset: p.offset, dir: p.dir });
});

/** Record a direct payment (customer → supplier or supplier → customer). Owner only. */
export const POST = route({ owner: true, fail: 'err.save' }, async ({ req, user }) => saveDirectPayment(await body<DirectPaymentInput>(req), user));
