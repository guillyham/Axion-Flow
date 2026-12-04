// The history assistant's conversation and whether its panel is open. It lives in the signed-in
// shell, above the routes, so the conversation stays while the person moves between pages; "Limpar
// conversa" is the only thing that ends it. Each question remembers the topic its answer used, and
// the next question sends it back so a follow-up ("teve somente essa?") keeps the subject and one
// with words of its own ("e o cancelamento?") narrows it. `askAlone` asks without that topic, for
// a question the person meant about the whole history.
// `dock` is the Axion Flow mark in the top bar: the assistant's home while it is closed.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

export type AskTurn = {
  id: number;
  text: string;
  /** The topic of the latest answer before this question, sent along with it. */
  previousTopic: string | undefined;
  /** This answer's topic, once it has arrived. */
  topic: string | undefined;
};

type Assistant = {
  /** The top-bar mark the bubble flies out of and back into. */
  dock: RefObject<HTMLButtonElement | null>;
  isOpen: boolean;
  setOpen: (isOpen: boolean) => void;
  turns: AskTurn[];
  ask: (text: string) => void;
  /** Asks without the conversation's topic: the question about the whole history. */
  askAlone: (text: string) => void;
  recordTopic: (id: number, topic: string) => void;
  clear: () => void;
  /** Opens the panel and, when there is text, asks it (the search's Perguntar shortcut). */
  openWithQuestion: (text: string) => void;
};

const AssistantContext = createContext<Assistant | null>(null);

function latestTopic(turns: AskTurn[]): string | undefined {
  for (const turn of [...turns].reverse()) {
    const topic = turn.topic ?? turn.previousTopic;
    if (topic) return topic;
  }
  return undefined;
}

export function AssistantProvider({ children }: { children: ReactNode }) {
  const dock = useRef<HTMLButtonElement>(null);
  const [isOpen, setOpen] = useState(false);
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [nextId, setNextId] = useState(0);

  const addTurn = useCallback(
    (text: string, isAlone: boolean) => {
      const question = text.trim();
      if (!question) return;
      setTurns((previous) => {
        const previousTopic = isAlone ? undefined : latestTopic(previous);
        return [...previous, { id: nextId, text: question, previousTopic, topic: undefined }];
      });
      setNextId((id) => id + 1);
    },
    [nextId],
  );
  const ask = useCallback((text: string) => addTurn(text, false), [addTurn]);
  const askAlone = useCallback((text: string) => addTurn(text, true), [addTurn]);
  const recordTopic = useCallback((id: number, topic: string) => {
    setTurns((previous) =>
      previous.map((turn) => (turn.id === id && turn.topic !== topic ? { ...turn, topic } : turn)),
    );
  }, []);
  const clear = useCallback(() => setTurns([]), []);
  const openWithQuestion = useCallback(
    (text: string) => {
      setOpen(true);
      ask(text);
    },
    [ask],
  );

  const value = useMemo(
    () => ({ dock, isOpen, setOpen, turns, ask, askAlone, recordTopic, clear, openWithQuestion }),
    [isOpen, turns, ask, askAlone, recordTopic, clear, openWithQuestion],
  );
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

export function useAssistant(): Assistant {
  const assistant = useContext(AssistantContext);
  if (!assistant) throw new Error('useAssistant needs an AssistantProvider');
  return assistant;
}
