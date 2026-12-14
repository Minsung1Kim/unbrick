import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { fetchRepairsForUser } from '@/lib/repairs/queries';
import { DEMO_COOKIE_NAME, DEMO_USER_ID } from '@/lib/types/domain';
import { BenchOverviewClient } from '@/components/bench/bench-overview-client';

export default async function BenchPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const isDemoMode = !user && cookieStore.get(DEMO_COOKIE_NAME)?.value === '1';
  const targetUserId = user?.id ?? DEMO_USER_ID;

  const repairs = await fetchRepairsForUser(supabase, targetUserId);

  return <BenchOverviewClient repairs={repairs} isDemoMode={isDemoMode} />;
}
