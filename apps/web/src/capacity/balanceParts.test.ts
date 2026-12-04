import type { SprintBalanceType } from '@rr/shared';
import { balanceBarParts, balanceLegend, typeShares } from './balanceParts.js';

function type(fields: Partial<SprintBalanceType>): SprintBalanceType {
  return {
    typeName: 'Tipo',
    color: null,
    workKind: null,
    isApart: false,
    assignedMinutes: 0,
    unassignedMinutes: 0,
    plannedMinutes: 0,
    ...fields,
  };
}

// The team trial's sprint, as the owner's screenshot showed it (2026-12-03).
const implementationWeb = type({
  typeName: 'Implementação Web',
  color: '#3B82F6',
  assignedMinutes: 2130,
  unassignedMinutes: 660,
  plannedMinutes: 600,
});
const webService = type({
  typeName: 'Implementação Web - Web Service',
  color: '#6366F1',
  assignedMinutes: 360,
});
const review = type({
  typeName: 'Revisar o código',
  color: '#22C55E',
  unassignedMinutes: 450,
  plannedMinutes: 600,
});
const noType = type({ typeName: null, assignedMinutes: 120 });
const testing = type({
  typeName: 'Testar funcionalidade - simples',
  color: '#EAB308',
  workKind: 'test',
  isApart: true,
  assignedMinutes: 932,
  unassignedMinutes: 210,
  plannedMinutes: 600,
});

const balance = {
  capacityMinutes: 14400,
  assignedMinutes: 2130 + 360 + 120,
  unassignedMinutes: 660 + 450,
  plannedMinutes: 600 + 600,
  apartMinutes: 932 + 210 + 600,
  freeMinutes: 14400 - 2610 - 1110 - 1200,
  byType: [implementationWeb, testing, review, webService, noType],
  peopleApart: [],
};

const percent = (minutes: number) => (minutes / 14400) * 100;

test('one share per task type, in its chip colour, the biggest first', () => {
  expect(typeShares(balance.byType).map((share) => [share.name, share.color])).toEqual([
    ['Implementação Web', '#3B82F6'],
    ['Revisar o código', '#22C55E'],
    ['Implementação Web - Web Service', '#6366F1'],
    [null, null],
  ]);
});

test('each share of the bar is split as assigned, unassigned and planned', () => {
  const parts = balanceBarParts(balance);

  expect(parts.shares[0]).toMatchObject({
    name: 'Implementação Web',
    assignedPercent: percent(2130),
    unassignedPercent: percent(660),
    plannedPercent: percent(600),
  });
  expect(parts).toMatchObject({ isOver: false, wholeMinutes: 14400 });
});

test('the work apart is not in the bar: it is a bar of its own, by type', () => {
  const parts = balanceBarParts(balance);
  const apartWork = 932 + 210 + 600;

  expect(parts.shares.map((share) => share.name)).not.toContain(testing.typeName);
  expect(parts.apart).toEqual({
    minutes: apartWork,
    shares: [
      expect.objectContaining({
        name: 'Testar funcionalidade - simples',
        color: '#EAB308',
        assignedPercent: (932 / apartWork) * 100,
        unassignedPercent: (210 / apartWork) * 100,
        plannedPercent: (600 / apartWork) * 100,
      }),
    ],
  });
});

test('past the capacity the bar is the work, and says it is over', () => {
  const work = type({ assignedMinutes: 600, unassignedMinutes: 300, plannedMinutes: 100 });
  const over = {
    ...balance,
    capacityMinutes: 800,
    assignedMinutes: 600,
    unassignedMinutes: 300,
    plannedMinutes: 100,
    freeMinutes: -200,
    byType: [work],
  };
  expect(balanceBarParts(over)).toMatchObject({
    shares: [{ assignedPercent: 60, unassignedPercent: 30, plannedPercent: 10 }],
    isOver: true,
    wholeMinutes: 1000,
    freePercent: 0,
    apart: null,
  });
});

