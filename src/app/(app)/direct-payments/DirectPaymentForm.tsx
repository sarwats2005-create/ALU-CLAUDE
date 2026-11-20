'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeftRight, CalendarDays, Save, X } from 'lucide-react';
import type { TxnDetail } from '@/lib/server/q/history';
import type { DirectDirection } from '@/lib/kinds';
import { useApp } from '@/lib/client/app-context';
import { api, qs } from '@/lib/client/api';
import { localTodayIso } from '@/lib/dates';
import { D, fmtMoney, parseDec, round2, type Cur } from '@/lib/money';
import { describeDirectPayment } from '@/lib/direct-payment-text';
import { cx } from '@/lib/cx';
import { Button, Card, Field, Segmented, Textarea } from '@/components/ui';
import { Combobox, type Option } from '@/components/Combobox';
import { DateInput } from '@/components/DateInput';
import { AmountBox } from '@/components/AmountBox';
import { EditingBanner } from '@/components/Dialog';
import { useToast } from '@/components/Toast';
import { DirectPaymentBlock } from '@/components/DirectPaymentBlock';

type Party = { id: string; name: string; phone: string; balance: string };
type Limit = { customerUsd: string; beneficiaryUsd: string; maxUsd: string; reason: null | 'customerOwesNothing' | 'youOweNothing' | 'customerNoCredit' | 'supplierNoAdvance' };
const opt = (p: Party): Option<Party> => ({ id: p.id, label: p.name, data: p });

/**
 * Record or edit a direct payment, in the order a person thinks about it: what happened (direction), who pays,
 * who receives (each with their balance in plain words), how much (never more than both balances allow), when,
 * and a preview written exactly like the saved history entry.
 */
