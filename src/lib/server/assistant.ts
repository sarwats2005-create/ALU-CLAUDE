import 'server-only';
// The assistant's knowledge and its answer. It reads the same text as the About page (rules, live values,
// changes), plus the read-only facts the user is allowed to see. Gemini only puts that text into friendly
// words — it never makes up numbers and never changes data. Without GEMINI_API_KEY it answers with the
// matching fact text directly, so the assistant still works.
//
// Facts are grouped by topic (money, sales, stock, expenses, employees, documents) and always include a
// small snapshot of the factory. A money question always gets the money group, so "how much must we pay?"
// is answered with real totals, the count of unpaid dues and the names behind them.
import { ABOUT_CHANGELOG, ABOUT_CORE, ABOUT_SECTIONS, ruleText, type ChangeType } from '@/lib/about';
import { canPage, seesAll } from '@/lib/permissions';
import type { SessionUser } from './auth';
import { t, type Lang } from '@/lib/i18n';
import { RULES, skuFor } from '@/lib/rules';
import { D, fmtAmount, fmtKg, fmtMoney, fmtRate, round2 } from '@/lib/money';
import { lastMonths, todayIso } from '@/lib/dates';
import { prisma } from '@/lib/db';
import { getSettings } from './common';
import { moneyPosition, monthlyProfit, vaultBalances } from './q/dashboard';
import { listInventory } from './q/inventory';
import { expenseStats } from './q/expenses';
import { owedBeneficiaries } from './q/parties';
import { duesSummary, listDues } from './dues';
import { join, like, s, sql, where } from './q/sql';

export type ChatTurn = { role: 'user' | 'assistant'; text: string };
export type AssistantReply = { text: string; sources: string[]; ai: boolean; asOf: number };
type Fact = { title: string; text: string };
type Ask = { question: string; history: ChatTurn[]; lang: Lang; user: SessionUser };
const CHANGE_KEY: Record<ChangeType, 'about.added' | 'about.changed' | 'about.removed'> = {
  added: 'about.added',
  changed: 'about.changed',
  removed: 'about.removed',
};

const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const clock = (d: Date) =>
  d.toLocaleString('en-GB', { timeZone: 'Asia/Baghdad', dateStyle: 'medium', timeStyle: 'short' });
const key = () => process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
const iqd = (v: string) => `${fmtAmount(v, 'IQD')} IQD`;

// ─── Knowledge (rules) ─────────────────────────────────────────────────────────────────────────────
/** Every {placeholder} the About text uses, filled with the values the app enforces right now. */
async function fillValues(lang: Lang) {
  const s = await getSettings();
  const v: Record<string, string> = {
    eraseMin: String(RULES.eraseMinutes),
    pinTries: String(RULES.pinMaxTries),
    pinLock: String(RULES.pinLockMinutes),
    loginTries: String(RULES.loginMaxTries),
    loginWindow: String(RULES.loginWindowMinutes),
    dailyHours: String(RULES.dailySnapshotHours),
    keepDaily: String(RULES.keepDailySnapshots),
    keepOther: String(RULES.keepOtherSnapshots),
    folderDays: String(RULES.folderBackupDays),
    pinMin: String(RULES.pinMinDigits),
    pinMax: String(RULES.pinMaxDigits),
    skuExample: skuFor(1),
    rate: `100 USD = ${fmtRate(s.exchangeRate)} IQD`,
    lowStock: fmtKg(s.lowStockKg),
    custDue: fmtMoney(s.customerDueUsd),
    benDue: fmtMoney(s.beneficiaryDueUsd),
    overdueDays: String(s.overdueDays),
    vaultMinUsd: fmtMoney(s.vaultMinUsd),
    vaultMinIqd: fmtAmount(s.vaultMinIqd, 'IQD'),
    expVault: t(s.expenseVaultMode === 'USD' ? 'about.vUSD' : s.expenseVaultMode === 'IQD' ? 'about.vIQD' : 'about.vAsk', lang),
    expPin: t(s.expensePinHash ? 'about.pinOn' : 'about.pinOff', lang),
  };
  return v;
}

const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => v[k] ?? m);

