import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEMO_COOKIE_NAME } from '@/lib/types/domain';

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const isDemoMode = cookieStore.get(DEMO_COOKIE_NAME)?.value === '1';

  if (user || isDemoMode) {
    redirect('/deals');
  }

  redirect('/login');
}
