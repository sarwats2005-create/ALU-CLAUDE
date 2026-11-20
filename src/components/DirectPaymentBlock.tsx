import type { DirectPaymentText } from '@/lib/direct-payment-text';

/**
 * A direct payment in plain words: who paid whom and how much, then each balance before → after, then
 * "Your vaults: not touched". Used by the form preview, the history and the detail pop-up.
 */
export function DirectPaymentBlock({ text, compact }: { text: DirectPaymentText; compact?: boolean }) {
  return (
    <div className={compact ? 'flex flex-col gap-1' : 'mt-2 flex flex-col gap-2'}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="bidi text-body font-semibold text-ink">{text.headline}</span>
        {compact ? null : <span className="num text-lead font-bold text-ink">{text.amountText}</span>}
      </p>
      <dl className="flex flex-col gap-1">
        {text.lines.map((l) => (
          <div key={l.label} className="flex flex-wrap items-baseline justify-between gap-x-4 text-meta">
            <dt className="bidi text-muted">{l.label}</dt>
            <dd className="num font-semibold text-ink" dir="ltr">
              {l.before} <span className="text-muted">→</span> {l.after}
            </dd>
          </div>
        ))}
        {compact ? null : (
          <div className="flex items-baseline justify-between gap-x-4 text-meta">
            <dt className="bidi text-muted">{text.vaults}</dt>
            <dd aria-hidden="true" className="font-bold text-success-ink">
              ✓
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}
