'use client';
import { useApp } from '@/lib/client/app-context';
import type { Cur } from '@/lib/money';
import { cx } from '@/lib/cx';

/**
 * The amount: one tall field with the currency at its start. When the vault is chosen per expense, the
 * currency is a two-way switch (USD vault / IQD vault); when Settings fixes the vault it is a plain label.
 */
export function AmountBox({
  id,
  value,
  onChange,
  invalid,
  vault,
  onVault,
  optionLabel,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  vault: Cur;
  onVault?: (v: Cur) => void;
  /** Accessible name of each USD/IQD option (default: the vault's name, e.g. "USD Vault"). */
  optionLabel?: (c: Cur) => string;
}) {
  const { t } = useApp();
  return (
    <div
      dir="ltr"
      className={cx(
        'alu-field flex h-[4.5rem] w-full min-w-0 items-center gap-2 rounded-ctl ps-2 pe-4 motion-safe:transition-[background-color,border-color,box-shadow] motion-safe:duration-[var(--motion-base)]',
        'focus-within:border-[color-mix(in_srgb,var(--brand)_55%,var(--line))] focus-within:bg-surface-solid focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--brand)_14%,transparent)]',
      )}
      aria-invalid={invalid || undefined}
    >
      {onVault ? (
        <div role="radiogroup" aria-label={t('common.currency')} className="flex shrink-0 gap-0.5 rounded-[10px] bg-surface-2 p-1 ring-1 ring-line-soft">
          {(['USD', 'IQD'] as const).map((c) => {
            const on = c === vault;
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={optionLabel ? optionLabel(c) : t(`vault.${c}`)}
                onClick={() => onVault(c)}
                className={cx(
                  'h-11 min-w-14 rounded-[7px] px-3 text-meta font-bold tracking-wide motion-safe:transition-[background-color,color] motion-safe:duration-[var(--motion-base)]',
                  on ? 'alu-btn-primary text-on-brand' : 'text-muted hover:bg-surface-solid hover:text-ink',
                )}
              >
                {c}
              </button>
            );
          })}
        </div>
      ) : (
        <span className="inline-flex h-11 shrink-0 items-center rounded-[10px] bg-surface-2 px-3 text-meta font-bold tracking-wide text-muted ring-1 ring-line-soft">{vault}</span>
      )}
      <span className="mx-1 h-8 w-px shrink-0 bg-line" aria-hidden="true" />
      <input
        id={id}
        dir="ltr"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : `${id}-hint`}
        className="num h-full min-w-0 flex-1 bg-transparent text-[28px] font-bold leading-none tracking-tight text-ink placeholder:font-semibold placeholder:text-muted/60 focus:outline-none"
      />
    </div>
  );
}
