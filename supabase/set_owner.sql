-- Who may use the workspace. Put your sign-in email below, the same one as
-- ALLOWED_USER_EMAIL on the website, and run this in the Supabase SQL Editor.
-- Run it again to change the owner.
--
-- Leave email confirmation on in Supabase (Authentication, Sign In / Providers,
-- Email). Without it, anyone could sign up with this address.

do $$
declare
  owner_email text := 'CHANGE_ME';
begin
  if owner_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Put your email in owner_email first';
  end if;
  insert into public.workspace_owner (id, email) values (1, lower(owner_email))
  on conflict (id) do update set email = excluded.email;
end $$;