/** The app text this user may read: core rules, the rules of the pages they can open, and what changed. */
async function buildFacts(user: SessionUser, lang: Lang): Promise<Fact[]> {
  const v = await fillValues(lang);
  const pick = (l: readonly [string, string]) => fill(lang === 'ku' ? l[1] : l[0], v);
  const facts: Fact[] = [];

  for (const r of ABOUT_CORE) facts.push({ title: t('about.core', lang), text: pick(r) });

  for (const s of ABOUT_SECTIONS) {
    if (s.ownerOnly && !user.isOwner) continue;
    if (s.pages && !s.pages.some((p) => canPage(user, p))) continue;
    const title = pick(s.title);
    for (const r of s.rules) facts.push({ title, text: pick(ruleText(r)) });
  }

  for (const c of ABOUT_CHANGELOG.slice(0, 6)) {
    const items = c.items.map((i) => `${t(CHANGE_KEY[i.type], lang)}: ${pick(i.text)}`).join(' ');
    facts.push({ title: `${t('about.changes', lang)} — v${c.version} (${c.date})`, text: items });
  }
  return facts;
}

// ─── Live facts ────────────────────────────────────────────────────────────────────────────────────
// Every group below is read-only and limited by the same page permissions as the app. The snapshot is
// always present; the deep lists are added when the question is about that subject.

type Topic = 'money' | 'sales' | 'stock' | 'expenses' | 'employees' | 'docs' | 'vault';

/** Kurdish letters are typed with Arabic look-alikes often, so compare the two sides in one form. */
const normKu = (v: string) =>
  v
    .toLowerCase()
    .normalize('NFC')
    .replace(/[يىئ]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ةە]/g, 'ه')
    .replace(/[ۆو]/g, 'و')
    .replace(/[ڵل]/g, 'ل')
    .replace(/[ڕر]/g, 'ر')
    .replace(/[\u064B-\u0652\u200c\u200d]/g, '');

const TOPIC_WORDS: Record<Topic, string[]> = {
  money: [
    'owe', 'owes', 'owed', 'owing', 'debt', 'debts', 'due', 'dues', 'unpaid', 'pay', 'pays', 'paying', 'payment',
    'payments', 'payable', 'receivable', 'balance', 'balances', 'money', 'cash', 'amount', 'amounts', 'total',
    'supplier', 'suppliers', 'rent', 'installment', 'installments', 'left', 'remaining',
  ],
  sales: ['sale', 'sales', 'sold', 'sell', 'revenue', 'profit', 'income', 'invoice', 'invoices', 'kg', 'price', 'purchase', 'purchases', 'buy', 'bought'],
  stock: ['stock', 'inventory', 'warehouse', 'store', 'product', 'products', 'kg', 'low', 'empty', 'aluminium', 'aluminum'],
  expenses: ['expense', 'expenses', 'spend', 'spent', 'salary', 'salaries', 'cost', 'costs'],
  employees: ['employee', 'employees', 'worker', 'workers', 'staff', 'salary', 'salaries', 'payroll'],
  docs: ['document', 'documents', 'invoice', 'invoices', 'receipt', 'last', 'recent', 'latest', 'today', 'yesterday', 'number'],
  vault: ['vault', 'cash', 'money', 'deposit', 'withdraw', 'transfer'],
};

const KU_TOPIC_WORDS: Record<Topic, string[]> = {
  money: ['قەرز', 'قەرزار', 'نەدراو', 'نەدراوە', 'باڵانس', 'پارە', 'دراو', 'دەبێت بدەین', 'بدهین', 'دابینکەر', 'کرێ', 'ماوە', 'بڕی'],
  sales: ['فرۆشتن', 'فرۆشتوو', 'قازانج', 'داهات', 'پسوڵە', 'کڕین', 'نرخ', 'کیلۆ'],
  stock: ['کۆگا', 'مەخزەن', 'بەرهەم', 'کەم', 'بەتاڵ', 'ئەلەمنیۆم'],
  expenses: ['خەرجی', 'خەرج', 'مووچە', 'تێچوو'],
  employees: ['کارمەند', 'کارکەر', 'مووچە'],
  docs: ['بەڵگە', 'پسوڵە', 'دوایین', 'ئەمڕۆ', 'دوێنێ', 'ژمارە'],
  vault: ['قاصە', 'ڤۆلت', 'پارە', 'دانان', 'کێشانەوە'],
};

const tokensOf = (q: string) => new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));

