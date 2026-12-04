// A database's schema as sorted lines of text, like a schema-only dump, so two databases can be
// compared line by line in a test (the fresh baseline against the retired migration chain).
// pg_dump is not among the bundled test binaries, so this reads PostgreSQL's catalogue directly.
// Data is never read. Objects that belong to an extension (unaccent, pg_trgm, vector) are left
// out: the extension itself is listed, and its own objects are the same wherever it is installed.
import type { Client } from 'pg';

/** Each query returns one `line` per object; together they cover everything a migration makes. */
const DESCRIBE_QUERIES: Record<string, string> = {
  extensions: `
    SELECT format('extension %s', extname) AS line FROM pg_extension WHERE extname <> 'plpgsql'`,

  collations: `
    SELECT format('collation %s provider=%s locale=%s deterministic=%s',
                  collname, collprovider, colllocale, collisdeterministic) AS line
    FROM pg_collation WHERE collnamespace = 'public'::regnamespace`,

  enums: `
    SELECT format('enum %s: %s', type.typname,
                  string_agg(label.enumlabel, ', ' ORDER BY label.enumsortorder)) AS line
    FROM pg_type AS type
    JOIN pg_enum AS label ON label.enumtypid = type.oid
    WHERE type.typnamespace = 'public'::regnamespace
    GROUP BY type.typname`,

  relations: `
    SELECT format('relation %s kind=%s persistence=%s row_security=%s options=%s owner=%s',
                  relname, relkind, relpersistence, relrowsecurity, reloptions,
                  pg_get_userbyid(relowner)) AS line
    FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'S', 'c')
      AND NOT EXISTS (SELECT FROM pg_depend WHERE objid = pg_class.oid AND deptype = 'e')`,

  // Columns in their order, without the gaps dropped columns leave in attnum.
  columns: `
    SELECT format('column %s.%s position=%s type=%s collation=%s not_null=%s default=%s identity=%s generated=%s',
                  owner.relname, attribute.attname,
                  row_number() OVER (PARTITION BY owner.oid ORDER BY attribute.attnum),
                  format_type(attribute.atttypid, attribute.atttypmod),
                  column_collation.collname, attribute.attnotnull,
                  pg_get_expr(column_default.adbin, column_default.adrelid),
                  attribute.attidentity, attribute.attgenerated) AS line
    FROM pg_attribute AS attribute
    JOIN pg_class AS owner ON owner.oid = attribute.attrelid
    LEFT JOIN pg_collation AS column_collation
      ON column_collation.oid = attribute.attcollation AND attribute.attcollation <> 0
    LEFT JOIN pg_attrdef AS column_default
      ON column_default.adrelid = attribute.attrelid AND column_default.adnum = attribute.attnum
    WHERE owner.relnamespace = 'public'::regnamespace AND owner.relkind IN ('r', 'p', 'v', 'm', 'c')
      AND attribute.attnum > 0 AND NOT attribute.attisdropped`,

  constraints: `
    SELECT format('constraint %s on %s: %s', conname,
                  coalesce(nullif(conrelid, 0)::regclass::text, contypid::regtype::text),
                  pg_get_constraintdef(oid)) AS line
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace`,

  indexes: `
    SELECT pg_get_indexdef(index.indexrelid) AS line
    FROM pg_index AS index
    JOIN pg_class AS indexed ON indexed.oid = index.indrelid
    WHERE indexed.relnamespace = 'public'::regnamespace`,

  functions: `
    SELECT format('function %s owner=%s: %s', function.oid::regprocedure,
                  pg_get_userbyid(function.proowner),
                  CASE WHEN function.prokind IN ('f', 'p') THEN pg_get_functiondef(function.oid)
                       ELSE function.prokind::text END) AS line
    FROM pg_proc AS function
    WHERE function.pronamespace = 'public'::regnamespace
      AND NOT EXISTS (SELECT FROM pg_depend WHERE objid = function.oid AND deptype = 'e')`,

  triggers: `
    SELECT pg_get_triggerdef(oid) AS line FROM pg_trigger
    WHERE NOT tgisinternal
      AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)`,

  policies: `
    SELECT format('policy %s on %s: %s %s to %s using %s check %s', policyname, tablename,
                  permissive, cmd, roles, qual, with_check) AS line
    FROM pg_policies WHERE schemaname = 'public'`,

  textSearch: `
    SELECT format('text search %s token=%s: %s', config.cfgname, map.maptokentype,
                  string_agg(dictionary.dictname, ', ' ORDER BY map.mapseqno)) AS line
    FROM pg_ts_config AS config
    JOIN pg_ts_config_map AS map ON map.mapcfg = config.oid
    JOIN pg_ts_dict AS dictionary ON dictionary.oid = map.mapdict
    WHERE config.cfgnamespace = 'public'::regnamespace
    GROUP BY config.cfgname, map.maptokentype`,

  comments: `
    SELECT format('comment on %s: %s', pg_describe_object(classoid, objoid, objsubid), description) AS line
    FROM pg_description
    WHERE NOT EXISTS (SELECT FROM pg_depend WHERE objid = pg_description.objoid AND deptype = 'e')
      AND (objoid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)
           OR objoid IN (SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
           OR objoid IN (SELECT oid FROM pg_type WHERE typnamespace = 'public'::regnamespace))`,

  // Grants by name. A grant to PUBLIC is grantee 0 in the catalogue.
  tableGrants: `
    SELECT format('grant %s on %s to %s grantable=%s', grant_item.privilege_type, owner.relname,
                  CASE WHEN grant_item.grantee = 0 THEN 'PUBLIC'
                       ELSE pg_get_userbyid(grant_item.grantee) END,
                  grant_item.is_grantable) AS line
    FROM pg_class AS owner
    CROSS JOIN LATERAL aclexplode(owner.relacl) AS grant_item
    WHERE owner.relnamespace = 'public'::regnamespace`,

  columnGrants: `
    SELECT format('grant %s on %s.%s to %s', grant_item.privilege_type, owner.relname,
                  attribute.attname,
                  CASE WHEN grant_item.grantee = 0 THEN 'PUBLIC'
                       ELSE pg_get_userbyid(grant_item.grantee) END) AS line
    FROM pg_attribute AS attribute
    JOIN pg_class AS owner ON owner.oid = attribute.attrelid
    CROSS JOIN LATERAL aclexplode(attribute.attacl) AS grant_item
    WHERE owner.relnamespace = 'public'::regnamespace`,

  functionGrants: `
    SELECT format('grant %s on function %s to %s', grant_item.privilege_type,
                  function.oid::regprocedure,
                  CASE WHEN grant_item.grantee = 0 THEN 'PUBLIC'
                       ELSE pg_get_userbyid(grant_item.grantee) END) AS line
    FROM pg_proc AS function
    CROSS JOIN LATERAL aclexplode(function.proacl) AS grant_item
    WHERE function.pronamespace = 'public'::regnamespace`,

  schemaAndDatabaseGrants: `
    SELECT format('grant %s on schema public to %s', grant_item.privilege_type,
                  CASE WHEN grant_item.grantee = 0 THEN 'PUBLIC'
                       ELSE pg_get_userbyid(grant_item.grantee) END) AS line
    FROM pg_namespace CROSS JOIN LATERAL aclexplode(nspacl) AS grant_item
    WHERE nspname = 'public'
    UNION ALL
    SELECT format('grant %s on this database to %s', grant_item.privilege_type,
                  CASE WHEN grant_item.grantee = 0 THEN 'PUBLIC'
                       ELSE pg_get_userbyid(grant_item.grantee) END)
    FROM pg_database CROSS JOIN LATERAL aclexplode(datacl) AS grant_item
    WHERE datname = current_database()`,

  defaultPrivileges: `
    SELECT format('default privileges of %s for %s: %s', pg_get_userbyid(defaclrole),
                  defaclobjtype, defaclacl) AS line
    FROM pg_default_acl`,
};

