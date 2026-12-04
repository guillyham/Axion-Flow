// "Conta na capacidade do sprint", on a participant's row (owner, 2026-12-04: a QA person who only
// tests should not make up the sprint's development hours). Off, the person stays in the sprint but
// is apart: their hours leave the sprint's capacity and their work is summed apart. Shown to people
// who may choose the participants (boards.edit_settings), as the participants editor is.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { Toggle } from '../components/Toggle.js';
import { canOnBoard } from '../permissions/can.js';
import { boardQuery, keys } from '../queries.js';
import { saveErrorText } from '../settings/useListSave.js';

export function ParticipantCountToggle({
  boardId,
  person,
}: {
  boardId: string;
  person: { userId: string; name: string; isCountedInCapacity: boolean };
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const board = useQuery(boardQuery(boardId));
  // The choice just made, shown until the capacity has it (or the save failed). It is React state,
  // set in the click itself: the mutation's pending state reaches React a tick later, and in that
  // tick React would put the switch back as it was (the switch flickered; 2026-12-04).
  const [choiceBeingSaved, setChoiceBeingSaved] = useState<boolean | null>(null);
  const save = useMutation({
    mutationFn: (isCountedInCapacity: boolean) =>
      api.setSprintParticipantCapacity(boardId, person.userId, isCountedInCapacity),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.capacity }),
        client.invalidateQueries({ queryKey: keys.teamOverview }),
      ]);
    },
    onSettled: () => setChoiceBeingSaved(null),
  });
  if (!board.data || !canOnBoard(board.data, 'boards.edit_settings')) return null;
  const isCounted = choiceBeingSaved ?? person.isCountedInCapacity;
  return (
    <div className="capacity-person__counted">
      <ParticipantCountSwitch
        name={person.name}
        isCounted={isCounted}
        isSaving={save.isPending}
        onChange={(isCounted) => {
          setChoiceBeingSaved(isCounted);
          save.mutate(isCounted);
        }}
      />
      {save.isError && (
        <p className="error-text" role="alert">
          {saveErrorText(t, save.error)}
        </p>
      )}
    </div>
  );
}

/** The switch itself, apart from saving. */
export function ParticipantCountSwitch({
  name,
  isCounted,
  isSaving,
  onChange,
}: {
  name: string;
  isCounted: boolean;
  isSaving: boolean;
  onChange: (isCounted: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Toggle
      checked={isCounted}
      disabled={isSaving}
      onChange={onChange}
      ariaLabel={t('capacity.countedInCapacityOf', { name })}
    >
      {t('capacity.countedInCapacity')}
    </Toggle>
  );
}
