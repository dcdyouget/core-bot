import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const limitSeconds = 15;
export const maxSamples = 16000 * limitSeconds;
export const dictationRpc = defineRpc({
  name: "core-bot.dictation",
  input: z.strictObject({
    hostId: z.string().min(1).max(256),
    id: z.string().uuid(),
    created: z.number().int(),
    audio: z.string().min(4).max(Math.ceil(maxSamples * 2 / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
  output: z.strictObject({ text: z.string().trim().min(1).max(8000) }),
});
