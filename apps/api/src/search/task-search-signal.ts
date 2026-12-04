// Ordered, cursor-paginated search is independent of its signal; step 7 can add meaning here.
import type { Actor, AskExcerpt, Page, SearchTaskResponse, SearchTerms } from '@rr/shared';
export type TaskSearchHit = SearchTaskResponse & {
  excerpt?: AskExcerpt;
  /** Cosine distance of the closest passage, when the meaning search found the task. */
  meaningDistance?: number;
};
export interface TaskSearchSignal {
  readonly name: string;
  search(
    actor: Actor,
    terms: SearchTerms,
    page: { limit: number; cursor?: string },
  ): Promise<Page<TaskSearchHit>>;
  /**
   * How close in meaning each sentence is to the question, higher is closer; only a signal that
   * runs the local model has it (hybrid-signal.ts). History answers use it to pick quotes.
   */
  sentenceCloseness?(question: string, sentences: string[]): Promise<number[]>;
}
