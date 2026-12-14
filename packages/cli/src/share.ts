import { deflateRawSync, inflateRawSync } from "node:zlib";
import { ShareDecodeError, type Codec } from "@camasuvi/readability-lab-core";
import { UsageError } from "./errors.js";

/** Node zlib deflate-raw codec so CLI works on Node >=20 without relying on CompressionStream("deflate-raw"). */
export function nodeZlibCodec(): Codec {
  return {
    async deflate(bytes: Uint8Array): Promise<Uint8Array> {
      return new Uint8Array(deflateRawSync(bytes, { level: 9 }));
    },
    async inflate(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
      try {
        return new Uint8Array(inflateRawSync(bytes, { maxOutputLength: maxBytes }));
      } catch (e) {
        const err = e as { code?: string };
        if (err?.code === "ERR_BUFFER_TOO_LARGE") {
          throw new ShareDecodeError("too-large", `Decompressed summary exceeded ${maxBytes} bytes.`);
        }
        throw new ShareDecodeError("inflate", "Share payload could not be decompressed.");
      }
    },
  };
}

export function validateShareBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UsageError(`Invalid --base-url "${raw}". Use an https:// URL (or http://localhost for local testing).`);
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol === "https:" || (u.protocol === "http:" && local)) {
    u.hash = "";
    return u.toString();
  }
  throw new UsageError(`Refusing --base-url "${raw}": only https:// URLs (or http://localhost) are allowed.`);
}
