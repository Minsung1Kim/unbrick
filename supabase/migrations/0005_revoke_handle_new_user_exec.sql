-- Hardening: trigger-only SECURITY DEFINER function should not be RPC-executable
revoke execute on function public.handle_new_user() from public, anon, authenticated;
