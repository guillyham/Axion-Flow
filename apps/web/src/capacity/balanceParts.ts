// The numbers behind the sprint balance card (SprintBalance.tsx); the API computes the balance
// itself (apps/api/src/capacity/sprint-balance.ts). Each task type is its own share, in the colour
// its Tipo chip has (owner, 2026-12-04: "use the actual tipos that the user links to the task").
// Past six types the smallest are one neutral "Outros tipos" share, so the bar stays readable.
// Test work and the work of the people apart are not in the sprint's hours: they get their own bar
// and their own summed group in the legend, never a share of the main bar. Each figure is shown
// once (owner, 2026-12-03: the card had repeated the same hours three times).
import type { SprintBalance, SprintBalanceType } from '@rr/shared';

/** How many shares the bar shows before the smallest types become "Outros tipos". */
const MAX_SHARES = 6;

/** A row's hours: with someone, with nobody, planned (not created yet), and all of them. */
export type WorkTotals = {
  assignedMinutes: number;
  unassignedMinutes: number;
  plannedMinutes: number;
  totalMinutes: number;
};

export type TypeShare = WorkTotals & {
  /** The type's name; null for work without a type, or for "Outros tipos". */
  name: string | null;
  /** The type's chip colour; null for the neutral chip and for "Outros tipos". */
  color: string | null;
  /** "Outros tipos": the smallest types of a sprint with many, summed. */
  isRest: boolean;
  /** The types summed in "Outros tipos", biggest first; empty for one type. */
  types: TypeShare[];
};

type Parts = { assignedPercent: number; unassignedPercent: number; plannedPercent: number };
export type BarShare = TypeShare & Parts;

export type BalanceBarParts = {
  shares: BarShare[];
  /** The work is past the capacity: the bar is then the work, not the capacity. */
  isOver: boolean;
  /** What the main bar's full width stands for: the capacity, or the work when it is more. */
  wholeMinutes: number;
  /**
   * What is left ("sobram"), the last part of the bar, so the parts always fill it (owner,
   * 2026-12-04: an empty track read as a bug, as on Equipes). 0 when the work is past capacity.
   */
  freePercent: number;
  /** The work apart, a bar of its own beside the main one, its shares as parts of itself. */
  apart: { minutes: number; shares: BarShare[] } | null;
};

/** The work in the sprint's hours, one share per type, the biggest first. */
export function typeShares(types: readonly SprintBalanceType[]): TypeShare[] {
  const shares = biggestFirst(types.filter((type) => !type.isApart).map(shareOf));
  if (shares.length <= MAX_SHARES) return shares;
  const kept = shares.slice(0, MAX_SHARES - 1);
  const rest = shares.slice(MAX_SHARES - 1);
  return [...kept, { ...sumOf(rest), name: null, color: null, isRest: true, types: rest }];
}

/** The bar: one share per type, each split as assigned, unassigned and planned; the rest free. */
export function balanceBarParts(balance: SprintBalance): BalanceBarParts {
  const work = balance.assignedMinutes + balance.unassignedMinutes + balance.plannedMinutes;
  const wholeMinutes = Math.max(balance.capacityMinutes, work);
  const shares = typeShares(balance.byType).map((share) => withParts(share, wholeMinutes));
  const freeMinutes = Math.max(balance.capacityMinutes - work, 0);
  return {
    shares,
    isOver: work > balance.capacityMinutes,
    wholeMinutes,
    freePercent: wholeMinutes > 0 ? (freeMinutes / wholeMinutes) * 100 : 0,
    apart: apartBar(balance.byType),
  };
}

function apartBar(types: readonly SprintBalanceType[]): BalanceBarParts['apart'] {
  const apart = apartShares(types);
  if (apart.length === 0) return null;
  const minutes = sumOf(apart).totalMinutes;
  return { minutes, shares: apart.map((share) => withParts(share, minutes)) };
}

export type BalanceLegend = {
  /** The types in the sprint's hours, as the bar shows them. */
  rows: TypeShare[];
  /** The work apart, summed, with its types; null when there is none. */
  apart: (WorkTotals & { types: TypeShare[] }) | null;
  /** The columns with hours in some row; an empty column is left out. */
  columns: { assigned: boolean; unassigned: boolean; planned: boolean };
};

/** The table under the bar: one row per type, then the work apart as one group. */
export function balanceLegend(types: readonly SprintBalanceType[]): BalanceLegend {
  const rows = typeShares(types);
  const apartTypes = apartShares(types);
  const apart = apartTypes.length > 0 ? { ...sumOf(apartTypes), types: apartTypes } : null;
  const all = apart ? [...rows, apart] : rows;
  return {
    rows,
    apart,
    columns: {
      assigned: all.some((row) => row.assignedMinutes > 0),
      unassigned: all.some((row) => row.unassignedMinutes > 0),
      planned: all.some((row) => row.plannedMinutes > 0),
    },
  };
}

function apartShares(types: readonly SprintBalanceType[]): TypeShare[] {
  return biggestFirst(types.filter((type) => type.isApart).map(shareOf));
}

function shareOf(type: SprintBalanceType): TypeShare {
  return {
    name: type.typeName,
    color: type.color,
    isRest: false,
    types: [],
    assignedMinutes: type.assignedMinutes,
    unassignedMinutes: type.unassignedMinutes,
    plannedMinutes: type.plannedMinutes,
    totalMinutes: type.assignedMinutes + type.unassignedMinutes + type.plannedMinutes,
  };
}

function biggestFirst(shares: TypeShare[]): TypeShare[] {
  return [...shares].sort((a, b) => b.totalMinutes - a.totalMinutes);
}

function sumOf(shares: readonly WorkTotals[]): WorkTotals {
  const total = (part: keyof WorkTotals) => shares.reduce((sum, share) => sum + share[part], 0);
  return {
    assignedMinutes: total('assignedMinutes'),
    unassignedMinutes: total('unassignedMinutes'),
    plannedMinutes: total('plannedMinutes'),
    totalMinutes: total('totalMinutes'),
  };
}

function withParts(share: TypeShare, wholeMinutes: number): BarShare {
  const percentOf = (minutes: number) => (wholeMinutes > 0 ? (minutes / wholeMinutes) * 100 : 0);
  return {
    ...share,
    assignedPercent: percentOf(share.assignedMinutes),
    unassignedPercent: percentOf(share.unassignedMinutes),
    plannedPercent: percentOf(share.plannedMinutes),
  };
}
