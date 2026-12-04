// Small illustrative values and readable fields from OpenAPI schemas, including local references.
import type { Schema } from './openApi.js';

export function resolveSchema(
  schema: Schema | undefined,
  schemas: Record<string, Schema> = {},
  seen = new Set<string>(),
): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return {};
  if (typeof schema.$ref === 'string') {
    if (seen.has(schema.$ref)) return {};
    const key = schema.$ref
      .replace('#/components/schemas/', '')
      .replaceAll('~1', '/')
      .replaceAll('~0', '~');
    return resolveSchema(schemas[key], schemas, new Set([...seen, schema.$ref]));
  }
  if (Array.isArray(schema.allOf)) {
    const parts = schema.allOf.map((part) => resolveSchema(part as Schema, schemas, seen));
    return {
      ...schema,
      ...Object.assign({}, ...parts),
      properties: Object.assign({}, ...parts.map((part) => part.properties ?? {})),
      required: [
        ...new Set(parts.flatMap((part) => (part.required as string[] | undefined) ?? [])),
      ],
    };
  }
  const variants = schema.oneOf ?? schema.anyOf;
  if (Array.isArray(variants)) {
    const chosen = variants.find((part) => part && part.type !== 'null') ?? variants[0];
    return { ...schema, ...resolveSchema(chosen as Schema, schemas, seen) };
  }
  return schema;
}

function objectExample(
  value: Record<string, unknown>,
  schemas: Record<string, Schema>,
  depth: number,
): unknown {
  const properties = (value.properties ?? {}) as Record<string, Schema>;
  const writable = Object.entries(properties).filter(
    ([, property]) => !(typeof property === 'object' && property.readOnly),
  );
  const required = (value.required ?? []) as string[];
  const metadata = ['expectedVersion', 'baseVersion', 'editLeaseId'];
  const version = writable.find(([key]) => key === 'expectedVersion' || key === 'baseVersion');
  const editable = writable.filter(([key]) => !metadata.includes(key));
  let fields = writable.slice(0, 2);
  if (required.length) fields = writable.filter(([key]) => required.includes(key));
  else if (version) fields = [version, ...editable.slice(0, 1)];
  if (
    required.length &&
    required.every((key) => ['expectedVersion', 'baseVersion', 'leaseId'].includes(key))
  ) {
    const editable = writable.find(([key]) => !required.includes(key));
    if (editable) fields.push(editable);
  }
  return Object.fromEntries(
    fields.map(([key, property]) => [key, schemaExample(property, key, schemas, depth + 1)]),
  );
}

function arrayExample(
  value: Record<string, unknown>,
  name: string,
  schemas: Record<string, Schema>,
  depth: number,
): unknown {
  if (value.maxItems === 0) return [];
  const length = Math.min(
    20,
    Number(value.maxItems ?? Infinity),
    Math.max(1, Number(value.minItems ?? 0)),
  );
  const itemSchema = resolveSchema(value.items as Schema, schemas);
  const weekdaySchema = (itemSchema.properties as Record<string, Schema> | undefined)?.weekday;
  const weekdays = resolveSchema(weekdaySchema, schemas).enum as string[] | undefined;
  return Array.from({ length }, (_, index) => {
    const item = schemaExample(value.items as Schema, name.replace(/s$/, ''), schemas, depth + 1);
    if (item && typeof item === 'object' && !Array.isArray(item) && weekdays?.length) {
      const day = item as Record<string, unknown>;
      day.weekday = weekdays[index % weekdays.length];
      if (day.weekday === 'saturday' || day.weekday === 'sunday') {
        if ('workMinutes' in day) day.workMinutes = 0;
        for (const key of ['startsAt', 'endsAt', 'lunchStartsAt', 'lunchEndsAt'])
          if (key in day) day[key] = null;
      }
    }
    if (value.uniqueItems && Array.isArray(itemSchema.enum))
      return itemSchema.enum[index % itemSchema.enum.length];
    return item;
  });
}

export function schemaExample(
  schema: Schema | undefined,
  name = 'value',
  schemas: Record<string, Schema> = {},
  depth = 0,
): unknown {
  if (depth > 5) return null;
  const value = resolveSchema(schema, schemas);
  for (const key of ['example', 'const', 'default']) if (key in value) return value[key];
  if (Array.isArray(value.examples) && value.examples.length) return value.examples[0];
  if (Array.isArray(value.enum) && value.enum.length) return value.enum[0];
  if (value.type === 'object' || value.properties) return objectExample(value, schemas, depth);
  if (value.type === 'array') return arrayExample(value, name, schemas, depth);
  if (value.type === 'integer' || value.type === 'number') {
    const preferred: Record<string, number> = {
      workMinutes: 480,
      durationSeconds: 3600,
      standardEffortMinutes: 120,
    };
    let example = Math.max(preferred[name] ?? 1, Number(value.minimum ?? 1));
    if (typeof value.exclusiveMinimum === 'number') example = value.exclusiveMinimum + 1;
    if (typeof value.maximum === 'number') example = Math.min(example, value.maximum);
    if (typeof value.exclusiveMaximum === 'number')
      example = Math.min(example, value.exclusiveMaximum - 1);
    return example;
  }
  if (value.type === 'boolean') return false;
  if (value.type === 'null') return null;
  if (value.format === 'date') return '2026-12-01';
  if (value.format === 'date-time') return '2026-12-01T12:00:00.000Z';
  if (typeof value.pattern === 'string') {
    if (value.pattern.includes('[0-5]') && value.pattern.includes(':')) {
      const clocks: Record<string, string> = {
        startsAt: '08:00',
        endsAt: '17:00',
        lunchStartsAt: '12:00',
        lunchEndsAt: '13:00',
      };
      return clocks[name] ?? '08:00';
    }
    if (value.pattern.startsWith('^#') && value.pattern.includes('{6}')) return '#' + '0'.repeat(6);
    if (value.pattern.includes('a-f') && value.pattern.includes('{64}')) return '0'.repeat(64);
  }
  if (value.format === 'uuid') return '00000000-0000-4000-8000-000000000001';
  if (value.format === 'email' || name === 'email') return 'usuario@exemplo.com';
  if (value.format === 'uri' || value.format === 'url') return 'https://exemplo.com';
  if (value.format === 'binary' || name === 'file') return '/caminho/arquivo';
  if (name === 'title') return 'Exemplo de tarefa';
  if (name === 'name') return 'Exemplo';
  if (name === 'username') return 'usuario';
  if (name === 'extension') return 'png';
  if (/Id$/.test(name) || name === 'id') return `{{${name}}}`;
  return `<${name}>`;
}

export function schemaType(
  schema: Schema | undefined,
  schemas: Record<string, Schema> = {},
  depth = 0,
): string {
  if (depth > 5) return 'any';
  const value = resolveSchema(schema, schemas);
  const variants = value.anyOf ?? value.oneOf;
  if (Array.isArray(variants))
    return [
      ...new Set(variants.map((part) => schemaType(part as Schema, schemas, depth + 1))),
    ].join(' | ');
  if (value.type === 'array') return `${schemaType(value.items as Schema, schemas, depth + 1)}[]`;
  if (Array.isArray(value.type)) return value.type.join(' | ');
  return String(value.type ?? (value.properties ? 'object' : 'any'));
}
