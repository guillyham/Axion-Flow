// "Fechar janelas ao clicar fora" (Meu perfil › Preferências, owner request 2026-12-11): the
// signed-in person's choice, handed to every modal (useModal.ts). A context rather than each modal
// reading the preferences, so a modal drawn where nobody is signed in keeps the default: off.
import { createContext, type ReactNode } from 'react';
import { usePreferences } from '../preferences.js';

/** Whether a click on the dimmed area around a modal closes it. */
export const ClosesOnOutsideClick = createContext(false);

export function ClosesOnOutsideClickProvider({ children }: { children: ReactNode }) {
  const { closeModalsOnOutsideClick } = usePreferences().preferences;
  return (
    <ClosesOnOutsideClick.Provider value={closeModalsOnOutsideClick}>
      {children}
    </ClosesOnOutsideClick.Provider>
  );
}
