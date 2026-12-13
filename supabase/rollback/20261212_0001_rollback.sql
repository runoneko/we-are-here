-- SUPERSEDED. The original script of this name ran "drop schema fandom cascade", which destroys the shared artist catalogue
-- (fandom.artists) and anything of other apps that references it. It has been replaced on purpose.
--   Remove the whole app safely:  supabase/rollback/we-are-here-uninstall.sql
--   Undo only pass 02:            supabase/rollback/20261213_0002_rollback.sql
do $$ begin
  raise exception 'This rollback was retired because it dropped the shared fandom schema. Use supabase/rollback/we-are-here-uninstall.sql (it keeps fandom.artists) or 20261213_0002_rollback.sql.';
end $$;
