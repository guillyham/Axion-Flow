// How many questions are answered and may wait, in the questions program and in an API that
// answers them itself (a developer's machine).
import { QuestionQueue } from './question-queue.js';

export function createQuestionQueue(): QuestionQueue {
  return new QuestionQueue({
    atOnce: 1,
    maxWaiting: 30,
    maxWaitingPerPerson: 3,
    maxWaitMs: 30_000,
  });
}
