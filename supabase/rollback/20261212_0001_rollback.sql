-- Removes everything created by 20261212_0001_fandom_community.sql. Destroys all We Are Here data. Branch/test use only.
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'community\_%' loop
    execute 'drop function ' || f;
  end loop;
end $$;
drop schema if exists community cascade;
drop schema if exists fandom cascade;   -- only if no other app references fandom.artists yet
