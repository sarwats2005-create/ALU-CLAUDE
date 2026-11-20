// Plain-language sentences for direct payments. Run: npx tsx tests/direct-payment-text.test.ts
import assert from 'node:assert/strict';
import { t as translate, type Params } from '@/lib/i18n';
import type { DictKey } from '@/lib/i18n/dict';
import { fmtMoney } from '@/lib/money';
import { describeDirectPayment, statementText } from '@/lib/direct-payment-text';

const t = (k: DictKey, p?: Params) => translate(k, 'en', p);
let n = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`PASS  ${name}`);
};

const c2s = {
  direction: 'CUSTOMER_TO_SUPPLIER' as const,
  customerName: 'Ahmad',
  beneficiaryName: 'Karwan',
  currency: 'USD' as const,
  amount: '5000',
  amountUsd: '5000',
  rate: '1485',
  custBalBeforeUsd: '10000',
  benBalBeforeUsd: '8000',
};
const s2c = { ...c2s, direction: 'SUPPLIER_TO_CUSTOMER' as const, amount: '3000', amountUsd: '3000', custBalBeforeUsd: '-3000', benBalBeforeUsd: '-5000' };

ok('customer → supplier: headline, both balances before → after, vaults untouched', () => {
  const d = describeDirectPayment(c2s, t);
  assert.equal(d.headline, 'Customer Ahmad paid Supplier Karwan directly');
  assert.deepEqual(d.lines, [
    { label: 'What Ahmad owes you', before: fmtMoney(10000), after: fmtMoney(5000) },
    { label: 'What you owe Karwan', before: fmtMoney(8000), after: fmtMoney(3000) },
  ]);
  assert.equal(d.vaults, 'Your vaults: not touched');
  assert.equal(d.amountText, fmtMoney(5000));
});

ok('supplier → customer: credit and advance shown as positive amounts going down', () => {
  const d = describeDirectPayment(s2c, t);
  assert.equal(d.headline, 'Supplier Karwan paid Customer Ahmad for you');
  assert.deepEqual(d.lines, [
    { label: "Ahmad's credit with you", before: fmtMoney(3000), after: fmtMoney(0) },
    { label: "Karwan's advance from you", before: fmtMoney(5000), after: fmtMoney(2000) },
  ]);
});

ok('IQD amount shows the USD equivalent and the rate used', () => {
  const d = describeDirectPayment({ ...c2s, currency: 'IQD', amount: '7425000' }, t);
  assert.equal(d.amountText, `${fmtMoney(7425000, 'IQD')} (= ${fmtMoney(5000)} at 1,485)`);
});

ok('statement lines speak from each party’s side', () => {
  assert.equal(statementText('customer', c2s, t), 'Paid Supplier Karwan for you');
  assert.equal(statementText('supplier', c2s, t), 'Received from Customer Ahmad on our behalf');
  assert.equal(statementText('customer', s2c, t), 'Received from Supplier Karwan for your credit');
  assert.equal(statementText('supplier', s2c, t), 'Paid Customer Ahmad from our advance');
});

console.log(`\n${n} passed, 0 failed`);
