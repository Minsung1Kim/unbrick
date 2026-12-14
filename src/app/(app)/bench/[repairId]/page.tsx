import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { fetchRepairById } from '@/lib/repairs/queries';
import { DEMO_COOKIE_NAME, DEMO_USER_ID } from '@/lib/types/domain';
import { RepairWorkbenchClient } from '@/components/bench/repair-workbench-client';

export default async function RepairWorkbenchDetailPage({
  params,
}: {
  params: Promise<{ repairId: string }>;
}) {
  const { repairId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const isDemoMode = !user && cookieStore.get(DEMO_COOKIE_NAME)?.value === '1';
  const targetUserId = user?.id ?? DEMO_USER_ID;

  const repair = await fetchRepairById(
    supabase,
    repairId,
    targetUserId,
    isDemoMode,
  );

  if (!repair) {
    notFound();
  }

  return <RepairWorkbenchClient repair={repair} isDemoMode={isDemoMode} />;
}
