// Which company an import goes into: the one asked for with `--company`, or the only one there is.
import { companies, type Db } from '@rr/db';

export async function chooseCompany(db: Db, requested: string | undefined): Promise<string> {
  const rows = await db.select({ id: companies.id, name: companies.name }).from(companies);
  if (requested) {
    if (!rows.some((row) => row.id === requested)) throw new Error(`No company ${requested}`);
    return requested;
  }
  if (rows.length === 1) return rows[0]!.id;
  if (rows.length === 0) throw new Error('No company yet: create one first (pnpm dev:seed-admin)');
  const list = rows.map((row) => `${row.id} (${row.name})`).join(', ');
  throw new Error(`There are ${rows.length} companies; choose one with --company: ${list}`);
}
