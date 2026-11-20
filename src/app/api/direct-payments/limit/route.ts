import { route } from '@/lib/server/api';
import { directLimit, isDirection } from '@/lib/server/direct-payments';
import { fieldError } from '@/lib/server/errors';

/** Both balances and the most a direct payment may settle right now (?exclude=<id> while editing). Owner only. */
export const GET = route({ owner: true }, async ({ url }) => {
  const sp = url.searchParams;
  const customerId = sp.get('customerId') ?? '';
  const beneficiaryId = sp.get('beneficiaryId') ?? '';
  const direction = sp.get('direction');
  if (!customerId) throw fieldError('customerId', 'dp.needCustomer');
  if (!beneficiaryId) throw fieldError('beneficiaryId', 'dp.needSupplier');
  if (!isDirection(direction)) throw fieldError('direction', 'v.required');
  return directLimit(customerId, beneficiaryId, direction, sp.get('exclude') ?? undefined);
});
