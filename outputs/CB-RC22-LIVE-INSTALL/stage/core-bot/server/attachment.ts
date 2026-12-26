import { crc32, inflateSync } from "node:zlib";
import {
  maxImageBytes,
  maxSide,
  maxTextBytes,
  safeQuestionText,
  type LocalAttachment,
} from "../shared/attachments";

// The browser decodes a single frame and exports the exact preview as PNG.
// Only accept a narrow, metadata-free subset, including from a forged RPC.
export function validAttachment(file: LocalAttachment) {
  if (file.kind === "text")
    return Buffer.byteLength(file.text) <= maxTextBytes && safeQuestionText(file.text);
  try {
    const b = Buffer.from(file.data, "base64");
    if (
      b.length > maxImageBytes ||
      b.toString("base64") !== file.data ||
      b.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    )
      return false;
    let stride = 0,
      height = 0;
    const compressed: Buffer[] = [];
    for (let at = 8; at + 12 <= b.length; ) {
      const length = b.readUInt32BE(at);
      const next = at + 12 + length;
      if (next > b.length || crc32(b.subarray(at + 4, next - 4)) !== b.readUInt32BE(next - 4)) return false;
      const kind = b.toString("latin1", at + 4, at + 8);
      const chunk = b.subarray(at + 8, next - 4);
      if (at === 8) {
        if (
          kind !== "IHDR" ||
          length !== 13 ||
          chunk[8] !== 8 ||
          ![2, 6].includes(chunk[9]) ||
          chunk[10] ||
          chunk[11] ||
          chunk[12]
        )
          return false;
        const width = chunk.readUInt32BE(0);
        height = chunk.readUInt32BE(4);
        if (!width || !height || width > maxSide || height > maxSide) return false;
        stride = width * (chunk[9] === 6 ? 4 : 3) + 1;
      } else if (kind === "IDAT") compressed.push(chunk);
      else if (kind === "IEND") {
        if (length || next !== b.length || !compressed.length) return false;
        const packed = Buffer.concat(compressed);
        const result = inflateSync(packed, { maxOutputLength: stride * height, info: true }) as unknown as {
          buffer: Buffer;
          engine: { bytesWritten: number };
        };
        if (result.buffer.length !== stride * height || result.engine.bytesWritten !== packed.length)
          return false;
        for (let i = 0; i < height; i++) if (result.buffer[i * stride] > 4) return false;
        return true;
      } else if (
        !(kind === "sRGB" && length === 1 && chunk[0] < 4 && !compressed.length) &&
        !(kind === "pHYs" && length === 9 && chunk[8] <= 1 && !compressed.length)
      )
        return false;
      at = next;
    }
  } catch {
    return false;
  }
  return false;
}
