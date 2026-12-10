import type { Metadata } from 'next';
import { requireUser } from '@/lib/server/page';
import { AssistantView } from './AssistantView';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Assistant' };

/** Every signed-in user may ask the assistant. */
export default async function AssistantPage() {
  await requireUser();
  return <AssistantView />;
}
