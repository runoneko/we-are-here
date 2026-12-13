// Creates a fresh scratch database and applies bootstrap + every migration in order. TEST ONLY.
//   WAH_PG=postgres://postgres@localhost:5499/postgres?host=/tmp  npx tsx tests/db/setup.ts [dbname] [--upto 0001]
import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ADMIN_URL = process.env.WAH_PG || 'postgres://postgres@localhost:5499/postgres?host=/tmp';
export const dbUrl = (name: string) => ADMIN_URL.replace('/postgres?', '/' + name + '?');
export function migrations(upto?: string) {
  return readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()
    .filter((f) => !upto || f.slice(9, 13) <= upto).map((f) => join(root, 'supabase/migrations', f));
}
export async function setup(name = 'wah_test', upto?: string) {
  const admin = new pg.Client({ connectionString: ADMIN_URL }); await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`); await admin.query(`create database ${name}`); await admin.end();
  const db = new pg.Client({ connectionString: dbUrl(name) }); await db.connect();
  await db.query(readFileSync(join(root, 'tests/db/bootstrap.sql'), 'utf8'));
  for (const f of migrations(upto)) await db.query(readFileSync(f, 'utf8'));
  await db.end();
  return dbUrl(name);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const name = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'wah_test';
  const upto = process.argv.includes('--upto') ? process.argv[process.argv.indexOf('--upto') + 1] : undefined;
  console.log('ready:', await setup(name, upto));
}
