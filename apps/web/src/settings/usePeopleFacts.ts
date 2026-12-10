// What the Usuários table needs about each person beyond the users list, to show it and to sort by
// it: the profile's name, the hours of their week and whether they are away (peopleTable.ts). The
// week and the periods off come one person at a time (`GET /users/:id/work-schedule` and
// `/time-off`, the same requests and cache the person editor uses), for the people shown only.
import type { PermissionProfileResponse, UserResponse } from '@rr/shared';
import { useQueries } from '@tanstack/react-query';
import { timeOffQuery, workScheduleQuery } from '../queries.js';
import { timeOffStatus, type PersonFacts } from './peopleTable.js';
import { todayHere, weekMinutes } from './workSchedule.js';

export function usePeopleFacts(
  people: readonly UserResponse[],
  profiles: readonly PermissionProfileResponse[],
): (personId: string) => PersonFacts {
  const schedules = useQueries({ queries: people.map((person) => workScheduleQuery(person.id)) });
  const periodsOff = useQueries({ queries: people.map((person) => timeOffQuery(person.id)) });
  const today = todayHere();

  const facts = new Map<string, PersonFacts>();
  people.forEach((person, index) => {
    const schedule = schedules[index]?.data;
    const periods = periodsOff[index]?.data;
    facts.set(person.id, {
      profileName: profiles.find((profile) => profile.id === person.profileId)?.name,
      weekMinutes: schedule ? weekMinutes(schedule.days) : undefined,
      timeOff: periods ? timeOffStatus(periods.items, today) : undefined,
    });
  });
  return (personId) => facts.get(personId) ?? {};
}
