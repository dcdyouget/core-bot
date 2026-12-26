import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Keep the two question inputs on one allowlist. This module is also the
// standalone entry for Web file validation, with no dependency on the UI.
export const ComposerOptionsSchema = z.strictObject({
  thinkingOptionId: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
  fastMode: z.boolean().optional(),
  includeContext: z.boolean().optional(),
});

export const maxTextBytes = 16 * 1024;
export const maxImageBytes = 192 * 1024;
export const maxSide = 1024;
export function safeQuestionText(text: string) {
  return (
    !!text.trim() &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(text) &&
    !/(?:-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+\S|\bsk-[\w-]{12,}|(?:password|secret|token|api[_-]?key|密码|密钥)\s*[:=]\s*\S)/i.test(
      text,
    )
  );
}
const file = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), text: z.string().min(1).max(maxTextBytes) }),
  z.strictObject({
    kind: z.literal("png"),
    data: z
      .string()
      .min(1)
      .max(4 * Math.ceil(maxImageBytes / 3)),
  }),
]);
export type LocalAttachment = z.infer<typeof file>;
const envelope = {
  clientMessageId: z.string().uuid(),
  agentId: z.string().min(1).max(512),
  hostId: z.string().min(1).max(512),
};
export const privateQuestionRpc = defineRpc({
  name: "core-bot.private-question",
  input: z.discriminatedUnion("op", [
    z.strictObject({
      ...envelope,
      op: z.literal("submit"),
      text: z.string().min(1).max(32000),
      provider: z
        .string()
        .max(256)
        .regex(/^codex\/[a-zA-Z0-9._-]+$/),
      attachment: file,
      composer: ComposerOptionsSchema.optional(),
    }),
    z.strictObject({ ...envelope, op: z.literal("read") }),
  ]),
  output: z.strictObject({
    clientMessageId: z.string().uuid(),
    status: z.enum(["pending", "done", "rejected", "unknown"]),
    answer: z.string().min(1).max(128000).optional(),
    error: z.string().max(200).optional(),
  }),
});
export type PrivateInput = z.infer<typeof privateQuestionRpc.input>;
export type PrivateResult = z.infer<typeof privateQuestionRpc.output>;
