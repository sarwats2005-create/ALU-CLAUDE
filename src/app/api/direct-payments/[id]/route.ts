import { route, body } from '@/lib/server/api';
import { saveDirectPayment, type DirectPaymentInput } from '@/lib/server/direct-payments';

/** Edit a direct payment (within the edit window). Delete goes through /api/txns/:id. Owner only. */
export const PUT = route<{ id: string }>({ owner: true, fail: 'err.update' }, async ({ req, user, params }) =>
  saveDirectPayment(await body<DirectPaymentInput>(req), user, params.id),
);
