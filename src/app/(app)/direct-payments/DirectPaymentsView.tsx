'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeftRight, Eye, Pencil } from 'lucide-react';
import type { TxnDetail } from '@/lib/server/q/history';
import type { DirectPaymentRow } from '@/lib/server/direct-payments';
import { useApp } from '@/lib/client/app-context';
import { api } from '@/lib/client/api';
import { useRemote } from '@/lib/client/use-remote';
import { fmtDate } from '@/lib/dates';
import { describeDirectPayment } from '@/lib/direct-payment-text';
import { isLocked } from '@/lib/lock';
import { Card, IconButton, PageHeader } from '@/components/ui';
import { DataTable, Pager, SearchBox, useListState, type Column } from '@/components/DataTable';
import { DateRange } from '@/components/DateInput';
import { HeroCoins } from '@/components/hero-art';
import { useTxnPanel } from '@/components/TxnPanel';
import { useToast } from '@/components/Toast';
import { DirectPaymentBlock } from '@/components/DirectPaymentBlock';
import { DirectPaymentForm } from './DirectPaymentForm';

export function DirectPaymentsView({ editId }: { editId: string | null }) {
  const { t, bump, dataVersion } = useApp();
  const toast = useToast();
  const router = useRouter();
  const panel = useTxnPanel();
  const L = useListState('date', 'desc', { from: '', to: '' });
  const list = useRemote<{ total: number; rows: DirectPaymentRow[] }>(`/api/direct-payments${L.query}`, { keepPrevious: true });
  const [editing, setEditing] = useState<TxnDetail | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  // Deleting from the pop-up (or any other change) refreshes the history.
  useEffect(() => list.reload(), [dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Edit link from elsewhere (/direct-payments?edit=…), e.g. the pop-up's Edit button.
  useEffect(() => {
    if (editId) void startEdit(editId);
  }, [editId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function startEdit(id: string) {
    const res = await api<TxnDetail>(`/api/txns/${id}`);
    if (!res.ok || res.data.kind !== 'DIRECT_PAYMENT' || res.data.deletedAt) return toast.error(res.ok ? t('err.notFound') : res.error);
    setEditing(res.data);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function cancelEdit() {
    setEditing(null);
    if (editId) router.replace('/direct-payments');
  }

  const text = (r: DirectPaymentRow) =>
    describeDirectPayment(
      {
        direction: r.direction,
        customerName: r.customerName,
        beneficiaryName: r.beneficiaryName,
        currency: r.currency,
        amount: r.amount,
        amountUsd: r.amountUsd,
        rate: r.rate,
        custBalBeforeUsd: r.custBalBeforeUsd,
        benBalBeforeUsd: r.benBalBeforeUsd,
      },
      t,
    );

  const actions = (r: DirectPaymentRow) => (
    <span className="inline-flex gap-1">
      <IconButton label={t('common.view')} onClick={() => panel.open(r.id)}>
        <Eye className="h-4 w-4" aria-hidden="true" />
      </IconButton>
      {!isLocked('DIRECT_PAYMENT', r.createdAt) ? (
        <IconButton label={t('common.edit')} onClick={() => void startEdit(r.id)}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      ) : null}
    </span>
  );

  const cols: Column<DirectPaymentRow>[] = [
    {
      key: 'date',
      label: t('common.date'),
      sortable: true,
      render: (r) => (
        <span className="num whitespace-nowrap text-muted">
          {fmtDate(r.date)}
          <span className="block text-caption font-semibold text-brand-ink">{r.number}</span>
        </span>
      ),
    },
    {
      key: 'what',
      label: t('dp.colWhat'),
      className: 'min-w-[340px] text-start',
      render: (r) => (
        <span className="block text-start">
          <DirectPaymentBlock text={text(r)} compact />
          {r.notes ? <span className="bidi mt-1 block text-caption text-muted">{r.notes}</span> : null}
        </span>
      ),
    },
    { key: 'amount', label: t('common.amount'), align: 'end', render: (r) => <span className="num whitespace-nowrap font-semibold text-ink">{text(r).amountText}</span> },
    { key: 'actions', label: <span className="sr-only">{t('common.actions')}</span>, align: 'end', render: actions },
  ];

  return (
    <div>
      <PageHeader icon={<ArrowLeftRight aria-hidden="true" />} art={<HeroCoins />} title={t('dp.title')} subtitle={t('dp.subtitle')} />

      <div ref={formRef} className="scroll-mt-4">
        <DirectPaymentForm
          editing={editing}
          onCancelEdit={cancelEdit}
          onSaved={() => {
            if (editing) cancelEdit();
            bump();
            list.reload();
          }}
        />
      </div>

      <Card className="overflow-hidden" aria-labelledby="dp-list-title">
        <div className="px-5 pt-5">
          <h2 id="dp-list-title" className="text-title font-semibold text-ink">
            {t('dp.listTitle')}
          </h2>
        </div>
        <div className="flex flex-col gap-2 px-5 pb-4 pt-4 xl:flex-row xl:flex-wrap xl:items-center">
          <SearchBox value={L.q} onChange={L.setQ} placeholder={t('dp.searchPh')} className="xl:w-80" />
          <DateRange idPrefix="dp" from={L.filters.from} to={L.filters.to} onFrom={(v) => L.setFilter('from', v)} onTo={(v) => L.setFilter('to', v)} />
        </div>
        <DataTable
          rows={list.data?.rows}
          columns={cols}
          sort={L.sort}
          dir={L.dir}
          onSort={L.onSort}
          loading={list.loading}
          minWidth={760}
          caption={t('dp.listTitle')}
          rowClassName={(r) => (editing?.id === r.id ? 'bg-warning-tint/50' : undefined)}
          empty={<p className="text-body text-muted">{L.hasFilters ? t('common.noResults') : t('dp.empty')}</p>}
          mobile={(r) => (
            <span className="flex flex-col gap-2">
              <span className="flex items-baseline justify-between gap-3">
                <span className="num text-caption text-muted">
                  {fmtDate(r.date)} · {r.number}
                </span>
                <span className="num font-semibold text-ink">{text(r).amountText}</span>
              </span>
              <DirectPaymentBlock text={text(r)} compact />
              {r.notes ? <span className="bidi text-caption text-muted">{r.notes}</span> : null}
              {actions(r)}
            </span>
          )}
        />
        {list.data ? <Pager total={list.data.total} page={L.page} size={L.size} onPage={L.setPage} onSize={L.setSize} /> : null}
      </Card>
    </div>
  );
}
