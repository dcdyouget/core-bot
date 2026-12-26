import type { ChatMessage, MessageIdentity } from "./contracts";

export function globalId(i: MessageIdentity) {
  return [i.deviceId, i.timeId, String(i.deviceSeq).padStart(6, "0")].join("_");
}

export function physical(date: string) {
  return new Date(date).toISOString().replace(/[-:]/g, "") + "+0000";
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
type Ordered = Pick<ChatMessage, "id" | "identity" | "createdAt">;
export function messageOrder(a: Ordered, b: Ordered) {
  return (
    cmp(a.identity?.timeId ?? physical(a.createdAt), b.identity?.timeId ?? physical(b.createdAt)) ||
    cmp(a.identity?.deviceId ?? "", b.identity?.deviceId ?? "") ||
    (a.identity?.deviceSeq ?? 0) - (b.identity?.deviceSeq ?? 0) ||
    cmp(a.id, b.id)
  );
}
