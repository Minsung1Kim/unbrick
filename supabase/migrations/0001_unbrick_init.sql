create extension if not exists "pgcrypto";

create type device_category as enum (
  'pc_gpu', 'laptop', 'phone_tablet', 'console', 'camera', 'audio'
);

create type listing_source as enum (
  'ebay', 'shopgoodwill', 'govdeals', 'gsa_auctions', 'fb_marketplace', 'offerup', 'manual'
);

create type listing_status as enum (
  'ingested', 'stage1_rejected', 'stage2_rejected', 'needs_verify',
  'buy_candidate', 'watching', 'purchased', 'archived'
);

create type repair_tier as enum ('tier_1_modular', 'tier_2_board_level', 'unfixable');
create type exit_channel as enum ('ebay', 'ebay_store_pc', 'jawa', 'swappa', 'local_cash');

create type repair_status as enum (
  'awaiting_item', 'awaiting_parts', 'in_progress', 'testing',
  'fixed_listed', 'fixed_sold', 'failed_parted_out', 'abandoned'
);

-- 1. Invite Codes / Email Allowlist (Checked by Before-User-Created Auth Hook)
create table public.invite_allowlist (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  invite_code text unique,
  max_uses int not null default 1,
  uses_count int not null default 0,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint email_or_code_required check (email is not null or invite_code is not null)
);
alter table public.invite_allowlist enable row level security;

-- 2. Profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  role text not null default 'operator' check (role in ('operator', 'admin', 'demo')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

-- 3. User Settings (Customizable Unit-Economics & Guardrails)
create table public.user_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  max_buy_in_budget numeric(10,2) not null default 200.00,
  category_budget_overrides jsonb not null default '{}'::jsonb,
  max_total_cost_ratio numeric(5,4) not null default 0.4000,
  min_expected_profit_ev numeric(10,2) not null default 45.00,
  enforce_salvage_floor boolean not null default true,
  target_exit_channel exit_channel not null default 'ebay',
  ebay_fvf_rate numeric(5,4) not null default 0.1360,
  ebay_per_order_fee numeric(6,2) not null default 0.40,
  jawa_fee_rate numeric(5,4) not null default 0.1200,
  swappa_seller_fee_rate numeric(5,4) not null default 0.0300,
  swappa_pp_rate numeric(5,4) not null default 0.0349,
  swappa_pp_fixed numeric(6,2) not null default 0.49,
  est_buyer_sales_tax_rate numeric(5,4) not null default 0.0750,
  min_hourly_rate_target numeric(10,2) not null default 35.00,
  zip_code text not null default '90620',
  is_demo boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 4. Watchlists (Multi-Source Automated Polling Rules)
create table public.watchlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  source listing_source not null default 'ebay',
  category device_category not null,
  query_text text not null,
  external_category_id text,
  max_ask_price numeric(10,2) not null default 200.00,
  exclude_keywords text[] not null default '{}',
  is_active boolean not null default true,
  last_polled_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

-- 5. Shared Caches (7-Day SoldComps SKU Cache & 30-Day iFixit Guide Cache)
create table public.comp_cache (
  sku_key text primary key,
  category device_category not null,
  query_used text not null,
  sample_size int not null,
  non_boa_count int not null,
  working_median_price numeric(10,2) not null,
  working_p25_price numeric(10,2) not null,
  working_p75_price numeric(10,2) not null,
  part_out_floor_est numeric(10,2),
  raw_comp_stats jsonb not null default '{}'::jsonb,
  source_provider text not null default 'soldcomps' check (source_provider in ('soldcomps', 'manual_csv', 'shopgoodwill_closed')),
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days')
);

create table public.ifixit_guide_cache (
  guide_id int primary key,
  device_query text not null,
  title text not null,
  category_name text not null,
  difficulty text not null,
  time_required_sec int,
  guide_url text not null,
  tools jsonb not null default '[]'::jsonb,
  parts jsonb not null default '[]'::jsonb,
  steps jsonb not null default '[]'::jsonb,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);

-- 6. Listings (Normalized Multi-Source Feed)
create table public.listings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  watchlist_id uuid references public.watchlists(id) on delete set null,
  source listing_source not null,
  external_id text not null,
  source_url text not null,
  category device_category not null,
  title text not null,
  raw_description text,
  condition_label text,
  buying_format text not null default 'FIXED_PRICE',
  ask_price numeric(10,2) not null,
  inbound_shipping numeric(10,2) not null default 0.00,
  bid_count int not null default 0,
  ends_at timestamptz,
  seller_username text,
  seller_feedback_score int,
  seller_feedback_pct numeric(5,2),
  returns_accepted boolean default false,
  image_urls text[] not null default '{}',
  status listing_status not null default 'ingested',
  stage1_label text,
  stage1_pass_prob numeric(5,4),
  is_demo boolean not null default false,
  ingested_at timestamptz not null default now(),
  unique (user_id, source, external_id)
);

