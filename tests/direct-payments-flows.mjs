// Direct payments (DIR): customer → supplier and supplier → customer, end-to-end against a running server.
//   BASE=http://localhost:3001 OWNER_EMAIL=... OWNER_PASSWORD=... node tests/direct-payments-flows.mjs
// Creates its own customers, suppliers and stock. Never run it against production data.
const BASE = process.env.BASE ?? 'http://localhost:3000';
const EMAIL = process.env.OWNER_EMAIL ?? 'owner@alu.test';
const PASSWORD = process.env.OWNER_PASSWORD ?? 'password123';
const tag = Date.now().toString(36).toUpperCase();
const today = new Date().toISOString().slice(0, 10);

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`);
}
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const kv = c.split(';')[0];
      const k = kv.split('=')[0];
      cookie = [...cookie.split('; ').filter((x) => x && !x.startsWith(k + '=')), kv].join('; ');
    }
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
  };
}
const owner = client();
check('owner can sign in', (await owner('POST', '/api/auth/login', { email: EMAIL, password: PASSWORD })).status === 200);

const custBal = async (id) => (await owner('GET', `/api/customers/${id}`)).data.cards.balance;
const benBal = async (id) => (await owner('GET', `/api/beneficiaries/${id}`)).data.cards.balance;
const cashUsd = async () => Number((await owner('GET', '/api/vault/dues?vault=USD')).data.cash.USD);
const limit = (c, b, d) => owner('GET', `/api/direct-payments/limit?customerId=${c}&beneficiaryId=${b}&direction=${d}`);
const C2S = 'CUSTOMER_TO_SUPPLIER';
const S2C = 'SUPPLIER_TO_CUSTOMER';

// ─── Setup: supplier owed 2,000; customer owes 1,500; customer with 300 credit; supplier holding 500 advance ───
const rate = Number((await owner('GET', '/api/settings')).data.exchangeRate);
let types = (await owner('GET', '/api/lookup/types')).data;
if (!types.length) {
  await owner('POST', '/api/types', { name: `DP Type ${tag}` });
  types = (await owner('GET', '/api/lookup/types')).data;
}
const sup = (await owner('POST', '/api/beneficiaries', { name: `DP Supplier ${tag}` })).data;
const cust = (await owner('POST', '/api/customers', { name: `DP Customer ${tag}` })).data;
const pur = await owner('POST', '/api/purchases', {
  date: today, beneficiaryId: sup.id, newProduct: { name: `DP bar ${tag}`, typeId: types[0].id },
  state: 'FINISHED', kg: '1000', unitPrice: '2', currency: 'USD', vault: 'USD', cashPaid: '0',
});
const prod = (await owner('GET', `/api/lookup/products?q=${encodeURIComponent(`DP bar ${tag}`)}`)).data[0];
const sale = await owner('POST', '/api/sales', {
  date: today, customerId: cust.id, currency: 'USD', vault: 'USD', cashPaid: '0',
  lines: [{ productId: prod.id, state: 'FINISHED', kg: '500', unitPrice: '3' }],
});
check('setup: supplier owed 2,000 and customer owes 1,500', pur.status === 200 && sale.status === 200 && (await benBal(sup.id)) === '2000' && (await custBal(cust.id)) === '1500', [pur, sale.status]);
// The supplier advance below is paid out of the USD vault, which must hold the cash.
await owner('POST', '/api/vault/ops', { kind: 'VAULT_DEPOSIT', date: today, vault: 'USD', amount: '1000', label: `DP test ${tag}` });
const credCust = (await owner('POST', '/api/customers', { name: `DP Credit Customer ${tag}` })).data;
const advSup = (await owner('POST', '/api/beneficiaries', { name: `DP Advance Supplier ${tag}` })).data;
await owner('POST', '/api/payments', { kind: 'CUSTOMER_PAYMENT', partyId: credCust.id, date: today, amount: '300', currency: 'USD', vault: 'USD' });
await owner('POST', '/api/payments', { kind: 'BENEFICIARY_PAYMENT', partyId: advSup.id, date: today, amount: '500', currency: 'USD', vault: 'USD' });
check('setup: 300 customer credit and 500 supplier advance', (await custBal(credCust.id)) === '-300' && (await benBal(advSup.id)) === '-500');
const cash0 = await cashUsd();

// ─── Customer → supplier ───
const lim = await limit(cust.id, sup.id, C2S);
check('limit C→S is the smaller balance (1,500)', lim.status === 200 && lim.data.maxUsd === '1500' && lim.data.reason === null, lim);
const over = await owner('POST', '/api/direct-payments', { direction: C2S, customerId: cust.id, beneficiaryId: sup.id, date: today, amount: '1500.01', currency: 'USD' });
check('1,500.01 is over the limit → 422 on amount', over.status === 422 && !!over.data.fieldErrors?.amount, over);
const dir1 = await owner('POST', '/api/direct-payments', { direction: C2S, customerId: cust.id, beneficiaryId: sup.id, date: today, amount: '600', currency: 'USD', notes: 'Paid at the depot' });
check('600 recorded as DIR-xxxxx', dir1.status === 200 && /^DIR-\d{5}$/.test(dir1.data.number), dir1);
check('customer now owes 900, factory owes supplier 1,400', (await custBal(cust.id)) === '900' && (await benBal(sup.id)) === '1400');
check('USD vault untouched', (await cashUsd()) === cash0);
const d1 = (await owner('GET', `/api/txns/${dir1.data.id}`)).data;
check('document keeps direction and both balances before', d1.direction === C2S && d1.custBalBeforeUsd === '1500' && d1.benBalBeforeUsd === '2000' && d1.vault === null, d1);

// Review Focus 1: each statement shows only that party's own effect, in plain words.
const stmtRow = async (side, id, number) => (await owner('GET', `/api/${side}/${id}/statement?size=100`)).data.rows.find((r) => r.number === number);
const cRow = await stmtRow('customers', cust.id, dir1.data.number);
const sRow = await stmtRow('beneficiaries', sup.id, dir1.data.number);
check('customer statement: −600 (not doubled)', cRow?.effectUsd === '-600', cRow);
check('supplier statement: −600 (not doubled)', sRow?.effectUsd === '-600', sRow);
check('customer statement says who was paid', cRow?.details === `Paid Supplier DP Supplier ${tag} for you`, cRow?.details);
check('supplier statement says who paid', sRow?.details === `Received from Customer DP Customer ${tag} on our behalf`, sRow?.details);
check('statement running balance matches the card', cRow?.running === (await custBal(cust.id)), [cRow?.running]);

// Final review #1: aging reports count each party's own part once (900 owed by the customer, 1,400 owed to the supplier).
const agingRow = async (type, name) => (await owner('GET', `/api/reports/${type}`)).data.tables[0].rows.find((r) => r.name === name);
const ca = await agingRow('custAging', `DP Customer ${tag}`);
const ba = await agingRow('benAging', `DP Supplier ${tag}`);
check('customer aging shows 900 (not 300)', ca?.total === '900', ca);
check('supplier aging shows 1,400 (not 800)', ba?.total === '1400', ba);

// Final review #6: transaction history names both parties.
const hist = (await owner('GET', `/api/history?q=${dir1.data.number}`)).data.rows.find((r) => r.number === dir1.data.number);
check('history row reads "customer → supplier"', hist?.partyName === `DP Customer ${tag} → DP Supplier ${tag}`, hist?.partyName);

// Review Focus 2: edit up to the exact maximum (its own entries don't count against it).
const ed = await owner('PUT', `/api/direct-payments/${dir1.data.id}`, { direction: C2S, customerId: cust.id, beneficiaryId: sup.id, date: today, amount: '1500', currency: 'USD' });
check('edit to exactly 1,500 is accepted', ed.status === 200, ed);
check('after edit: customer 0, supplier 500', (await custBal(cust.id)) === '0' && (await benBal(sup.id)) === '500');

// Review Focus 3: IQD that converts to exactly the maximum.
const cust2 = (await owner('POST', '/api/customers', { name: `DP Customer B ${tag}` })).data;
await owner('POST', '/api/sales', { date: today, customerId: cust2.id, currency: 'USD', vault: 'USD', cashPaid: '0', lines: [{ productId: prod.id, state: 'FINISHED', kg: '100', unitPrice: '3' }] });
const iqd = await owner('POST', '/api/direct-payments', { direction: C2S, customerId: cust2.id, beneficiaryId: sup.id, date: today, amount: String(300 * rate), currency: 'IQD' });
check('IQD amount worth exactly the 300 maximum is accepted', iqd.status === 200, iqd);
check('…customer B owes 0, supplier 200', (await custBal(cust2.id)) === '0' && (await benBal(sup.id)) === '200');

// Review Focus 5: wrong-way / empty balances, missing party.
const no1 = await owner('POST', '/api/direct-payments', { direction: C2S, customerId: credCust.id, beneficiaryId: sup.id, date: today, amount: '10', currency: 'USD' });
check('C→S when the customer owes nothing → 422 on customerId', no1.status === 422 && !!no1.data.fieldErrors?.customerId, no1);
const no2 = await owner('POST', '/api/direct-payments', { direction: S2C, customerId: credCust.id, beneficiaryId: sup.id, date: today, amount: '10', currency: 'USD' });
check('S→C when the supplier holds no advance → 422 on beneficiaryId', no2.status === 422 && !!no2.data.fieldErrors?.beneficiaryId, no2);
const no3 = await owner('POST', '/api/direct-payments', { direction: C2S, customerId: cust.id, date: today, amount: '10', currency: 'USD' });
check('missing supplier → 422 on beneficiaryId', no3.status === 422 && !!no3.data.fieldErrors?.beneficiaryId, no3);

// ─── Supplier → customer ───
const lim2 = await limit(credCust.id, advSup.id, S2C);
check('limit S→C is the smaller of credit 300 / advance 500', lim2.data?.maxUsd === '300', lim2);
const dir2 = await owner('POST', '/api/direct-payments', { direction: S2C, customerId: credCust.id, beneficiaryId: advSup.id, date: today, amount: '300', currency: 'USD' });
check('S→C 300 recorded', dir2.status === 200, dir2);
check('credit customer 0, advance supplier −200', (await custBal(credCust.id)) === '0' && (await benBal(advSup.id)) === '-200');

// Review Focus 4: delete after later activity restores exactly the document's amount.
await owner('POST', '/api/payments', { kind: 'CUSTOMER_PAYMENT', partyId: cust2.id, date: today, amount: '50', currency: 'USD', vault: 'USD' });
const cb = Number(await custBal(cust.id));
const sb = Number(await benBal(sup.id));
const del = await owner('DELETE', `/api/txns/${dir1.data.id}`);
check('delete DIR → 200', del.status === 200, del);
check('customer +1,500 and supplier +1,500 back', Number(await custBal(cust.id)) === cb + 1500 && Number(await benBal(sup.id)) === sb + 1500);
check('USD vault only moved by the real 50 payment', (await cashUsd()) === cash0 + 50);

// ─── Staff can't use it ───
const uEmail = `dpclerk-${tag.toLowerCase()}@alu.test`;
await owner('POST', '/api/users', { name: `DP Clerk ${tag}`, email: uEmail, password: 'clerkpass1', permissions: ['page:vault', 'page:customers', 'page:dashboard', 'activity:dashboard'] });
const clerk = client();
await clerk('POST', '/api/auth/login', { email: uEmail, password: 'clerkpass1' });
check('staff GET /api/direct-payments → 403', (await clerk('GET', '/api/direct-payments')).status === 403);
check('staff POST /api/direct-payments → 403', (await clerk('POST', '/api/direct-payments', { direction: C2S, customerId: cust2.id, beneficiaryId: sup.id, date: today, amount: '1', currency: 'USD' })).status === 403);
check("staff can't delete a DIR", (await clerk('DELETE', `/api/txns/${dir2.data.id}`)).status >= 403);
// Final review #3: staff with "see everyone's activity" still never see direct payments in the history list.
const sh = await clerk('GET', '/api/history?size=100');
check('staff history has no DIR rows', sh.status === 200 && !sh.data.rows.some((r) => r.kind === 'DIRECT_PAYMENT'), sh.data.rows?.filter((r) => r.kind === 'DIRECT_PAYMENT').map((r) => r.number));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
