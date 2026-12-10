import { ciVarchar as varchar } from './columns.js';
// Motivos de justificativa: the company's list of reasons a day can be justified with (Eu ›
// Ajustar › Justificar o dia), kept in Configurações. A saved justification copies the reason's
// text (time-justifications.ts) instead of pointing here, so renaming or archiving a reason never
// rewrites what a person already explained.
import { JUSTIFICATION_REASON_MAX } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, unique } from 'drizzle-orm/pg-core';
import { id, timestamps } from './columns.js';
import { companyId } from './org.js';

export const justificationReasons = pgTable(
  'justification_reasons',
  {
    id: id(),
    companyId: companyId(),
    /** Unique per company under the table collation: "Reunião" and "reuniao" are one reason. */
    name: varchar('name', { length: JUSTIFICATION_REASON_MAX }).notNull(),
    /**
     * The reason's place among the active ones, the lowest first. An archived reason keeps the
     * one it had, unused, and goes to the end when it is restored.
     */
    position: integer('position').notNull(),
    /** Archived: no longer offered; the days justified with it keep their text. */
    isArchived: boolean('is_archived').notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    unique('justification_reasons_company_name_unique').on(t.companyId, t.name),
    check('justification_reasons_position_check', sql`${t.position} >= 1`),
  ],
);