-- 7. Diagnoses (Stage 2 Gemini Multimodal Triage + iFixit Reference)
create table public.diagnoses (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null unique references public.listings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  schema_version text not null default 'v1.0',
  llm_model_id text not null,
  normalized_model text not null,
  normalized_sku_key text not null,
  predicted_fault_code text not null,
  fault_summary text not null,
  repair_tier repair_tier not null,
  hard_disqualifiers text[] not null default '{}',
  visual_red_flags jsonb not null default '{}'::jsonb,
  has_power_cord boolean,
  powers_on_evidence boolean,
  est_parts_needed jsonb not null default '[]'::jsonb,
  est_parts_cost_total numeric(10,2) not null default 0.00,
  est_repair_hours numeric(5,2) not null default 1.00,
  seller_questions text[] not null default '{}',
  ifixit_guide_id int references public.ifixit_guide_cache(guide_id),
  llm_confidence numeric(4,3) not null,
  raw_json jsonb not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

-- 8. Valuations (Stage 3 ML + Deterministic Unit-Economics Snapshot)
create table public.valuations (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null unique references public.listings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  comp_sku_key text references public.comp_cache(sku_key),
  working_median_price numeric(10,2) not null,
  predicted_exit_price numeric(10,2) not null,
  predicted_exit_p20 numeric(10,2),
  predicted_exit_p80 numeric(10,2),
  p_fix_calibrated numeric(5,4) not null,
  target_channel exit_channel not null,
  est_channel_fee numeric(10,2) not null,
  est_outbound_shipping numeric(10,2) not null,
  net_payout_working numeric(10,2) not null,
  salvage_gross_est numeric(10,2) not null,
  salvage_net_floor numeric(10,2) not null,
  total_acquisition_cost numeric(10,2) not null,
  total_fix_cost numeric(10,2) not null,
  cost_to_median_ratio numeric(5,4) not null,
  profit_if_fixed numeric(10,2) not null,
  profit_if_failed numeric(10,2) not null,
  expected_profit_ev numeric(10,2) not null,
  max_safe_bid numeric(10,2) not null,
  binding_constraint text not null,
  effective_hourly_ev numeric(10,2) not null,
  passes_all_guardrails boolean not null,
  failed_guardrails text[] not null default '{}',
  is_demo boolean not null default false,
  computed_at timestamptz not null default now()
);

-- 9. Repairs (Cross-Device Interactive Workbench & Realized P&L Ledger)
create table public.repairs (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null unique references public.listings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  ifixit_guide_id int references public.ifixit_guide_cache(guide_id),
  status repair_status not null default 'awaiting_item',
  completed_step_ids int[] not null default '{}',
  bench_photos jsonb not null default '[]'::jsonb,
  copilot_chat_history jsonb not null default '[]'::jsonb,
  actual_buy_cost numeric(10,2),
  actual_inbound_shipping numeric(10,2),
  actual_parts_cost numeric(10,2),
  actual_repair_hours numeric(5,2),
  repair_succeeded boolean,
  actual_exit_channel exit_channel,
  actual_gross_sale numeric(10,2),
  actual_platform_fees numeric(10,2),
  actual_outbound_shipping numeric(10,2),
  realized_net_profit numeric(10,2) generated always as (
    coalesce(actual_gross_sale, 0) - coalesce(actual_platform_fees, 0) - coalesce(actual_outbound_shipping, 0)
    - coalesce(actual_buy_cost, 0) - coalesce(actual_inbound_shipping, 0) - coalesce(actual_parts_cost, 0)
  ) stored,
  generated_resale_copy jsonb,
  notes text,
  is_demo boolean not null default false,
  purchased_at timestamptz not null default now(),
  closed_at timestamptz
);

-- 10. Model Predictions & Closed-Loop Calibration Audit Log
create table public.model_predictions (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  repair_id uuid references public.repairs(id) on delete set null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  model_name text not null,
  model_version text not null,
  feature_snapshot jsonb not null,
  predicted_value numeric(10,4) not null,
  actual_value numeric(10,4),
  squared_error numeric(12,6) generated always as (
    case when actual_value is not null then power(predicted_value - actual_value, 2) else null end
  ) stored,
  is_bootstrap_prior boolean not null default false,
  is_demo boolean not null default false,
  predicted_at timestamptz not null default now(),
  resolved_at timestamptz
);

-- Performance Indexes
create index idx_listings_user_status_ingested on public.listings (user_id, status, ingested_at desc);
create index idx_listings_demo_status on public.listings (is_demo, status) where is_demo = true;
create index idx_valuations_user_ev on public.valuations (user_id, passes_all_guardrails, expected_profit_ev desc);
create index idx_repairs_user_status on public.repairs (user_id, status);
create index idx_model_preds_calibration on public.model_predictions (model_name, model_version) where actual_value is not null;
create index idx_comp_cache_expires on public.comp_cache (expires_at);

-- Invite-Only Before-User-Created Auth Hook
create or replace function public.hook_enforce_invite_only(event jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(coalesce(event->'user'->>'email', ''));
  v_code text := trim(coalesce(event->'user'->'user_metadata'->>'invite_code', ''));
  v_row public.invite_allowlist%rowtype;
begin
  select * into v_row from public.invite_allowlist
  where (lower(email) = v_email or (v_code <> '' and invite_code = v_code))
    and uses_count < max_uses
    and (expires_at is null or expires_at > now())
  limit 1 for update;

  if not found then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'Unbrick is invite-only. Explore Recruiter Demo Mode or provide a valid invite code.'
      )
    );
  end if;

  update public.invite_allowlist set uses_count = uses_count + 1 where id = v_row.id;
  return '{}'::jsonb;
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_enforce_invite_only to supabase_auth_admin;
revoke execute on function public.hook_enforce_invite_only from authenticated, anon, public;

