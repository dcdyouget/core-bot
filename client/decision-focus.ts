import { useEffect, useState } from "react";
import { scrollToDecisionCardOnWeb } from "./web";

type Listener = (decisionId: string | null) => void;

let focusedDecisionId: string | null = null;
let clearTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<Listener>();

export function focusDecisionCard(decisionId: string): void {
  focusedDecisionId = decisionId;
  for (const listener of listeners) {
    listener(focusedDecisionId);
  }
  scrollToDecisionCardOnWeb(decisionId);

  if (clearTimer) clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    if (focusedDecisionId === decisionId) {
      focusedDecisionId = null;
      for (const listener of listeners) {
        listener(null);
      }
    }
  }, 5000);
}

export function useFocusedDecisionId(): string | null {
  const [current, setCurrent] = useState<string | null>(focusedDecisionId);
  useEffect(() => {
    const listener: Listener = (id) => setCurrent(id);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return current;
}
