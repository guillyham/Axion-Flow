// Who may do what in the database, remembered before its tables are dropped and given back to the
// restored ones. A backup carries no grants: they belong to each server, where the app's role, the
// custom reports' reader and anyone's read-only spreadsheet login (docs/database.md) may have
// other names. Remembering what is granted now keeps them all, whoever set them.
import type { Db } from '@rr/db';
import { sql } from 'drizzle-orm';

const OURS = (catalog: string, oid: string) =>
  `n.nspname = 'public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${catalog}'::regclass AND d.objid = ${oid} AND d.deptype = 'e')`;

/** The grantee as SQL writes it; 0 is everyone. */
const GRANTEE = `CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END`;
const PRIVILEGES = `string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type)`;

const GRANTS = `
  SELECT format('GRANT %s ON %s public.%I TO %s', ${PRIVILEGES},
                CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.relname, ${GRANTEE}) AS statement,
         ${GRANTEE} AS grantee, 1 AS step
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a
   WHERE ${OURS('pg_class', 'c.oid')} AND a.grantee <> c.relowner
   GROUP BY c.relkind, c.relname, a.grantee
  UNION ALL
  SELECT format('GRANT %s (%I) ON public.%I TO %s', a.privilege_type, t.attname, c.relname, ${GRANTEE}),
         ${GRANTEE}, 2
    FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(t.attacl) a
   WHERE ${OURS('pg_class', 'c.oid')} AND NOT t.attisdropped AND a.grantee <> c.relowner
  UNION ALL
  SELECT format('REVOKE ALL ON ROUTINE %s FROM PUBLIC', p.oid::regprocedure), NULL, 3
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE ${OURS('pg_proc', 'p.oid')} AND p.proacl IS NOT NULL
  UNION ALL
  SELECT format('GRANT EXECUTE ON ROUTINE %s TO %s', p.oid::regprocedure, ${GRANTEE}), NULL, 4
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, aclexplode(p.proacl) a
   WHERE ${OURS('pg_proc', 'p.oid')} AND a.grantee <> p.proowner
   ORDER BY 3, 1`;

/**
 * SQL that gives the grants of now to whatever of the same names is there when it runs. What is
 * not there is passed over: an older backup lacks newer tables until the migrations make them, so
 * it runs once with the restored tables and again after the migrations.
 */
export async function readGrants(db: Db): Promise<string> {
  const { statements, grantees } = await db.transaction(async (tx) => {
    // So routines are named with their schema, which the restoring session does not look in.
    await tx.execute(sql.raw(`SET LOCAL search_path = ''`));
    const { rows } = await tx.execute<{ statement: string; grantee: string | null }>(
      sql.raw(GRANTS),
    );
    return {
      statements: rows.map((row) => row.statement),
      grantees: [...new Set(rows.flatMap((row) => row.grantee ?? []))],
    };
  });
  // Default privileges may have given the new tables more than these roles had.
  const revokes = grantees.flatMap((grantee) => [
    `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${grantee}`,
    `REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${grantee}`,
  ]);
  return [...revokes, ...statements].map(passedOverWhenMissing).join('\n');
}

function passedOverWhenMissing(statement: string): string {
  return `DO $grant$ BEGIN ${statement}; EXCEPTION WHEN undefined_table OR undefined_column OR undefined_function OR undefined_object THEN NULL; END $grant$;`;
}
