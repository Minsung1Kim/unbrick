import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { DEMO_COOKIE_NAME } from '@/lib/types/domain';

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const next = searchParams.get('next') ?? '/deals';
  const safeNext = next.startsWith('/') ? next : '/deals';

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const response = NextResponse.redirect(`${origin}${safeNext}`);
      response.cookies.delete(DEMO_COOKIE_NAME);
      return response;
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
