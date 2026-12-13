-- 0003a: new platforms. Separate file on purpose: a new enum value cannot be used in the transaction that adds it.
-- (PostgreSQL cannot remove enum values; the rollback leaves them in place. They are harmless: no row uses them after a rollback.)
alter type community.platform add value if not exists 'reddit';
alter type community.platform add value if not exists 'tiktok';
alter type community.platform add value if not exists 'youtube';