// Owner, 2026-12-04: "the shaded bar has to go all the way to the end". What is left is its own
// part of the bar, so the parts always fill it: capacity = with someone + with nobody + left.
test('the parts and what is left always fill the whole bar', () => {
  const filled = (parts: ReturnType<typeof balanceBarParts>) =>
    parts.shares.reduce(
      (sum, share) => sum + share.assignedPercent + share.unassignedPercent + share.plannedPercent,
      parts.freePercent,
    );
  const withFreeHours = balanceBarParts(balance);
  expect(withFreeHours.freePercent).toBeCloseTo(percent(balance.freeMinutes));
  expect(filled(withFreeHours)).toBeCloseTo(100);

  const over = balanceBarParts({
    ...balance,
    capacityMinutes: 3000,
    freeMinutes: 3000 - 2610 - 1110 - 1200,
  });
  expect(over.isOver).toBe(true);
  expect(over.freePercent).toBe(0);
  expect(filled(over)).toBeCloseTo(100);
});

test('a sprint without hours or work draws an empty bar', () => {
  const empty = { ...balance, capacityMinutes: 0, assignedMinutes: 0, byType: [] };
  expect(balanceBarParts({ ...empty, unassignedMinutes: 0, plannedMinutes: 0 })).toEqual({
    shares: [],
    isOver: false,
    wholeMinutes: 0,
    freePercent: 0,
    apart: null,
  });
});

test('more than six types: the smallest are one neutral "Outros tipos" share', () => {
  const many = [7, 6, 5, 4, 3, 2, 1].map((hours) =>
    type({ typeName: `Tipo ${hours}`, color: '#123456', assignedMinutes: hours * 60 }),
  );

  const shares = typeShares(many);

  expect(shares.map((share) => [share.name, share.isRest])).toEqual([
    ['Tipo 7', false],
    ['Tipo 6', false],
    ['Tipo 5', false],
    ['Tipo 4', false],
    ['Tipo 3', false],
    [null, true],
  ]);
  expect(shares[5]).toMatchObject({ color: null, assignedMinutes: 180, totalMinutes: 180 });
  expect(shares[5]!.types.map((share) => share.name)).toEqual(['Tipo 2', 'Tipo 1']);
  expect(typeShares(many.slice(0, 6)).some((share) => share.isRest)).toBe(false);
});

test('the legend has one row per type, the biggest first, then the work apart summed', () => {
  const legend = balanceLegend(balance.byType);

  expect(legend.rows.map((row) => [row.name, row.totalMinutes])).toEqual([
    ['Implementação Web', 3390],
    ['Revisar o código', 1050],
    ['Implementação Web - Web Service', 360],
    [null, 120],
  ]);
  expect(legend.apart).toMatchObject({
    assignedMinutes: 932,
    unassignedMinutes: 210,
    plannedMinutes: 600,
    totalMinutes: 1742,
  });
  expect(legend.apart!.types.map((share) => share.name)).toEqual([
    'Testar funcionalidade - simples',
  ]);
});

test('the legend adds up to the balance: no type counted twice or left out', () => {
  const legend = balanceLegend(balance.byType);
  const sum = (part: 'assignedMinutes' | 'unassignedMinutes' | 'plannedMinutes') =>
    legend.rows.reduce((total, row) => total + row[part], 0);

  expect(sum('assignedMinutes')).toBe(balance.assignedMinutes);
  expect(sum('unassignedMinutes')).toBe(balance.unassignedMinutes);
  expect(sum('plannedMinutes')).toBe(balance.plannedMinutes);
  expect(legend.apart!.totalMinutes).toBe(balance.apartMinutes);
});

test('a column with nothing in any row, apart included, is hidden', () => {
  const onlyAssigned = [
    type({ assignedMinutes: 600 }),
    type({ typeName: 'Outro', assignedMinutes: 60 }),
  ];
  expect(balanceLegend(onlyAssigned).columns).toEqual({
    assigned: true,
    unassigned: false,
    planned: false,
  });
  expect(balanceLegend([testing]).columns).toEqual({
    assigned: true,
    unassigned: true,
    planned: true,
  });
});
