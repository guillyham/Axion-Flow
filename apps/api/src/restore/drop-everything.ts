// Emptying the `public` schema before a backup takes its place, in the same transaction. Dropping
// the schema itself would take the extensions with it, which only the database's administrator can
// make again, so everything of ours is dropped by name instead, whatever version made it: a table a
// newer version added and the backup does not have must go too.

/** Whether an object is an extension's own (deptype `e`), never ours to drop. */
const notAnExtensions = (catalog: string, oid: string) =>
  `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${catalog}'::regclass AND d.objid = ${oid} AND d.deptype = 'e')`;

const IN_PUBLIC = "n.nspname = 'public'";

/** Each query gives the statements for one kind of object; CASCADE takes what hangs on it. */
const DROPS = [
  `SELECT format('DROP %s IF EXISTS public.%I CASCADE',
      CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END, c.relname)
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE ${IN_PUBLIC} AND c.relkind IN ('v', 'm', 'r', 'p') AND ${notAnExtensions('pg_class', 'c.oid')}`,
  `SELECT format('DROP SEQUENCE IF EXISTS public.%I CASCADE', c.relname)
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE ${IN_PUBLIC} AND c.relkind = 'S' AND ${notAnExtensions('pg_class', 'c.oid')}`,
  `SELECT format('DROP ROUTINE IF EXISTS %s CASCADE', p.oid::regprocedure)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE ${IN_PUBLIC} AND ${notAnExtensions('pg_proc', 'p.oid')}`,
  `SELECT format('DROP TEXT SEARCH CONFIGURATION IF EXISTS public.%I CASCADE', c.cfgname)
     FROM pg_ts_config c JOIN pg_namespace n ON n.oid = c.cfgnamespace
    WHERE ${IN_PUBLIC} AND ${notAnExtensions('pg_ts_config', 'c.oid')}`,
  `SELECT format('DROP TEXT SEARCH DICTIONARY IF EXISTS public.%I CASCADE', t.dictname)
     FROM pg_ts_dict t JOIN pg_namespace n ON n.oid = t.dictnamespace
    WHERE ${IN_PUBLIC} AND ${notAnExtensions('pg_ts_dict', 't.oid')}`,
  `SELECT format('DROP TYPE IF EXISTS public.%I CASCADE', t.typname)
     FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE ${IN_PUBLIC} AND t.typtype IN ('e', 'd', 'r') AND ${notAnExtensions('pg_type', 't.oid')}`,
  `SELECT format('DROP COLLATION IF EXISTS public.%I CASCADE', c.collname)
     FROM pg_collation c JOIN pg_namespace n ON n.oid = c.collnamespace
    WHERE ${IN_PUBLIC} AND ${notAnExtensions('pg_collation', 'c.oid')}`,
];

/** SQL that drops everything of ours in `public`. Its text has no psql variable in it. */
export function dropEverythingSql(): string {
  const loops = DROPS.map(
    (query) => `FOR statement IN ${query} LOOP EXECUTE statement; END LOOP;`,
  ).join('\n  ');
  return `DO $drop$\nDECLARE statement text;\nBEGIN\n  ${loops}\nEND\n$drop$;\n`;
}
