grant usage on schema public to anon, authenticated;

-- Read-only access for anon & authenticated (filtered strictly by RLS policies)
grant select on
  public.comp_cache,
  public.ifixit_guide_cache,
  public.profiles,
  public.user_settings,
  public.watchlists,
  public.listings,
  public.diagnoses,
  public.valuations,
  public.repairs,
  public.model_predictions
to anon, authenticated;

-- Authenticated write privileges (gated by RLS owner & is_demo = false checks)
grant update on public.profiles to authenticated;

grant insert, update, delete on
  public.user_settings,
  public.watchlists,
  public.listings,
  public.diagnoses,
  public.valuations,
  public.repairs,
  public.model_predictions
to authenticated;
