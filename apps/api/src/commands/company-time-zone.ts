// Shared company-day clock for timer commands and timer read models.
import { companies, type Db, type Tx } from '@rr/db';
import { eq } from 'drizzle-orm';

export async function companyTimeZone(db: Db | Tx, companyId: string): Promise<string> {
  const [company] = await db
    .select({ timezone: companies.timezone })
    .from(companies)
    .where(eq(companies.id, companyId));
  return company?.timezone || 'America/Sao_Paulo';
}