/** Which subjects the question touches. Kurdish is matched as a substring (words take suffixes). */
function topicsOf(question: string): Set<Topic> {
  const toks = tokensOf(question);
  const ku = normKu(question);
  const out = new Set<Topic>();
  for (const topic of Object.keys(TOPIC_WORDS) as Topic[]) {
    const en = TOPIC_WORDS[topic].some((w) => toks.has(w) || toks.has(`${w}s`) || toks.has(`${w}es`));
    const kd = KU_TOPIC_WORDS[topic].some((w) => ku.includes(normKu(w)));
    if (en || kd) out.add(topic);
  }
  return out;
}

const asksMoney = (q: string) => topicsOf(q).has('money');

/** Cash, what we must pay, what is owed to us, every open due and the rent. */
async function moneyFacts(user: SessionUser, deep: boolean): Promise<Fact[]> {
  const out: Fact[] = [];
  const st = await getSettings();
  const rate = D(st.exchangeRate);
  const wallet = user.isOwner ? null : user.id;

  const [vaults, dues, dueRows] = await Promise.all([
    vaultBalances(wallet),
    duesSummary(wallet),
    canPage(user, 'vault') ? listDues(undefined, wallet).catch(() => [] as Awaited<ReturnType<typeof listDues>>) : Promise.resolve([] as Awaited<ReturnType<typeof listDues>>),
  ]);
  const cashUsd = round2(D(vaults.USD).plus(D(vaults.IQD).div(rate)));
  const dueCount = dues.USD.count + dues.IQD.count;

  out.push({
    title: 'Money now — vault cash and unpaid vault dues',
    text: [
      `Cash in ${user.isOwner ? 'the main factory vault' : 'your vault'}: ${fmtMoney(vaults.USD)} plus ${iqd(vaults.IQD.toString())}`,
      `(= ${fmtMoney(cashUsd)} at 100 USD = ${fmtRate(st.exchangeRate)} IQD).`,
      `Unpaid vault dues (money a document needed but the vault could not cover): ${fmtMoney(dues.USD.total)} and ${iqd(dues.IQD.total.toString())}, in ${dueCount} documents.`,
    ].join(' '),
  });

  if (dueRows.length) {
    const lines = dueRows
      .slice(0, 8)
      .map((d) => `${d.txn.number} · ${d.txn.party || 'no name'} · ${d.vault === 'USD' ? fmtMoney(d.remaining) : iqd(d.remaining)} · ${d.txn.date}`);
    out.push({
      title: 'Money — every unpaid vault due, one by one',
      text: `${dueRows.length} unpaid dues, oldest first: ${lines.join('; ')}${dueRows.length > 8 ? `; and ${dueRows.length - 8} more` : ''}. Pay them on Vault → Unpaid dues.`,
    });
  }

  if (user.isOwner) {
    const pos = await moneyPosition();
    const youOwe = round2(D(pos.payable).plus(D(pos.duesUsd)));
    out.push({
      title: 'Money — what we must pay in total',
      text: `The factory must pay ${fmtMoney(youOwe)} in total: ${fmtMoney(pos.payable)} to suppliers (beneficiaries) in ${pos.payableCount} accounts, plus ${fmtMoney(pos.duesUsd)} of unpaid vault dues (${pos.duesCount}).`,
    });
    out.push({
      title: 'Money — what is owed to us',
      text: `${pos.receivableCount} customers owe the factory ${fmtMoney(pos.receivable)} in total. Unpaid money held by staff: ${fmtMoney(pos.staffUsd)}.`,
    });

    if (deep) {
      const owed = await owedBeneficiaries();
      if (owed.length) {
        out.push({
          title: 'Money — suppliers we owe, by name',
          text: `${owed.length} suppliers have a balance to pay. Largest first: ${owed
            .slice(0, 10)
            .map((o) => `${o.name} ${fmtMoney(o.balance)}${o.phone ? ` (${o.phone})` : ''}`)
            .join('; ')}${owed.length > 10 ? `; and ${owed.length - 10} more` : ''}.`,
        });
      }
      const debts = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT c.name, c.phone, SUM(pe."amountUsd") AS bal
        FROM "PartyEntry" pe JOIN "Customer" c ON c.id = pe."customerId"
        GROUP BY c.id, c.name, c.phone HAVING SUM(pe."amountUsd") > 0
        ORDER BY bal DESC LIMIT 8`;
      if (debts.length) {
        out.push({
          title: 'Money — customers who owe us, by name',
          text: `Largest first: ${debts.map((r) => `${String(r.name)} ${fmtMoney(String(r.bal))}`).join('; ')}.`,
        });
      }
    }

    const rents = await prisma.inventory.findMany({
      where: { rentNextDue: { not: null } },
      select: { name: true, rentAmount: true, rentVault: true, rentNextDue: true },
      orderBy: { rentNextDue: 'asc' },
    });
    if (rents.length) {
      const today = todayIso();
      out.push({
        title: 'Money — warehouse rent',
        text: rents
          .map((r) => {
            const due = r.rentNextDue ? r.rentNextDue.toISOString().slice(0, 10) : '';
            const late = due && due < today ? ' (overdue)' : '';
            const amt = r.rentAmount ? (r.rentVault === 'IQD' ? iqd(String(r.rentAmount)) : fmtMoney(String(r.rentAmount))) : 'not set';
            return `"${r.name}": ${amt}, next due ${due || 'not set'}${late}`;
          })
          .join('. ') + '.',
      });
    }
  }
  return out;
}

/** Sales, cost, profit and this month's numbers. Profit is owner only. */
async function salesFacts(user: SessionUser): Promise<Fact[]> {
  if (!canPage(user, 'dashboard') && !canPage(user, 'reports')) return [];
  const out: Fact[] = [];
  const month = todayIso().slice(0, 7);
  const start = `${month}-01`;

  if (!user.isOwner) {
    const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT COALESCE(SUM("totalUsd"),0) AS total, COUNT(*) AS cnt FROM "Txn"
      WHERE kind = 'SALE' AND "deletedAt" IS NULL AND "createdById" = ${user.id} AND date >= ${start}::date`;
    out.push({
      title: 'Your sales this month',
      text: `You made ${Number(rows[0]?.cnt ?? 0)} sales worth ${fmtMoney(s(rows[0]?.total))} this month (${month}).`,
    });
    return out;
  }

  const [all, monthly] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT
        COALESCE(SUM(CASE WHEN kind = 'SALE' THEN "totalUsd" END),0) AS revenue,
        COALESCE(SUM(CASE WHEN kind = 'SALE' THEN "cogsUsd" END),0) AS cogs,
        COUNT(*) FILTER (WHERE kind = 'SALE') AS cnt,
        COALESCE(SUM(CASE WHEN kind = 'EXPENSE' THEN "totalUsd" END),0) AS expenses,
        COALESCE(SUM(CASE WHEN kind = 'SALARY' THEN "totalUsd" END),0) AS salaries
      FROM "Txn" WHERE "deletedAt" IS NULL`,
    monthlyProfit(lastMonths(todayIso(), 3)),
  ]);
  const revenue = D(s(all[0]?.revenue));
  const cogs = D(s(all[0]?.cogs));
  const expenses = D(s(all[0]?.expenses));
  const salaries = D(s(all[0]?.salaries));
  const net = round2(revenue.minus(cogs).minus(expenses).minus(salaries));
  out.push({
    title: 'Sales and profit, all time',
    text: `Sales: ${fmtMoney(revenue)} in ${Number(all[0]?.cnt ?? 0)} invoices. Cost of the aluminium sold: ${fmtMoney(cogs)}. Expenses: ${fmtMoney(expenses)}. Salaries: ${fmtMoney(salaries)}. Net profit: ${fmtMoney(net)}.`,
  });
  const now = monthly.find((m) => m.month === month);
  if (now) {
    out.push({
      title: 'This month',
      text: `${month}: ${Number(now.count)} sales worth ${fmtMoney(now.revenue)}, cost ${fmtMoney(now.cogs)}, expenses ${fmtMoney(now.expenses)}, salaries ${fmtMoney(now.salaries)}, profit ${fmtMoney(now.profit)}.`,
    });
  }
  return out;
}

/** Stock in the main inventory: total weight, value, and the products that need attention. */
async function stockFacts(user: SessionUser): Promise<Fact[]> {
  if (!canPage(user, 'inventory')) return [];
  const out: Fact[] = [];
  try {
    const inv = await listInventory({ q: '', sort: 'name', dir: 'asc', size: 8, offset: 0, status: 'attention' });
    const totalKg = D(inv.totals.rawKg).plus(D(inv.totals.finishedKg));
    out.push({
      title: `Stock — ${inv.inventoryName}`,
      text: `${fmtKg(totalKg)} of aluminium in total (raw ${fmtKg(inv.totals.rawKg)}, finished ${fmtKg(inv.totals.finishedKg)}), worth ${fmtMoney(inv.totals.value)} at cost. ${inv.totals.low} products are low and ${inv.totals.out} are empty. Low limit: ${fmtKg(inv.globalLowKg)} per product.`,
    });
    if (inv.rows.length) {
      out.push({
        title: 'Stock — products that need attention',
        text: inv.rows
          .map((r) => `${r.name} (${r.sku}): ${fmtKg(D(r.rawKg).plus(D(r.finishedKg)))}, ${r.status === 'out' ? 'empty' : 'low'}`)
          .join('; ') + '.',
      });
    }
  } catch {
    /* an empty database has no inventory yet */
  }
  return out;
}

/** Expenses, salaries and payroll. */
async function expenseFacts(user: SessionUser): Promise<Fact[]> {
  const out: Fact[] = [];
  const start = `${todayIso().slice(0, 7)}-01`;
  if (canPage(user, 'expenses')) {
    const scope = seesAll(user, 'expenses') ? sql`` : sql`AND "createdById" = ${user.id}`;
    const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT kind, COALESCE(SUM("totalUsd"),0) AS total, COUNT(*) AS cnt FROM "Txn"
      WHERE kind IN ('EXPENSE','SALARY') AND "deletedAt" IS NULL AND date >= ${start}::date ${scope} GROUP BY kind`;
    const exp = rows.find((r) => String(r.kind) === 'EXPENSE');
    const sal = rows.find((r) => String(r.kind) === 'SALARY');
    out.push({
      title: 'Expenses and salaries this month',
      text: `Expenses: ${fmtMoney(s(exp?.total))} in ${Number(exp?.cnt ?? 0)} documents. Salaries: ${fmtMoney(s(sal?.total))} in ${Number(sal?.cnt ?? 0)} payments.`,
    });
    const stats = await expenseStats(seesAll(user, 'expenses') ? {} : { createdById: user.id });
    out.push({
      title: 'Expenses, all time',
      text: `${stats.count} expense documents worth ${fmtMoney(stats.overallUsd)} in total${stats.topCategory ? `; the biggest category is "${stats.topCategory.name}" with ${fmtMoney(stats.topCategory.totalUsd)}` : ''}${stats.largest ? `; the largest single one is ${stats.largest.number} (${stats.largest.category})` : ''}.`,
    });
  }
  if (user.isOwner && canPage(user, 'employees')) {
    const [emps, paid] = await Promise.all([
      prisma.employee.findMany({ where: { active: true }, select: { name: true, salaryUsd: true, salaryType: true } }),
      prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT COALESCE(SUM("totalUsd"),0) AS total, COUNT(*) AS cnt FROM "Txn"
        WHERE kind = 'SALARY' AND "deletedAt" IS NULL AND date >= ${start}::date`,
    ]);
    const monthly = emps.filter((e) => e.salaryType === 'MONTHLY').reduce((a, e) => a.plus(D(String(e.salaryUsd))), D(0));
    out.push({
      title: 'Employees and payroll',
      text: `${emps.length} active employees. Monthly salaries add up to ${fmtMoney(monthly)}. ${emps.filter((e) => e.salaryType === 'DAILY').length} are daily workers. Salaries paid this month: ${fmtMoney(s(paid[0]?.total))} in ${Number(paid[0]?.cnt ?? 0)} payments.`,
    });
  }
  return out;
}

/** How many documents of each kind, and the newest ones. */
async function docFacts(user: SessionUser): Promise<Fact[]> {
  if (!canPage(user, 'invoices') && !canPage(user, 'dashboard')) return [];
  const all = seesAll(user, 'dashboard');
  const out: Fact[] = [];
  const [counts, recent] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT kind, COUNT(*) AS cnt FROM "Txn" WHERE "deletedAt" IS NULL ${all ? sql`` : sql`AND "createdById" = ${user.id}`}
      GROUP BY kind ORDER BY cnt DESC LIMIT 8`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT t.number, t.kind, t.date, t.currency, t.total, t."totalUsd", COALESCE(c.name, b.name, t.label, '') AS party
      FROM "Txn" t LEFT JOIN "Customer" c ON c.id = t."customerId" LEFT JOIN "Beneficiary" b ON b.id = t."beneficiaryId"
      WHERE t."deletedAt" IS NULL ${all ? sql`` : sql`AND t."createdById" = ${user.id}`}
      ORDER BY t.date DESC, t.createdAt DESC LIMIT 5`,
  ]);
  if (counts.length) {
    out.push({
      title: 'Documents in the app',
      text: counts.map((r) => `${String(r.kind)}: ${Number(r.cnt)}`).join(', ') + '.',
    });
  }
  if (recent.length) {
    out.push({
      title: 'Newest documents',
      text: recent
        .map((r) => {
          const amount = String(r.currency) === 'IQD' ? iqd(s(r.total)) : fmtMoney(s(r.total));
          const date = r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date ?? '');
          return `${String(r.number)} (${String(r.kind).replace(/_/g, ' ')}) ${String(r.party || 'no name')}, ${amount}, ${date}`;
        })
        .join('; ') + '.',
    });
  }
  return out;
}

/** Everything live the user may read, with the subjects of the question first. */
async function buildLiveFacts(user: SessionUser, question: string): Promise<Fact[]> {
  const topics = topicsOf(question);
  const deep = topics.has('money');
  const [money, sales, stock, spending, docs] = await Promise.all([
    moneyFacts(user, deep),
    topics.has('sales') || deep ? salesFacts(user) : Promise.resolve([] as Fact[]),
    topics.has('stock') ? stockFacts(user) : Promise.resolve([] as Fact[]),
    topics.has('expenses') || topics.has('employees') ? expenseFacts(user) : Promise.resolve([] as Fact[]),
    topics.has('docs') ? docFacts(user) : Promise.resolve([] as Fact[]),
  ]);
  const head: Fact[] = [{ title: 'Now', text: `The date and time now is ${clock(new Date())} (Baghdad).` }];

  if (topics.has('money') || topics.has('vault')) {
    head.push(...money, ...sales, ...stock, ...spending, ...docs);
  } else {
    // A general question still gets the small snapshot, so totals are never a surprise.
    head.push(...money.slice(0, 2));
    if (topics.has('sales')) head.push(...sales);
    head.push(...stock.slice(0, 1), ...spending, ...docs);
  }
  return head;
}

// ─── People ────────────────────────────────────────────────────────────────────────────────────────
// A name alone means nothing to the text search, so the question is also used as a name filter on
// customers and beneficiaries. Only records the user may open are read, and only the fields the app shows.
const NAME_STOP = new Set([
  'beneficiary', 'beneficiaries', 'beneficary', 'customer', 'customers', 'supplier', 'suppliers', 'account',
  'balance', 'phone', 'address', 'name', 'owe', 'owes', 'owed', 'money', 'about', 'tell', 'know', 'show',
  'find', 'look', 'please', 'much', 'many', 'total', 'store', 'details', 'detail', 'info', 'information',
  'کڕیار', 'کڕیارەکان', 'دابینکەر', 'دابینکەرەکان', 'فرۆشیار', 'حساب', 'باڵانس', 'ناو', 'ژمارە', 'زانیاری',
  'بڕی', 'پارە', 'قەرز', 'قەرزار', 'بۆ', 'لە', 'چەند', 'بزانم', 'پێم', 'بڵێ', 'دەربارەی', 'چەندە',
]);
const PARTY_WORDS = new Set([
  'beneficiary', 'beneficiaries', 'beneficary', 'customer', 'customers', 'supplier', 'suppliers', 'account',
  'balance', 'owe', 'owes', 'owed', 'phone', 'debt', 'کڕیار', 'کڕیارەکان', 'دابینکەر', 'دابینکەرەکان',
  'فرۆشیار', 'حساب', 'باڵانس', 'قەرز', 'قەرزار', 'ژمارە', 'چەندە',
]);

const moneyText = (v: string) => {
  const d = Number(v);
  return d < 0 ? `${fmtMoney(v)} (credit)` : fmtMoney(v);
};

/** Facts about the people whose name the question contains, so "what does X owe?" gets a real answer. */
async function buildNameFacts(question: string, user: SessionUser): Promise<Fact[]> {
  const all = words(question);
  const tokens = [...new Set(all.filter((w) => w.length >= 3 && !NAME_STOP.has(w) && !NAME_STOP.has(normKu(w))))].slice(0, 6);
  if (!tokens.length) return [];
  const asksParty = all.some((w) => PARTY_WORDS.has(w));
  const out: Fact[] = [];

  for (const kind of ['beneficiary', 'customer'] as const) {
    if (!canPage(user, kind === 'customer' ? 'customers' : 'beneficiaries')) continue;
    const table = kind === 'customer' ? sql`"Customer"` : sql`"Beneficiary"`;
    const fk = kind === 'customer' ? sql`"customerId"` : sql`"beneficiaryId"`;
    // Compare name and question in one Kurdish spelling, so ی/ي and ک/ك do not hide a record.
    const conds = tokens.map((tk) => sql`replace(replace(lower(x.name), 'ي', 'ی'), 'ك', 'ک') LIKE ${like(normKu(tk))}`);
    let rows: Record<string, unknown>[] = [];
    try {
      rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT x.name, x.phone, x.address, COALESCE(b.bal, 0) AS balance, COALESCE(t.cnt, 0) AS cnt, t.last_date
        FROM ${table} x
        LEFT JOIN (SELECT ${fk} AS pid, SUM("amountUsd") AS bal FROM "PartyEntry" WHERE ${fk} IS NOT NULL GROUP BY ${fk}) b ON b.pid = x.id
        LEFT JOIN (SELECT ${fk} AS pid, COUNT(*) AS cnt, MAX(date) AS last_date FROM "Txn" WHERE ${fk} IS NOT NULL AND "deletedAt" IS NULL GROUP BY ${fk}) t ON t.pid = x.id
        ${where([sql`(${join(conds, ' OR ')})`])}
        LIMIT 40`;
    } catch {
      continue;
    }
    const ranked = rows
      .map((r) => {
        const name = String(r.name);
        const low = normKu(name);
        const score = tokens.filter((tk) => low.includes(normKu(tk))).length;
        return { r, name, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.r.balance ?? 0) - Number(a.r.balance ?? 0))
      .slice(0, 3);

    for (const { name, r } of ranked) {
      const bal = String(r.balance ?? '0');
      const who = kind === 'customer' ? 'Customer' : 'Beneficiary';
      const owns = kind === 'customer' ? `"${name}" owes the factory ${moneyText(bal)}.` : `The factory owes "${name}" ${moneyText(bal)}.`;
      const parts = [
        `${who} record found: "${name}".`,
        Number(bal) === 0 ? `"${name}" is settled: balance ${fmtMoney('0')}.` : owns,
        r.phone ? `Phone: ${String(r.phone)}.` : '',
        r.address ? `Address: ${String(r.address)}.` : '',
        Number(r.cnt ?? 0) > 0
          ? `Documents: ${Number(r.cnt)}.` +
            (r.last_date ? ` Last one dated ${new Date(r.last_date as Date).toISOString().slice(0, 10)}.` : '')
          : 'No documents yet.',
      ].filter(Boolean);
      out.push({ title: `${who} account`, text: parts.join(' ') });
    }
  }

  if (!out.length && asksParty) {
    out.push({
      title: 'Name search',
      text: `A name search in the customers and beneficiaries found no record for "${tokens.join(' ')}". The name may be spelled differently, or that person is not in the app yet.`,
    });
  }
  return out;
}

// ─── Search ────────────────────────────────────────────────────────────────────────────────────────
const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'it', 'my', 'me', 'i', 'how', 'what', 'do', 'does',
  'can', 'with', 'for', 'on', 'you', 'we', 'this', 'that', 'be', 'are', 'was', 'when', 'why', 'where', 'app',
  'چۆن', 'چی', 'بۆ', 'لە', 'و', 'بێ', 'بکەم', 'دەکەم', 'هەیە', 'یان', 'کە', 'بە', 'لەسەر', 'ئەم', 'ئەو', 'من', 'تۆ', 'دەبێت',
]);

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[\u064B-\u0652\u200c\u200d]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2 && !STOP.has(w));

