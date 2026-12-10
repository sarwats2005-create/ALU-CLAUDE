'use client';
import { useState } from 'react';
import Image from 'next/image';
import { useApp } from '@/lib/client/app-context';
import { Dialog } from '../Dialog';
import { AssistantChat } from './AssistantChat';

/** Hawrê in the corner. He sits on the start side so he never covers the exchange-rate pill. */
export function AssistantFab() {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('asst.open')}
        title={t('asst.open')}
        className="group fixed bottom-[calc(72px+env(safe-area-inset-bottom))] start-3 z-30 inline-flex h-12 w-12 items-center justify-center rounded-full bg-white p-0.5 ring-1 ring-line-soft shadow-[0_10px_24px_-10px_rgba(4,16,40,0.45)] motion-safe:transition-transform motion-safe:duration-200 hover:scale-105 active:scale-95 sm:h-14 sm:w-14 md:bottom-5 md:start-5 lg:start-[calc(var(--sidebar-offset,0px)+1.25rem)]"
      >
        <Image
          src="/assistant/hawre-face.png"
          alt=""
          width={112}
          height={112}
          className="h-full w-full rounded-full object-cover"
          priority
        />
        <span className="pointer-events-none absolute -end-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-success" aria-hidden="true" />
      </button>

      <Dialog open={open} onClose={() => setOpen(false)} size="lg" compact title={t('asst.name')} description={t('asst.subtitle')}>
        <AssistantChat />
      </Dialog>
    </>
  );
}