-- Auto-create Profile and Default User Settings on Auth User Creation
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_is_demo boolean := coalesce((new.raw_user_meta_data->>'is_demo')::boolean, false)
    or new.id = '00000000-0000-0000-0000-000000000001'::uuid;
begin
  insert into public.profiles (id, email, display_name, role, is_demo)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'display_name', split_part(coalesce(new.email, 'operator'), '@', 1)),
    case when v_is_demo then 'demo' else 'operator' end,
    v_is_demo
  )
  on conflict (id) do nothing;

  insert into public.user_settings (user_id, is_demo)
  values (new.id, v_is_demo)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Enable RLS on all tables
alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.watchlists enable row level security;
alter table public.listings enable row level security;
alter table public.diagnoses enable row level security;
alter table public.valuations enable row level security;
alter table public.repairs enable row level security;
alter table public.model_predictions enable row level security;
alter table public.comp_cache enable row level security;
alter table public.ifixit_guide_cache enable row level security;

-- Shared read-only caches (readable by anon & authenticated; writable only via service_role)
create policy "comp_cache_read" on public.comp_cache
  for select to anon, authenticated using (true);
create policy "ifixit_cache_read" on public.ifixit_guide_cache
  for select to anon, authenticated using (true);

-- Profiles policy (owner or demo profile read-only; owner update only on non-demo)
create policy "profiles_select_owner_or_demo" on public.profiles
  for select to anon, authenticated using (is_demo = true or auth.uid() = id);
create policy "profiles_update_owner_only" on public.profiles
  for update to authenticated using (auth.uid() = id and is_demo = false)
  with check (auth.uid() = id and is_demo = false);

-- User Settings (Owner + Read-Only Demo)
create policy "user_settings_select_owner_or_demo" on public.user_settings
  for select to anon, authenticated using (is_demo = true or auth.uid() = user_id);
create policy "user_settings_insert_owner_only" on public.user_settings
  for insert to authenticated with check (auth.uid() = user_id and is_demo = false);
create policy "user_settings_update_owner_only" on public.user_settings
  for update to authenticated using (auth.uid() = user_id and is_demo = false)
  with check (auth.uid() = user_id and is_demo = false);
create policy "user_settings_delete_owner_only" on public.user_settings
  for delete to authenticated using (auth.uid() = user_id and is_demo = false);

-- Watchlists (Owner + Read-Only Demo)
create policy "watchlists_select_owner_or_demo" on public.watchlists
  for select to anon, authenticated using (is_demo = true or auth.uid() = user_id);
create policy "watchlists_insert_owner_only" on public.watchlists
  for insert to authenticated with check (auth.uid() = user_id and is_demo = false);
create policy "watchlists_update_owner_only" on public.watchlists
  for update to authenticated using (auth.uid() = user_id and is_demo = false)
  with check (auth.uid() = user_id and is_demo = false);
create policy "watchlists_delete_owner_only" on public.watchlists
  for delete to authenticated using (auth.uid() = user_id and is_demo = false);

