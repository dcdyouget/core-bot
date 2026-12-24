import { Platform } from "react-native";

/**
 * Best-effort DOM scroll to a rendered DecisionCard on Web / Electron.
 * No-op on iOS and Android.
 */
export function scrollToDecisionCardOnWeb(decisionId: string): boolean {
  if (Platform.OS !== "web") return false;
  const g = globalThis as unknown as {
    document?: {
      querySelector?: (selector: string) => {
        scrollIntoView?: (options?: { behavior?: string; block?: string }) => void;
      } | null;
    };
  };
  const doc = g.document;
  if (!doc?.querySelector) return false;
  const safeId = decisionId.replace(/[^a-zA-Z0-9_-]/g, "");
  const el =
    doc.querySelector(`[data-testid="core-bot-decision-${safeId}"]`) ??
    doc.querySelector(`[testid="core-bot-decision-${safeId}"]`);
  if (!el?.scrollIntoView) return false;
  try {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    return true;
  } catch {
    return false;
  }
}
