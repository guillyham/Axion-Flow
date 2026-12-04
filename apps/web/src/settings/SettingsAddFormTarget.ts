// A settings list keeps its Add button in the header and the opened fields below the search.
// Standalone AddForms (such as a person's time off) keep their local placement.
import { createContext } from 'react';

export const SettingsAddFormTarget = createContext<HTMLElement | null>(null);
