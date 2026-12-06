import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { DEMO_COOKIE_NAME } from '@/lib/types/domain';

export async function POST(request: Request) {
  const { origin } = new URL(request.url);
  const supabase = await createClient();
  await supabase.auth.signOut();

  const response = NextResponse.redirect(`${origin}/login`, { status: 303 });
  response.cookies.delete(DEMO_COOKIE_NAME);
  return response;
}
