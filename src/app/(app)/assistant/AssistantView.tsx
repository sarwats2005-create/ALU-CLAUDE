'use client';
import Image from 'next/image';
import { Sparkles } from 'lucide-react';
import { useApp } from '@/lib/client/app-context';
import { Card, PageHeader } from '@/components/ui';
import { AssistantChat } from '@/components/assistant/AssistantChat';

/** The assistant as a full page, for long talks and for the saved chats. The bubble uses the same chat. */
export function AssistantView() {
  const { t } = useApp();
  return (
    <div className="min-w-0">
      <PageHeader icon={<Sparkles aria-hidden="true" />} title={t('asst.name')} subtitle={t('asst.subtitle')} />
      <Card className="min-w-0 p-2 md:p-3">
        <div className="mb-2 flex items-center gap-2 rounded-[12px] bg-tint px-3 py-2">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white ring-1 ring-line-soft">
            <Image src="/assistant/hawre-face.png" alt="" width={72} height={72} className="h-full w-full object-cover" />
          </span>
          <p className="bidi line-clamp-2 min-w-0 text-caption text-ink sm:text-meta">{t('asst.heroText')}</p>
        </div>
        <AssistantChat tall />
      </Card>
    </div>
  );
}
