'use client';
import { useApp } from '@/lib/client/app-context';
import { Dialog } from './Dialog';
import { Button } from './ui';

export type VaultRow = { label: string; before: string; after: string };

/**
 * Confirmation before an invoice edit is saved. An edit puts back what the invoice moved before and then
 * takes the new amounts, so vault cash changes by the difference — the same for the party balance and stock.
 * The rows show the amounts before and after, so the user sees what the vaults will do.
 */
export function EditVaultWarning({
  open,
  number,
  rows,
  onCancel,
  onConfirm,
  busy,
}: {
  open: boolean;
  number: string;
  rows: VaultRow[];
  onCancel: () => void;
  onConfirm: () => void;
  busy: boolean;
}) {
  const { t } = useApp();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="md"
      title={t('edit.warnTitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button onClick={onConfirm} busy={busy}>
            {t('edit.warnGo')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="alert" className="rounded-ctl bg-warning-tint px-4 py-3 text-body text-warning-ink">
          <p className="font-semibold">{t('edit.warnHead', { number })}</p>
          <p className="mt-1 text-meta">{t('edit.warnBody')}</p>
        </div>
        <dl className="flex flex-col gap-2">
          {rows.map((r) => (
            <div key={r.label} className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2 last:border-0">
              <dt className="text-meta text-muted">{r.label}</dt>
              <dd className="num flex items-baseline gap-2 text-body text-ink">
                <span className="text-muted line-through">{r.before}</span>
                <span className="text-muted" aria-hidden="true">
                  →
                </span>
                <span className="font-semibold">{r.after}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Dialog>
  );
}
