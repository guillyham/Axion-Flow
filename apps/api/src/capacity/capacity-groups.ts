// Who shares hours in a sprint, and which work takes them. Some companies have people who only do
// some kinds of work: at the owner's, developers do Desenvolvimento and Revisão, testers do Teste,
// and testers' hours are not development hours (owner, 2026-12-03). Two things say so, and this is
// the one place that reads them:
//
// - The team task types (Equipes › Tipos de tarefa da equipe) say who does what: people whose types
//   meet form one group, and a group whose types never meet the others' keeps its hours and its
//   work apart. Nobody with types set means one group for everything, as before.
// - Test work is always apart (owner, 2026-12-03: "teste doesn't count on the time share"): the
//   types whose kind of work is Teste (`task_types.work_kind`) never take hours from the main group,
//   even when no team has types, and people whose team types are all test work are apart too.
// - A participant can be taken out of the sprint's capacity and stay in the sprint (owner,
//   2026-12-04: Felipe is in QA, not the dev team, and his hours made the sprint's numbers wrong).
//   With "Conta na capacidade do sprint" off (`sprint_participants.is_counted_in_capacity`), the
//   person is apart: their hours leave the sprint's capacity and the work they have (person loads,
//   planned hours with them included) is summed apart. They take no type with them, so the work
//   nobody has of their types still takes the sprint's hours.
//
// A person is apart when that toggle is off, or when their team types are all apart.

/** A participant, with the types their teams do; an empty set is any type. */
export type GroupMember = {
  userId: string;
  capacityMinutes: number;
  typeIds: ReadonlySet<string>;
  /** false: "Conta na capacidade do sprint" is off, so the person is apart. */
  isCountedInCapacity: boolean;
};

export type CapacityGroup = {
  userIds: string[];
  capacityMinutes: number;
  /** The types the group's people do; 'any' when one of them has no types set. */
  typeIds: Set<string> | 'any';
  /** The people whose team types are all test work: always apart, never the main group. */
  isTesting: boolean;
  /** The people taken out of the sprint's capacity: always apart, and they claim no type. */
  isNotCounted: boolean;
};

const NO_TYPES: ReadonlySet<string> = new Set();

/**
 * The groups, the one with the most hours first (the sprint's main work), then the testers', then
 * the people not counted in the capacity. `testTypeIds` are the types whose kind of work is Teste.
 */
export function capacityGroups(
  members: readonly GroupMember[],
  testTypeIds: ReadonlySet<string> = NO_TYPES,
): CapacityGroup[] {
  const counted = members.filter((member) => member.isCountedInCapacity);
  const notCounted = members.filter((member) => !member.isCountedInCapacity);
  const testers = counted.filter((member) => isTester(member, testTypeIds));
  const others = counted.filter((member) => !testers.includes(member));
  const groups = groupsByTeamTypes(others, testTypeIds);
  if (testers.length > 0)
    groups.push({
      ...wholeGroup(testers, unionOf(testers)),
      isTesting: true,
      isNotCounted: false,
    });
  if (notCounted.length > 0)
    groups.push({ ...wholeGroup(notCounted, new Set()), isTesting: false, isNotCounted: true });
  return groups;
}

/**
 * Whether work of `typeId` takes hours from `group`: never test work; otherwise yes unless another
 * group does that type. Work without a type, or of a type no team claims, belongs to the main group.
 */
export function countsInGroup(
  typeId: string | null,
  group: CapacityGroup,
  otherGroups: readonly CapacityGroup[],
  testTypeIds: ReadonlySet<string> = NO_TYPES,
): boolean {
  if (typeId === null) return true;
  if (testTypeIds.has(typeId)) return false;
  if (group.typeIds === 'any' || group.typeIds.has(typeId)) return true;
  return !otherGroups.some((other) => other.typeIds !== 'any' && other.typeIds.has(typeId));
}

/** Someone whose teams do only test work. */
function isTester(member: GroupMember, testTypeIds: ReadonlySet<string>): boolean {
  if (member.typeIds.size === 0) return false;
  return [...member.typeIds].every((typeId) => testTypeIds.has(typeId));
}

/**
 * The groups of people whose team types meet, biggest first. Test types join nobody: that work is
 * apart whoever does it.
 */
function groupsByTeamTypes(
  members: readonly GroupMember[],
  testTypeIds: ReadonlySet<string>,
): CapacityGroup[] {
  if (members.length === 0) return [];
  // Someone who does any type shares work with everyone, so nobody is apart.
  if (members.some((member) => member.typeIds.size === 0)) {
    return [{ ...wholeGroup(members, 'any'), isTesting: false, isNotCounted: false }];
  }
  const groups: { members: GroupMember[]; typeIds: Set<string> }[] = [];
  for (const member of members) {
    const ownTypes = withoutTypes(member.typeIds, testTypeIds);
    const meeting = groups.filter((group) =>
      sharesAType(withoutTypes(group.typeIds, testTypeIds), ownTypes),
    );
    const merged = { members: [member], typeIds: new Set(member.typeIds) };
    for (const group of meeting) {
      merged.members.unshift(...group.members);
      for (const typeId of group.typeIds) merged.typeIds.add(typeId);
      groups.splice(groups.indexOf(group), 1);
    }
    groups.push(merged);
  }
  return groups
    .map((group) => ({
      userIds: members.filter((member) => group.members.includes(member)).map((m) => m.userId),
      capacityMinutes: totalCapacity(group.members),
      typeIds: group.typeIds,
      isTesting: false,
      isNotCounted: false,
    }))
    .sort((a, b) => b.capacityMinutes - a.capacityMinutes || b.userIds.length - a.userIds.length);
}

function wholeGroup(members: readonly GroupMember[], typeIds: Set<string> | 'any') {
  return {
    userIds: members.map((member) => member.userId),
    capacityMinutes: totalCapacity(members),
    typeIds,
  };
}

function unionOf(members: readonly GroupMember[]): Set<string> {
  return new Set(members.flatMap((member) => [...member.typeIds]));
}

function withoutTypes(typeIds: ReadonlySet<string>, removed: ReadonlySet<string>): Set<string> {
  return new Set([...typeIds].filter((typeId) => !removed.has(typeId)));
}

function sharesAType(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const typeId of b) if (a.has(typeId)) return true;
  return false;
}

function totalCapacity(members: readonly GroupMember[]): number {
  return members.reduce((sum, member) => sum + member.capacityMinutes, 0);
}
