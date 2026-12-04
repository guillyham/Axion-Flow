import { defineConfig } from 'drizzle-kit';

// Only used to generate SQL migrations from the schema (no database connection needed):
//   pnpm --filter @rr/db drizzle-kit generate
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/*.ts',
  out: './migrations',
});
