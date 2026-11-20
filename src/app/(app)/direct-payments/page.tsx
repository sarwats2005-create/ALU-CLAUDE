import type { Metadata } from 'next';
import { guardPage } from '@/lib/server/page';
import { DirectPaymentsView } from './DirectPaymentsView';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Direct payments' };

/** Owner only: customer → supplier and supplier → customer payments that never touch a factory vault. */
export default async function DirectPaymentsPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  await guardPage('vault', { owner: true });
  const sp = await searchParams;
  return <DirectPaymentsView editId={sp.edit ?? null} />;
}
