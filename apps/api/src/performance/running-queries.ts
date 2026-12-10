// What the database is busy with, for the lag log: asked only when something is already slow.
import type { Db } from '@rr/db';
import { sql } from 'drizzle-orm';

export type RunningQuery = {
  seconds: number;
  /** What it waits for (`Lock: transactionid`, `IO: DataFileRead`), or null when it is working. */
  waitingFor: string | null;
  /** The start of its SQL. The app sends values apart from the SQL, so they are not in it. */
  query: string;
};

/** Queries of this database running for a second or more, the longest first. */
export async function readRunningQueries(db: Db): Promise<RunningQuery[]> {
  const { rows } = await db.execute(
    sql`select round(extract(epoch from clock_timestamp() - query_start))::int as "seconds",
               wait_event_type || ': ' || wait_event as "waitingFor",
               left(regexp_replace(query, '\\s+', ' ', 'g'), 300) as "query"
          from pg_stat_activity
         where datname = current_database()
           and pid <> pg_backend_pid()
           and state <> 'idle'
           and query_start < clock_timestamp() - interval '1 second'
         order by query_start
         limit 5`,
  );
  return rows as RunningQuery[];
}
