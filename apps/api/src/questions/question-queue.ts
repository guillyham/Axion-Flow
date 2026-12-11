// The line questions to Perguntar wait in. A question reads the whole history and runs the search
// model, so only `atOnce` run at the same time, whatever the number of people asking. People take
// turns: the next question is one from whoever was served longest ago, so someone asking ten
// follow-ups waits behind someone asking once. A line that is too long, or too slow, refuses with
// `questions_busy` at once instead of leaving people looking at a screen that never answers.
import { AppError } from '@rr/shared';

export type QuestionQueueOptions = {
  /** How many questions run at the same time, of different people. */
  atOnce: number;
  /** How many may wait, in all. */
  maxWaiting: number;
  /** How many of one person's may wait, so nobody fills the line alone. */
  maxWaitingPerPerson: number;
  /** How long a question waits for its turn before it is refused. */
  maxWaitMs: number;
};

type Waiting = { personId: string; start(): void };

export class QuestionQueue {
  private readonly waiting: Waiting[] = [];
  private readonly answering = new Set<string>();
  /** When each person was last served, as a count: the lower, the longer ago. */
  private readonly lastTurn = new Map<string, number>();
  private turns = 0;

  constructor(private readonly options: QuestionQueueOptions) {}

  /**
   * Runs `work` when the person's turn comes. `askerLeft` aborts when the person closed the page or
   * the panel: a question still waiting then never runs.
   */
  async run<T>(personId: string, work: () => Promise<T>, askerLeft?: AbortSignal): Promise<T> {
    await this.turnOf(personId, askerLeft);
    try {
      return await work();
    } finally {
      this.answering.delete(personId);
      this.startNext();
    }
  }

  private turnOf(personId: string, askerLeft: AbortSignal | undefined): Promise<void> {
    const ownWaiting = this.waiting.filter((question) => question.personId === personId).length;
    const isFull =
      this.waiting.length >= this.options.maxWaiting ||
      ownWaiting >= this.options.maxWaitingPerPerson;
    if (askerLeft?.aborted || (isFull && !this.canStart(personId))) {
      return Promise.reject(questionsBusy());
    }
    return new Promise((resolve, reject) => {
      const giveUp = () => {
        stopWaiting();
        this.waiting.splice(this.waiting.indexOf(question), 1);
        reject(questionsBusy());
      };
      const timer = setTimeout(giveUp, this.options.maxWaitMs);
      const stopWaiting = () => {
        clearTimeout(timer);
        askerLeft?.removeEventListener('abort', giveUp);
      };
      const question: Waiting = {
        personId,
        start: () => {
          stopWaiting();
          resolve();
        },
      };
      askerLeft?.addEventListener('abort', giveUp, { once: true });
      this.waiting.push(question);
      this.startNext();
    });
  }

  private canStart(personId: string): boolean {
    return this.answering.size < this.options.atOnce && !this.answering.has(personId);
  }

  private startNext(): void {
    for (let next = this.nextInLine(); next; next = this.nextInLine()) {
      this.waiting.splice(this.waiting.indexOf(next), 1);
      this.answering.add(next.personId);
      this.lastTurn.set(next.personId, ++this.turns);
      next.start();
    }
  }

  /** Of those that may start, the question of whoever was served longest ago; the first on a tie. */
  private nextInLine(): Waiting | undefined {
    const turnBefore = (question: Waiting) => this.lastTurn.get(question.personId) ?? 0;
    return this.waiting
      .filter((question) => this.canStart(question.personId))
      .reduce<Waiting | undefined>(
        (first, question) =>
          first && turnBefore(first) <= turnBefore(question) ? first : question,
        undefined,
      );
  }
}

export function questionsBusy(): AppError {
  return new AppError('questions_busy', 503);
}
