import { NextResponse } from 'next/server';
import { DEMO_COOKIE_NAME } from '@/lib/types/domain';

export async function POST(request: Request) {
  const { origin } = new URL(request.url);
  const response = NextResponse.redirect(`${origin}/deals`, { status: 303 });
  response.cookies.set(DEMO_COOKIE_NAME, '1', {
    path: '/',
    httpOnly: false,
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 7,
  });
  return response;
}