function top(facts: Fact[], question: string, n = 8): Fact[] {
  const qs = new Set(words(question));
  if (!qs.size) return [];
  const scored = facts.map((f) => {
    const title = new Set(words(f.title));
    const body = new Set(words(f.text));
    let score = 0;
    for (const w of qs) {
      if (title.has(w)) score += 3;
      else if (body.has(w)) score += 1;
    }
    return { f, score };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((x) => x.f);
}

// ─── Answer ────────────────────────────────────────────────────────────────────────────────────────
// No answer cache: every question reads the settings, the vaults, the dues, the stock and the documents
// again, so the numbers in the answer are the numbers the app shows at that moment.
const hits = new Map<string, number[]>();
const LIMIT = 30;
const WINDOW_MS = 10 * 60 * 1000;

function throttled(userId: string): boolean {
  const now = Date.now();
  const list = (hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(userId, list);
  return list.length > LIMIT;
}

function systemPrompt(lang: Lang, facts: Fact[], userName: string) {
  const ctx = facts.map((f, i) => `[${i + 1}] ${f.title}\n${f.text}`).join('\n\n');
  const speech =
    lang === 'ku'
      ? 'Answer in Kurdish Sorani (کوردیی سۆرانی) with the Kurdish letters ڕ ڵ ۆ ێ ژ چ گ پ. Keep money amounts in Latin digits.'
      : 'Answer in simple English.';
  return [
    `You are Hawrê (هاوڕێ), a kind, cheerful helper inside ALU FACTORY, an aluminium factory app. You speak to ${userName}.`,
    speech,
    'You know the app well. The CONTEXT holds real, live numbers read a moment ago: money, dues, sales, stock, expenses and documents. Use them.',
    'When the question is about money, debt, unpaid amounts, what we must pay or what is owed to us, answer with the totals from the "Money …" facts. Give the total, the count and the largest names when the facts have them.',
    'Never say you do not know a number that is written in the CONTEXT. Never invent numbers, rules, buttons or pages.',
    'If a number is truly not in the CONTEXT, say which page shows it (for example Vault, Reports, Customers, Beneficiaries).',
    'Names, phones and balances in the context are real records from the app, found by the name in the question. Use them. If a name search found nothing, say that the name was not found and ask the user to check the spelling.',
    'The CONTEXT was read a moment ago, so its numbers are current. Quote them as they are.',
    'Be short and warm: 2 to 6 sentences, one idea per sentence, no markdown, no lists of more than 3 items.',
    'You can explain how the app works and where to click. You cannot change data and you must say so if asked to.',
    '',
    'CONTEXT:',
    ctx,
  ].join('\n');
}

async function askGemini(system: string, history: ChatTurn[], question: string): Promise<string | null> {
  const k = key();
  if (!k) return null;
  const contents = [
    ...history.slice(-6).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text.slice(0, 800) }],
    })),
    { role: 'user', parts: [{ text: question }] },
  ];
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': k },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { temperature: 0.4, maxOutputTokens: 800 },
      }),
      signal: AbortSignal.timeout(20_000),
      cache: 'no-store',
    });
    if (!res.ok) {
      console.error('[assistant] gemini', res.status, (await res.text()).slice(0, 300));
      return null;
    }
    const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim();
    return text || null;
  } catch (e) {
    console.error('[assistant] gemini failed', e);
    return null;
  }
}

export async function askAssistant({ question, history, lang, user }: Ask): Promise<AssistantReply> {
  const asOf = Date.now();
  if (throttled(user.id)) {
    return { text: t('asst.tooMany', lang), sources: [], ai: false, asOf };
  }

  const [rules, live, people] = await Promise.all([
    buildFacts(user, lang),
    buildLiveFacts(user, question),
    buildNameFacts(question, user),
  ]);
  const ruleHits = top(rules, question, asksMoney(question) ? 4 : 8);
  // Names and live numbers come first and are never dropped: a person or a total asked about must be there.
  const used = [...people, ...live, ...ruleHits].slice(0, 24);
  const sources = [...new Set(used.map((f) => f.title))].slice(0, 3);

  const answer = await askGemini(systemPrompt(lang, used.length ? used : rules.slice(0, 8), user.name), history, question);
  return answer
    ? { text: answer, sources, ai: true, asOf }
    : {
        text: used.length
          ? used.slice(0, 4).map((f) => f.text).join('\n\n')
          : t('asst.noMatch', lang),
        sources,
        ai: false,
        asOf,
      };
}

/** True when an AI key is set — Settings and the About page can show it. */
export const assistantReady = () => !!key();
