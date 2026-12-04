// Board creation and updates apply the same sprint date requirements.
import { AppError } from '@rr/shared';

export function assertSprintDates(
  isSprint: boolean,
  startsOn: string | null,
  endsOn: string | null,
): void {
  if (isSprint && (!startsOn || !endsOn)) {
    throw new AppError('validation', 400, {
      issues: [
        {
          path: !startsOn ? 'sprintStartsOn' : 'sprintEndsOn',
          message: 'A sprint needs both dates',
        },
      ],
    });
  }
  if (startsOn && endsOn && endsOn < startsOn) {
    const message = 'The sprint cannot end before it starts';
    throw new AppError('validation', 400, { issues: [{ path: 'sprintEndsOn', message }] }, message);
  }
}
