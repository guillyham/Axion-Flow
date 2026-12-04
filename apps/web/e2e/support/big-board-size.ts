// How big the seeded "Sprint grande" is (big-board.ts). Apart, so a spec can read the numbers
// without loading the seeding code and the API it imports.
export const BIG_BOARD = {
  name: 'Sprint grande',
  openTasks: 200,
  deliveredTasks: 1_600,
  abortedTasks: 200,
  firstNumber: 900_001,
} as const;
