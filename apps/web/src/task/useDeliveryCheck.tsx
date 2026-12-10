// The task screen's moves, with one question first: a move that delivers the task while its
// description has changes not saved yet asks whether to deliver without saving them (owner
// request 2026-12-09). Delivering locks the description, so those changes would be lost without a
// word. It covers every delivery from the screen (Entregar, the stage stepper's arrow and list),
// since each ends the editing the same way. Any other move goes straight on.
import type { StageResponse } from '@rr/shared';
import { useState, type ReactNode, type RefObject } from 'react';
import type { UnsavedEdits } from './Description.js';
import { DeliverUnsavedDialog } from './DeliverUnsavedDialog.js';
import { isDeliveryStage } from './stages.js';

export type DeliveryCheck = {
  /** To this stage, asking first when it delivers the task over unsaved description changes. */
  moveTo(stageId: string): void;
  /** The question while it is asked; null otherwise. */
  question: ReactNode;
};

export function useDeliveryCheck(
  stages: readonly StageResponse[],
  unsavedEdits: RefObject<UnsavedEdits | null>,
  moveTo: (stageId: string) => void,
): DeliveryCheck {
  const [askingFor, setAskingFor] = useState<string | null>(null);

  const checkedMoveTo = (stageId: string) => {
    const losesEdits = unsavedEdits.current?.hasChanges() ?? false;
    if (losesEdits && isDeliveryStage(stages, stageId)) {
      setAskingFor(stageId);
      return;
    }
    moveTo(stageId);
  };

  const deliverWithoutSaving = (stageId: string) => {
    setAskingFor(null);
    unsavedEdits.current?.discard();
    moveTo(stageId);
  };

  if (askingFor === null) return { moveTo: checkedMoveTo, question: null };
  const question = (
    <DeliverUnsavedDialog
      onKeepEditing={() => setAskingFor(null)}
      onDeliver={() => deliverWithoutSaving(askingFor)}
    />
  );
  return { moveTo: checkedMoveTo, question };
}
