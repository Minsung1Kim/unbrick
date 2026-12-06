import { InviteAuthForm } from '@/components/auth/invite-auth-form';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const nextPath = params.next?.startsWith('/') ? params.next : '/deals';
  const initialError =
    params.error === 'auth_callback_failed'
      ? 'Sign-in link expired or invalid. Request a new link.'
      : undefined;

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <InviteAuthForm nextPath={nextPath} initialError={initialError} />
    </main>
  );
}
