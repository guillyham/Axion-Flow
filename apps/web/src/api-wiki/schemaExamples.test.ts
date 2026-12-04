// Examples must meet structural constraints even though IDs and versions still need real values.
import { describe, expect, it } from 'vitest';
import { schemaExample, schemaType } from './schemaExamples.js';

describe('schema-derived examples', () => {
  it('honors seven-day schedules, unique weekdays and valid shift/lunch clocks', () => {
    const clock = {
      anyOf: [{ type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' }, { type: 'null' }],
    };
    const schema = {
      type: 'array',
      minItems: 7,
      maxItems: 7,
      items: {
        type: 'object',
        required: ['weekday', 'workMinutes', 'startsAt', 'endsAt', 'lunchStartsAt', 'lunchEndsAt'],
        properties: {
          weekday: {
            type: 'string',
            enum: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
          },
          workMinutes: { type: 'integer', minimum: 0, maximum: 1440 },
          startsAt: clock,
          endsAt: clock,
          lunchStartsAt: clock,
          lunchEndsAt: clock,
        },
      },
    };
    const days = schemaExample(schema, 'days') as {
      weekday: string;
      workMinutes: number;
      startsAt: string | null;
      endsAt: string | null;
    }[];
    expect(days).toHaveLength(7);
    expect(new Set(days.map((day) => day.weekday)).size).toBe(7);
    expect(days[0]).toMatchObject({ startsAt: '08:00', endsAt: '17:00', workMinutes: 480 });
  });
  it('generates valid hexadecimal colours, version hashes and extension strings', () => {
    expect(schemaExample({ type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' }, 'color')).toMatch(
      /^#[0-9a-f]{6}$/,
    );
    expect(schemaExample({ type: 'string', pattern: '^[a-f0-9]{64}$' }, 'expectedVersion')).toMatch(
      /^[a-f0-9]{64}$/,
    );
    expect(
      schemaExample({ type: 'string', pattern: '^\\.?[A-Za-z0-9]{1,16}$' }, 'extension'),
    ).toMatch(/^\.?[A-Za-z0-9]{1,16}$/);
  });
  it('includes an editable field alongside required concurrency metadata', () => {
    expect(
      schemaExample({
        type: 'object',
        required: ['expectedVersion'],
        properties: {
          expectedVersion: { type: 'string', pattern: '^[a-f0-9]{64}$' },
          title: { type: 'string' },
        },
      }),
    ).toHaveProperty('title');
  });
  it('resolves local schema references and preserves explicit defaults', () => {
    expect(
      schemaExample({ $ref: '#/components/schemas/Enabled' }, 'enabled', {
        Enabled: { type: 'boolean', default: false },
      }),
    ).toBe(false);
    expect(
      schemaExample({ anyOf: [{ type: 'string' }, { type: 'null' }], default: null }),
    ).toBeNull();
  });
  it('keeps nullable field types visible and samples editable task fields alongside optional metadata', () => {
    expect(schemaType({ anyOf: [{ type: 'string' }, { type: 'null' }] })).toBe('string | null');
    expect(
      schemaExample({
        type: 'object',
        properties: {
          expectedVersion: { type: 'string', pattern: '^[a-f0-9]{64}$' },
          editLeaseId: { type: 'string', format: 'uuid' },
          title: { type: 'string' },
        },
      }),
    ).toMatchObject({ title: 'Exemplo de tarefa' });
    expect(
      schemaExample({
        type: 'string',
        format: 'date-time',
        pattern: '^\\d{4}-\\d{2}-\\d{2}T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d\\.\\d{3}Z$',
      }),
    ).toBe('2026-12-01T12:00:00.000Z');
  });
});
