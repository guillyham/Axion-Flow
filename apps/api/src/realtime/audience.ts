// Who may hear an event on a topic, asked once per event for everyone subscribed to it (relay.ts).
// With the whole company connected to the `company` topic, a question per person cost 850 ms per
// event at 305 people (docs/reports/2026-12-03-scale-simulation.md, E), so task and board events
// ask visibility.ts for all of them in one statement (`actorsWhoSeeTask` / `actorsWhoSeeBoard`).
import type { Actor } from '@rr/shared';

/** Of the actors given (one per person or token listening), those who may hear the event. */
export type Audience = (actors: Actor[]) => Promise<Set<Actor>>;

/** Everyone listening: the event says nothing beyond what each of them may already read. */
export const EVERYONE_LISTENING: Audience = async (actors) => new Set(actors);

/**
 * An audience from a check that answers for one actor at a time, asked one after the other (as
 * the relay always did): for the events whose checks have no form for many actors yet (a person's
 * own lists, a notification read, the webhooks, the error registry).
 */
export function oneAtATime(check: (actor: Actor) => Promise<boolean>): Audience {
  return async (actors) => {
    const allowed = new Set<Actor>();
    for (const actor of actors) {
      if (await check(actor)) allowed.add(actor);
    }
    return allowed;
  };
}