-- Listings (Owner + Read-Only Demo)
create policy "listings_select_owner_or_demo" on public.listings
  for select to anon, authenticated using (is_demo = true or auth.uid() = user_id);
create policy "listings_insert_owner_only" on public.listings
  for insert to authenticated with check (auth.uid() = user_id and is_demo = false);
create policy "listings_update_owner_only" on public.listings
  for update to authenticated using (auth.uid() = user_id and is_demo = false)
  with check (auth.uid() = user_id and is_demo = false);
create policy "listings_delete_owner_only" on public.listings
  for delete to authenticated using (auth.uid() = user_id and is_demo = false);

-- Diagnoses (Owner + Read-Only Demo)
create policy "diagnoses_select_owner_or_demo" on public.diagnoses
  for select to anon, authenticated using (is_demo = true or auth.uid() = user_id);
create policy "diagnoses_insert_owner_only" on public.diagnoses
  for insert to authenticated with check (auth.uid() = user_id and is_demo = false);
create policy "diagnoses_update_owner_only" on public.diagnoses
  for update to authenticated using (auth.uid() = user_id and is_demo = false)
  with check (auth.uid() = user_id and is_demo = false);
create policy "diagnoses_delete_owner_only" on public.diagnoses
  for delete to authenticated using (auth.uid() = user_id and is_demo = false);

-- Valuations (Owner + Read-Only Demo)
create policy "valuations_select_owner_or_demo" on public.valuations
  for select to anon, authenticated using (is_demo = true or auth.uid() = user_id);
create policy "valuations_insert_owner_only" on public.valuations
  for insert to authenticated with check (auth.uid() = user_id and is_demo = false);
create policy "valuations_update_owner_only" on public.valuations
  for update to authenticated using (auth.uid() = user_id and is_demo = false)
  with check (auth.uid() = user_id and is_demo = false);
create policy "valuations_delete_owner_only" on public.valuations
  for delete to authenticated using (auth.uid() = user_id and is_demo = false);

-- Repairs (Owner + Read-Only Demo)
create policy "repairs_select_owner_or_demo" on public.repairs
  for select to anon, authenticated using (is_demo = true or auth.uid() = user_id);
create policy "repairs_insert_owner_only" on public.repairs
  for insert to authenticated with check (auth.uid() = user_id and is_demo = false);
create policy "repairs_update_owner_only" on public.repairs
  for update to authenticated using (auth.uid() = user_id and is_demo = false)
  with check (auth.uid() = user_id and is_demo = false);
create policy "repairs_delete_owner_only" on public.repairs
  for delete to authenticated using (auth.uid() = user_id and is_demo = false);

-- Model Predictions (Owner + Read-Only Demo)
create policy "model_predictions_select_owner_or_demo" on public.model_predictions
  for select to anon, authenticated using (is_demo = true or auth.uid() = user_id);
create policy "model_predictions_insert_owner_only" on public.model_predictions
  for insert to authenticated with check (auth.uid() = user_id and is_demo = false);
create policy "model_predictions_update_owner_only" on public.model_predictions
  for update to authenticated using (auth.uid() = user_id and is_demo = false)
  with check (auth.uid() = user_id and is_demo = false);
create policy "model_predictions_delete_owner_only" on public.model_predictions
  for delete to authenticated using (auth.uid() = user_id and is_demo = false);

-- Dedicated Locked Demo User + Operator Allowlist Seed (Idempotent)
insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  is_sso_user,
  is_anonymous,
  banned_until,
  created_at,
  updated_at
)
values (
  '00000000-0000-0000-0000-000000000000',
  '00000000-0000-0000-0000-000000000001',
  'authenticated',
  'authenticated',
  'demo@unbrick.local',
  '',
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"is_demo":true,"display_name":"Recruiter Demo"}'::jsonb,
  false,
  false,
  '2099-12-31 23:59:59+00'::timestamptz,
  now(),
  now()
)
on conflict (id) do nothing;

insert into public.profiles (id, email, display_name, role, is_demo)
values (
  '00000000-0000-0000-0000-000000000001',
  'demo@unbrick.local',
  'Recruiter Demo',
  'demo',
  true
)
on conflict (id) do nothing;

insert into public.user_settings (user_id, is_demo)
values (
  '00000000-0000-0000-0000-000000000001',
  true
)
on conflict (user_id) do nothing;

-- To grant operator access when self-hosting, insert your email or an invite code:
-- insert into public.invite_allowlist (email, invite_code, max_uses)
-- values ('you@example.com', null, 1)
-- on conflict (email) do nothing;
