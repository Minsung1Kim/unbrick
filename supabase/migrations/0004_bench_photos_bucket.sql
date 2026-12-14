-- Phase 5: Private Supabase Storage bucket for Repair Bench photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bench-photos',
  'bench-photos',
  false,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do nothing;

-- Owner-only access to bench photos (path format: <user_id>/<repair_id>/<filename>)
drop policy if exists "bench_photos_select_owner" on storage.objects;
create policy "bench_photos_select_owner"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'bench-photos'
    and auth.uid() <> '00000000-0000-0000-0000-000000000001'::uuid
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "bench_photos_insert_owner" on storage.objects;
create policy "bench_photos_insert_owner"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'bench-photos'
    and auth.uid() <> '00000000-0000-0000-0000-000000000001'::uuid
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "bench_photos_update_owner" on storage.objects;
create policy "bench_photos_update_owner"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'bench-photos'
    and auth.uid() <> '00000000-0000-0000-0000-000000000001'::uuid
    and auth.uid()::text = (storage.foldername(name))[1]
  )
  with check (
    bucket_id = 'bench-photos'
    and auth.uid() <> '00000000-0000-0000-0000-000000000001'::uuid
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "bench_photos_delete_owner" on storage.objects;
create policy "bench_photos_delete_owner"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'bench-photos'
    and auth.uid() <> '00000000-0000-0000-0000-000000000001'::uuid
    and auth.uid()::text = (storage.foldername(name))[1]
  );