/**
 * How PostgreSQL prints a view after reading its own printed definition once more. Printing is
 * not exactly stable (an array of casts prints differently the second time), and the retired
 * chain recreated every view from its printed form (0012_ids_collate_c), so both sides are read
 * through one extra round before they are compared.
 */
async function viewLines(client: Client): Promise<string[]> {
  const views = await client.query<{ name: string; definition: string }>(
    `SELECT relname AS name, pg_get_viewdef(oid) AS definition
     FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'v'`,
  );
  const lines: string[] = [];
  for (const view of views.rows) {
    await client.query('BEGIN');
    try {
      await client.query(`CREATE TEMPORARY VIEW reprinted_view AS ${view.definition}`);
      const reprinted = await client.query<{ definition: string }>(
        `SELECT pg_get_viewdef('reprinted_view'::regclass) AS definition`,
      );
      lines.push(`view ${view.name}: ${reprinted.rows[0]!.definition}`);
    } finally {
      await client.query('ROLLBACK');
    }
  }
  return lines;
}

/** Every schema object of the connected database, one sorted line each. */
export async function describeSchema(client: Client): Promise<string[]> {
  const lines = await viewLines(client);
  for (const [kind, query] of Object.entries(DESCRIBE_QUERIES)) {
    const result = await client.query<{ line: string }>(query).catch((error: unknown) => {
      throw new Error(`Describing ${kind} failed`, { cause: error });
    });
    for (const row of result.rows) lines.push(row.line);
  }
  // A function body keeps the line endings of the file that created it, which depend on how git
  // checked the migrations out (CRLF on Windows). They are not part of the schema.
  return lines.map((line) => line.replaceAll('\r\n', '\n')).sort();
}
