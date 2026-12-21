// What the activity log says about people, permission profiles and teams.
import { changedFields, sentence, type SentenceBuilders } from './sentence-kit.js';

type PeopleTypes =
  | 'user.created'
  | 'user.updated'
  | 'user.profile_assigned'
  | 'user.password_reset'
  | 'user.password_set'
  | 'user.deleted'
  | 'user.merged'
  | 'permission_profile.created'
  | 'permission_profile.updated'
  | 'permission_profile.deleted'
  | 'team.created'
  | 'team.updated'
  | 'team.member_added'
  | 'team.member_removed'
  | 'team.task_types_set'
  | 'team.deleted';

export const peopleSentences: SentenceBuilders<PeopleTypes> = {
  'user.created': ({ after }) =>
    sentence(after.isBot === true ? 'botCreated' : 'userCreated', { name: after.name }),

  // Listed only for these fields (ACTIVITY_LOG_CHANGED_FIELDS); deactivating says the most.
  'user.updated': (payload, context) => {
    const person = context.name('person', context.entityId);
    const changed = changedFields(payload);
    if (changed.has('isActive')) {
      return sentence(payload.after.isActive ? 'userReactivated' : 'userDeactivated', { person });
    }
    if (changed.has('name')) {
      return sentence('userRenamed', {
        from: payload.before.name ?? null,
        to: payload.after.name ?? null,
      });
    }
    if (changed.has('username')) return sentence('userUsernameChanged', { person });
    return sentence('userEmailChanged', { person });
  },

  // Runrun.it's "Habilitou como Administrador <pessoa>".
  'user.profile_assigned': ({ after }, context) =>
    sentence('profileAssigned', {
      profile: context.name('profile', after.profileId),
      person: context.name('person', context.entityId),
    }),

  'user.password_reset': (_payload, context) =>
    sentence('passwordReset', { person: context.name('person', context.entityId) }),

  'user.password_set': (_payload, context) =>
    sentence('passwordSet', { person: context.name('person', context.entityId) }),

  'user.deleted': ({ before }) => sentence('userDeleted', { name: before.name }),

  // pnpm db:merge-people: the duplicate's name, and who it became.
  'user.merged': ({ before, keptId }, context) =>
    sentence('userMerged', { name: before.name, person: context.name('person', keptId) }),

  'permission_profile.created': ({ after }) => sentence('profileCreated', { name: after.name }),

  'permission_profile.updated': (payload, context) => {
    const changed = changedFields(payload);
    // The system, once, as the first version with reaches started (convert-profiles-to-reaches.ts).
    if (payload.reason === 'reach_conversion') {
      return sentence('profileConverted', { profile: context.name('profile', context.entityId) });
    }
    if (changed.has('name')) {
      const names = { from: payload.before.name ?? null, to: payload.after.name ?? null };
      // What people may do weighs more than the name, so a rename never hides it.
      if (changed.has('grants')) return sentence('profileRenamedAndGrantsChanged', names);
      if (changed.has('reaches')) return sentence('profileRenamedAndReachesChanged', names);
      return sentence('profileRenamed', names);
    }
    const profile = context.name('profile', context.entityId);
    if (changed.has('grants')) return sentence('profileGrantsChanged', { profile });
    if (changed.has('reaches')) return sentence('profileReachesChanged', { profile });
    return sentence('profileDescribed', { profile });
  },

  'permission_profile.deleted': ({ before }) => sentence('profileDeleted', { name: before.name }),

  'team.created': ({ after }) => sentence('teamCreated', { name: after.name }),

  'team.updated': (payload, context) => {
    const changed = changedFields(payload);
    if (changed.has('name')) {
      return sentence('teamRenamed', {
        from: payload.before.name ?? null,
        to: payload.after.name ?? null,
      });
    }
    const team = context.name('team', context.entityId);
    if (changed.has('isArchived')) {
      return sentence(payload.after.isArchived ? 'teamArchived' : 'teamRestored', { team });
    }
    return sentence(payload.after.isLocked ? 'teamLocked' : 'teamUnlocked', { team });
  },

  'team.member_added': ({ after }, context) =>
    sentence(after.isManager ? 'teamLeaderAdded' : 'teamMemberAdded', {
      person: context.name('person', after.userId),
      team: context.name('team', context.entityId),
    }),

  'team.member_removed': ({ before }, context) =>
    sentence('teamMemberRemoved', {
      person: context.name('person', before.userId),
      team: context.name('team', context.entityId),
    }),

  'team.task_types_set': (_payload, context) =>
    sentence('teamTaskTypesSet', { team: context.name('team', context.entityId) }),

  'team.deleted': ({ before }) => sentence('teamDeleted', { name: before.name }),
};
