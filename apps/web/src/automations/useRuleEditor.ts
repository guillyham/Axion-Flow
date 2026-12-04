// Which board rule the editor shows and the draft of it, for both tabs of the board's Automações
// (owner request 2026-12-03, the Eu › Automações look; personal/useAutomationEditor.ts is the same
// idea for personal rules). Until the person picks one, the first rule shows (or a new one when
// there is none); picking another while the draft has unsaved changes waits for "Descartar" in the
// discard dialog (`pendingSelection`).
import { useState } from 'react';

/** A saved rule by its id (a column rule's id, a chain rule's trigger type), or a new one. */
export type RuleSelection = { kind: 'rule'; id: string } | { kind: 'new' };

type Editing<Draft> = {
  selection: RuleSelection;
  /** The draft as saved (or as a new rule starts), to tell unsaved changes and to discard them. */
  baseline: Draft;
  draft: Draft;
};

export function useRuleEditor<Draft>({
  ids,
  draftOf,
  isSame,
}: {
  /** The saved rules' ids, in the list's order. */
  ids: readonly string[];
  /** The saved rule's draft, or a new rule's empty draft. */
  draftOf: (selection: RuleSelection) => Draft;
  isSame: (first: Draft, second: Draft) => boolean;
}) {
  const editingOf = (selection: RuleSelection): Editing<Draft> => {
    const exists = selection.kind === 'new' || ids.includes(selection.id);
    const shown: RuleSelection = exists ? selection : { kind: 'new' };
    const baseline = draftOf(shown);
    return { selection: shown, baseline, draft: baseline };
  };
  const firstSelection = (): RuleSelection =>
    ids[0] === undefined ? { kind: 'new' } : { kind: 'rule', id: ids[0] };

  const [chosen, setChosen] = useState<Editing<Draft>>(() => editingOf(firstSelection()));
  const [pendingSelection, setPendingSelection] = useState<RuleSelection | null>(null);
  // A rule deleted meanwhile (or replaced by a copy) is no longer there to show.
  const isStillThere = chosen.selection.kind === 'new' || ids.includes(chosen.selection.id);
  const current = isStillThere ? chosen : editingOf(firstSelection());
  const isDirty = !isSame(current.baseline, current.draft);

  const show = (selection: RuleSelection) => {
    setPendingSelection(null);
    setChosen(editingOf(selection));
  };

  return {
    selection: current.selection,
    draft: current.draft,
    isDirty,
    pendingSelection,
    setDraft: (draft: Draft) => setChosen({ ...current, draft }),
    /** Shows another rule, or asks first when the draft has unsaved changes. */
    select: (selection: RuleSelection) => {
      if (isDirty) setPendingSelection(selection);
      else show(selection);
    },
    /** "Descartar" in the discard dialog: goes where the person was going. */
    discardAndContinue: () => {
      if (pendingSelection) show(pendingSelection);
    },
    keepEditing: () => setPendingSelection(null),
    /** "Descartar" in the footer: back to the draft as saved. */
    discard: () => setChosen({ ...current, draft: current.baseline }),
    /** After Salvar: the saved rule, as the server now has it, is the baseline. */
    saved: (id: string, draft: Draft) =>
      setChosen({ selection: { kind: 'rule', id }, baseline: draft, draft }),
    /** After Apagar: back to the first rule left. */
    deleted: (idsLeft: readonly string[]) => {
      const first = idsLeft[0];
      const selection: RuleSelection =
        first === undefined ? { kind: 'new' } : { kind: 'rule', id: first };
      const baseline = draftOf(selection);
      setChosen({ selection, baseline, draft: baseline });
    },
  };
}
