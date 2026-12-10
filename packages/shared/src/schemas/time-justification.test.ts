// A day's justification takes its reason from the company's list, so it accepts exactly what the
// list accepts: one rule for the length and the spaces, or a reason could be kept and never used.
import { createJustificationReasonBody, JUSTIFICATION_REASON_MAX } from './justification-reason.js';
import { dayJustificationBody } from './time-justification.js';

const asReasonOfTheList = (name: string) => createJustificationReasonBody.safeParse({ name });
const asReasonOfADay = (reason: string) =>
  dayJustificationBody.safeParse({ workedOn: '2026-12-09', reason });

test.each([
  ['the longest reason', 'é'.repeat(JUSTIFICATION_REASON_MAX), true],
  // Each letter and its accent are typed apart here, and kept (and counted) as one character.
  ['the longest reason, typed apart', 'e\u0301'.repeat(JUSTIFICATION_REASON_MAX), true],
  ['one character too many', 'é'.repeat(JUSTIFICATION_REASON_MAX + 1), false],
  ['nothing but spaces', '   ', false],
])('%s: the list and a justified day agree', (_what, reason, isAccepted) => {
  expect(asReasonOfTheList(reason).success).toBe(isAccepted);
  expect(asReasonOfADay(reason).success).toBe(isAccepted);
});

test('a justified day keeps the reason as the list keeps it', () => {
  const typed = '  Consulta\tmédica​ ';

  expect(asReasonOfTheList(typed).data?.name).toBe('Consulta médica');
  expect(asReasonOfADay(typed).data?.reason).toBe('Consulta médica');
});
