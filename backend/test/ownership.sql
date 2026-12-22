-- Run in a fresh PostgreSQL database. Supply only the Supabase objects used by schema.sql.
begin;
create role authenticated;
create schema auth;
create schema storage;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select current_setting('request.jwt.claim.sub')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(text) returns text[] language sql as
  $$ select (string_to_array($1, '/'))[1:array_length(string_to_array($1, '/'), 1) - 1] $$;

\ir ../supabase/schema.sql

grant usage on schema auth, storage to authenticated;
grant select, insert, update, delete on public.parts, storage.objects to authenticated;
insert into auth.users values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.parts (name, file_path, size_bytes) values ('sample', auth.uid() || '/sample.stl', 12);
insert into storage.objects values ('stl-files', auth.uid() || '/sample.stl');
do $$
begin
  assert (select count(*) from public.parts) = 1, 'Owner cannot read the part';
  assert (select count(*) from storage.objects) = 1, 'Owner cannot read the file';
  update public.parts set plan = '{"seams": []}';
  assert found, 'Owner cannot save the plan';
end $$;

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
begin
  assert not exists (select from public.parts), 'Another user can read the part';
  assert not exists (select from storage.objects), 'Another user can read the file';
  update public.parts set name = 'changed';
  assert not found, 'Another user can update the part';
  delete from public.parts;
  assert not found, 'Another user can delete the part';
  delete from storage.objects;
  assert not found, 'Another user can delete the file';
  begin
    insert into storage.objects values ('stl-files', '00000000-0000-0000-0000-000000000001/private.stl');
    raise exception 'Another user can write into the owner folder';
  exception when insufficient_privilege then
    null;
  end;
end $$;
rollback;