export function DirectPaymentForm({ editing, onCancelEdit, onSaved }: { editing: TxnDetail | null; onCancelEdit: () => void; onSaved: () => void }) {
  const { t, rate: todayRate } = useApp();
  const toast = useToast();
  const [direction, setDirection] = useState<DirectDirection>('CUSTOMER_TO_SUPPLIER');
  const [customer, setCustomer] = useState<Option<Party> | null>(null);
  const [supplier, setSupplier] = useState<Option<Party> | null>(null);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Cur>('USD');
  const [date, setDate] = useState(localTodayIso());
  const [notes, setNotes] = useState('');
  const [limit, setLimit] = useState<Limit | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // Load the document being edited.
  useEffect(() => {
    if (!editing) return;
    setDirection((editing.direction as DirectDirection | null) ?? 'CUSTOMER_TO_SUPPLIER');
    if (editing.customer) setCustomer(opt({ id: editing.customer.id, name: editing.customer.name, phone: editing.customer.phone ?? '', balance: '0' }));
    if (editing.beneficiary) setSupplier(opt({ id: editing.beneficiary.id, name: editing.beneficiary.name, phone: editing.beneficiary.phone ?? '', balance: '0' }));
    setAmount(D(editing.total).toString());
    setCurrency(editing.currency as Cur);
    setDate(editing.date);
    setNotes(editing.notes ?? '');
    setErrors({});
  }, [editing]);

  // Live balances and the maximum, whenever both parties are chosen.
  useEffect(() => {
    setLimit(null);
    if (!customer || !supplier) return;
    const ctrl = new AbortController();
    api<Limit>(`/api/direct-payments/limit${qs({ customerId: customer.id, beneficiaryId: supplier.id, direction, exclude: editing?.id })}`, { signal: ctrl.signal }).then((r) => {
      if (r.ok) setLimit(r.data);
    });
    return () => ctrl.abort();
  }, [customer, supplier, direction, editing?.id]);

  const rate = editing ? editing.rate : todayRate;
  const amt = parseDec(amount);
  const amountUsd = amt && amt.gt(0) ? round2(currency === 'IQD' ? amt.div(D(rate)) : amt) : null;
  const over = !!(limit && amountUsd && amountUsd.gt(D(limit.maxUsd)));
  const blocked = !!limit?.reason;

  function reset() {
    setCustomer(null);
    setSupplier(null);
    setAmount('');
    setNotes('');
    setDate(localTodayIso());
    setErrors({});
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!customer) er.customerId = t('dp.needCustomer');
    if (!supplier) er.beneficiaryId = t('dp.needSupplier');
    if (!amountUsd) er.amount = t('v.positive');
    else if (over && limit) er.amount = t('dp.tooHigh', { max: fmtMoney(limit.maxUsd) });
    setErrors(er);
    if (Object.keys(er).length || blocked) return;
    setBusy(true);
    const body = { direction, customerId: customer!.id, beneficiaryId: supplier!.id, date, amount, currency, notes };
    const res = editing
      ? await api<{ id: string; number: string }>(`/api/direct-payments/${editing.id}`, { method: 'PUT', body })
      : await api<{ id: string; number: string }>('/api/direct-payments', { method: 'POST', body });
    setBusy(false);
    if (!res.ok) {
      if (res.fieldErrors) setErrors(res.fieldErrors);
      else toast.error(res.error);
      return;
    }
    toast.success(editing ? t('dp.updated') : t('dp.saved', { number: res.data.number }));
    if (!editing) reset();
    onSaved();
  }

  const c2s = direction === 'CUSTOMER_TO_SUPPLIER';
  const customerBalLine = (p: Party | undefined, usd: string | undefined) => {
    if (!p || usd === undefined) return null;
    const v = D(usd);
    return v.gt(0) ? t('dp.bal.custOwes', { name: p.name, amount: fmtMoney(v) }) : v.lt(0) ? t('dp.bal.custCredit', { name: p.name, amount: fmtMoney(v.neg()) }) : t('dp.bal.custZero', { name: p.name });
  };
  const supplierBalLine = (p: Party | undefined, usd: string | undefined) => {
    if (!p || usd === undefined) return null;
    const v = D(usd);
    return v.gt(0) ? t('dp.bal.youOwe', { name: p.name, amount: fmtMoney(v) }) : v.lt(0) ? t('dp.bal.supAdvance', { name: p.name, amount: fmtMoney(v.neg()) }) : t('dp.bal.supZero', { name: p.name });
  };

  const customerField = (
    <Field label={c2s ? t('dp.payer') : t('dp.receiver')} htmlFor="dp-customer" error={errors.customerId} required hint={customerBalLine(customer?.data, limit?.customerUsd) ?? undefined}>
      <Combobox<Party> id="dp-customer" value={customer} onChange={setCustomer} source={(q) => `/api/lookup/customers${qs({ q })}`} toOption={opt} placeholder={t('dp.pickCustomer')} invalid={!!errors.customerId} />
    </Field>
  );
  const supplierField = (
    <Field label={c2s ? t('dp.receiver') : t('dp.payer')} htmlFor="dp-supplier" error={errors.beneficiaryId} required hint={supplierBalLine(supplier?.data, limit?.beneficiaryUsd) ?? undefined}>
      <Combobox<Party> id="dp-supplier" value={supplier} onChange={setSupplier} source={(q) => `/api/lookup/beneficiaries${qs({ q })}`} toOption={opt} placeholder={t('dp.pickSupplier')} invalid={!!errors.beneficiaryId} />
    </Field>
  );

  const preview =
    customer && supplier && limit && !blocked && amountUsd
      ? describeDirectPayment(
          {
            direction,
            customerName: customer.label,
            beneficiaryName: supplier.label,
            currency,
            amount: amt!.toString(),
            amountUsd: amountUsd.toString(),
            rate: String(rate),
            custBalBeforeUsd: limit.customerUsd,
            benBalBeforeUsd: limit.beneficiaryUsd,
          },
          t,
        )
      : null;

  return (
    <Card className="mx-auto mb-5 max-w-3xl overflow-hidden" aria-labelledby="dp-form-title">
      {editing ? <EditingBanner text={t('dp.editing', { number: editing.number })} onCancel={onCancelEdit} cancelLabel={t('common.cancel')} /> : null}
      <header className="flex items-start gap-4 bg-tint/70 px-5 py-5 md:px-7">
        <span aria-hidden="true" className="alu-btn-primary inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-on-brand">
          <ArrowLeftRight className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 id="dp-form-title" className="text-title font-bold text-ink">
            {editing ? t('dp.editTitle') : t('dp.formTitle')}
          </h2>
          <p className="mt-1 text-meta text-muted">{t('dp.formSubtitle')}</p>
        </div>
      </header>

      <form onSubmit={submit} noValidate className="flex flex-col gap-5 px-5 pb-5 pt-6 md:px-7 md:pb-6">
        <Field label={t('dp.direction')} htmlFor="dp-direction">
          <Segmented<DirectDirection>
            label={t('dp.direction')}
            value={direction}
            onChange={setDirection}
            className="w-full"
            options={[
              { value: 'CUSTOMER_TO_SUPPLIER', label: t('dp.dir.c2s') },
              { value: 'SUPPLIER_TO_CUSTOMER', label: t('dp.dir.s2c') },
            ]}
          />
        </Field>

        {/* Payer first, receiver second — the order flips with the direction. */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {c2s ? customerField : supplierField}
          {c2s ? supplierField : customerField}
        </div>

        {blocked && limit?.reason ? (
          <p role="status" className="rounded-ctl bg-warning-tint px-4 py-3 text-meta font-medium text-warning-ink">
            {t(`dp.${limit.reason}`)}
          </p>
        ) : null}

        <Field
          label={t('common.amount')}
          htmlFor="dp-amount"
          error={errors.amount}
          required
          hint={
            limit && !blocked
              ? [t('dp.max', { max: fmtMoney(limit.maxUsd) }), currency === 'IQD' && amountUsd ? t('dp.usdEq', { usd: fmtMoney(amountUsd) }) : ''].filter(Boolean).join(' · ')
              : undefined
          }
        >
          <AmountBox id="dp-amount" value={amount} onChange={setAmount} invalid={!!errors.amount || over} vault={currency} onVault={setCurrency} optionLabel={(c) => c} />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                {t('common.date')}
              </span>
            }
            htmlFor="dp-date"
            required
          >
            <DateInput id="dp-date" value={date} onChange={setDate} />
          </Field>
          <Field label={t('common.notes')} htmlFor="dp-notes" optionalLabel={t('common.optional')}>
            <Textarea id="dp-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={1} maxLength={500} className="min-h-[var(--ctl-h)]" />
          </Field>
        </div>

        {/* Preview: exactly what the history will say. */}
        {preview ? (
          <section aria-label={t('dp.preview')} className={cx('rounded-card border px-4 py-4', over ? 'border-danger/40 bg-danger-tint/40' : 'border-brand/20 bg-tint/60')}>
            <p className="text-caption font-semibold uppercase tracking-wider text-muted">{t('dp.preview')}</p>
            <DirectPaymentBlock text={preview} />
          </section>
        ) : null}

        <div className="flex flex-col-reverse gap-3 border-t border-line-soft pt-5 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={() => (editing ? onCancelEdit() : reset())} icon={<X className="h-4 w-4" aria-hidden="true" />}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" busy={busy} disabled={blocked} className="sm:min-w-56" icon={<Save className="h-4 w-4" aria-hidden="true" />}>
            {editing ? t('dp.update') : t('dp.record')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
