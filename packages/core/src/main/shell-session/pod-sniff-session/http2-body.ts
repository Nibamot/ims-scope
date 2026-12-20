/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { constants, gunzipSync, inflateRawSync, inflateSync } from "node:zlib";

import type { TrafficBody, TrafficHeader } from "../../../common/terminal/pod-traffic";

/**
 * The bytes of an HTTP/2 body seen so far, in one direction of one stream.
 * Only the first `maxBytes` are kept; `size` counts all of them.
 */
export class Http2BodyBuffer {
  protected readonly chunks: Buffer[] = [];
  protected kept = 0;
  size = 0;
  ended = false;
  /** Some of its bytes were not seen, or could not be told apart from another stream's. */
  gaps = false;
  /**
   * Whether what it shows changed since {@link takeChanged}, beyond its size:
   * once the first `maxBytes` are kept, more bytes only count.
   */
  protected changed = false;

  constructor(protected readonly maxBytes: number) {}

  append(hex: string) {
    this.size += hexByteLength(hex);
    this.keep(hex);
  }

  /** tshark put the whole body together itself: it replaces what was seen. */
  replace(hex: string, size: number) {
    this.chunks.length = 0;
    this.kept = 0;
    this.size = size;
    this.changed = true;
    this.keep(hex);
  }

  end() {
    this.ended = true;
    this.changed = true;
  }

  markGaps() {
    this.changed ||= !this.gaps;
    this.gaps = true;
  }

  takeChanged() {
    const changed = this.changed;

    this.changed = false;

    return changed;
  }

  get bytes(): Buffer {
    return Buffer.concat(this.chunks);
  }

  /** Whether the start of the body is all that was kept. */
  get truncated() {
    return this.size > this.kept;
  }

  protected keep(hex: string) {
    const room = this.maxBytes - this.kept;

    if (room <= 0) {
      return;
    }

    const digits = hex.replaceAll(":", "");
    const bytes = Buffer.from(digits.slice(0, room * 2), "hex");

    this.chunks.push(bytes);
    this.kept += bytes.length;
    this.changed ||= bytes.length > 0;
  }
}

/** The bytes in tshark's hex dump, with or without colons between them. */
export function hexByteLength(hex: string): number {
  return hex.includes(":") ? (hex.length + 1) / 3 : hex.length / 2;
}

const header = (headers: TrafficHeader[] | undefined, name: string) =>
  headers?.find(([key]) => key.toLowerCase() === name)?.[1]?.trim();

export interface Decompressed {
  bytes: Buffer;
  /** Only the start of what the bytes hold: the rest would pass `maxBytes`. */
  cut: boolean;
}

/**
 * A compressed body undone, as far as its bytes go: a body cut short still
 * gives its start. At most `maxBytes` come out, as a few bytes can expand to
 * any size. Returns undefined when it is not what its header says.
 */
export function decompress(bytes: Buffer, encoding: string, maxBytes: number): Decompressed | undefined {
  const inflate = inflaterOf(encoding, maxBytes);

  if (!inflate) {
    return undefined;
  }

  try {
    return { bytes: inflate(bytes), cut: false };
  } catch (error) {
    if ((error as { code?: string }).code !== "ERR_BUFFER_TOO_LARGE") {
      return undefined;
    }
  }

  // Too much comes out: find the longest start of the input that fits.
  let fits = 0;
  let tooLarge = bytes.length;
  let best: Buffer = Buffer.alloc(0);

  while (tooLarge - fits > 1) {
    const middle = Math.floor((fits + tooLarge) / 2);

    try {
      best = inflate(bytes.subarray(0, middle));
      fits = middle;
    } catch (error) {
      if ((error as { code?: string }).code !== "ERR_BUFFER_TOO_LARGE") {
        return undefined;
      }

      tooLarge = middle;
    }
  }

  return { bytes: best, cut: true };
}

function inflaterOf(encoding: string, maxBytes: number): ((bytes: Buffer) => Buffer) | undefined {
  // Flushing rather than finishing gives what there is of a body cut short.
  const options = { maxOutputLength: maxBytes, finishFlush: constants.Z_SYNC_FLUSH };

  switch (encoding) {
    case "gzip":
    case "x-gzip":
      return (bytes) => gunzipSync(bytes, options);
    case "deflate":
      // Meant to be zlib's format, but some servers send it raw.
      return (bytes) => {
        try {
          return inflateSync(bytes, options);
        } catch (error) {
          if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") {
            throw error;
          }

          return inflateRawSync(bytes, options);
        }
      };
    default:
      return undefined;
  }
}

/**
 * The content encodings the app undoes. Brotli ("br") is left to Wireshark: it
 * is rare between pods, and not worth running a decoder on captured traffic
 * for while the one built into Electron has CVE-2026-111497 open against it.
 */
export const decompressibleEncodings = new Set(["gzip", "x-gzip", "deflate"]);

const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * `bytes` as text: UTF-8 without NULs. A body cut short may end in the middle
 * of a character, which does not make it binary.
 */
export function decodeText(bytes: Uint8Array, truncated: boolean): string | undefined {
  if (bytes.includes(0)) {
    return undefined;
  }

  for (let trim = 0; trim <= (truncated ? 3 : 0) && trim <= bytes.length; trim++) {
    try {
      return utf8.decode(bytes.subarray(0, bytes.length - trim));
    } catch {
      // try again without the last byte, which may begin a cut-off character
    }
  }

  return undefined;
}

/**
 * What the Traffic tab shows of an HTTP/2 body: undone when compressed, and
 * gRPC's messages read field by field.
 */
export function http2Body(
  buffer: Http2BodyBuffer,
  headers: TrafficHeader[] | undefined,
  maxBytes: number,
): TrafficBody | undefined {
  if (buffer.size === 0) {
    return undefined;
  }

  const partial = !buffer.ended || buffer.gaps ? { partial: true } : {};
  const contentType = header(headers, "content-type")?.toLowerCase() ?? "";

  if (/^application\/grpc(\+proto)?(;|$)/.test(contentType)) {
    const grpc = decodeGrpc(buffer.bytes, header(headers, "grpc-encoding")?.toLowerCase(), maxBytes);

    return {
      text: grpc.text,
      size: buffer.size,
      truncated: buffer.truncated || grpc.truncated,
      binary: false,
      grpcMessages: grpc.messages,
      ...partial,
    };
  }

  const encoding = header(headers, "content-encoding")?.toLowerCase();
  let bytes = buffer.bytes;
  let decodedFrom: string | undefined;
  let compressedSize = 0;
  let size = buffer.size;
  let truncated = buffer.truncated;

  if (encoding && decompressibleEncodings.has(encoding)) {
    const decompressed = decompress(bytes, encoding, maxBytes);

    if (decompressed) {
      decodedFrom = encoding;
      truncated = truncated || decompressed.cut;
      // The size after decompression is known only when all of it was kept,
      // and was not cut to maxBytes itself.
      size = truncated ? buffer.size : decompressed.bytes.length;
      compressedSize = buffer.size;
      bytes = decompressed.bytes;
    }
  }

  if (encoding && encoding !== "identity" && !decodedFrom) {
    // Left as sent: what it holds is not shown.
    return { size, truncated, binary: true, compressedWith: encoding, ...partial };
  }

  const text = decodeText(bytes, truncated);
  const decoded = decodedFrom ? { decodedFrom, compressedSize } : {};

  return text === undefined
    ? { size, truncated, binary: true, ...decoded, ...partial }
    : { text, size, truncated, binary: false, ...decoded, ...partial };
}

export interface DecodedGrpc {
  text: string;
  messages: number;
  truncated: boolean;
}

/**
 * gRPC's length-prefixed messages, each read as protobuf without its .proto:
 * fields are shown by number, as `protoc --decode_raw` does.
 */
export function decodeGrpc(bytes: Buffer, encoding: string | undefined, maxBytes: number): DecodedGrpc {
  const lines: string[] = [];
  let offset = 0;
  let messages = 0;
  let truncated = false;

  while (offset + 5 <= bytes.length) {
    const compressed = bytes[offset] === 1;
    const length = bytes.readUInt32BE(offset + 1);
    const start = offset + 5;
    const message = bytes.subarray(start, start + length);

    messages++;
    offset = start + length;

    const cut = message.length < length;
    const heading = `message ${messages}, ${length} bytes${compressed ? `, ${encoding ?? "compressed"}` : ""}`;

    if (cut) {
      truncated = true;
    }

    const decompressed = compressed && encoding ? decompress(message, encoding, maxBytes) : undefined;
    const body = compressed ? decompressed?.bytes : message;

    if (decompressed?.cut) {
      truncated = true;
    }

    if (!body) {
      lines.push(`${heading}: could not be decompressed`);
      continue;
    }

    const fields = cut ? undefined : decodeProtobuf(body);

    if (fields) {
      lines.push(fields.length === 0 ? `${heading}: empty` : `${heading}`, ...fields.map((line) => `  ${line}`));
    } else {
      lines.push(`${heading}${cut ? ", only its start was kept" : ", not protobuf"}`, `  ${hexDump(body)}`);
    }

    if (lines.join("\n").length > maxBytes) {
      truncated = true;
      break;
    }
  }

  if (offset < bytes.length && !truncated) {
    // The start of a message whose rest was not kept, or not seen yet.
    truncated = true;
  }

  const text = lines.join("\n");

  return { text: text.length > maxBytes ? text.slice(0, maxBytes) : text, messages, truncated };
}

const maxHexDumpBytes = 64;

function hexDump(bytes: Uint8Array): string {
  const shown = [...bytes.subarray(0, maxHexDumpBytes)].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");

  return bytes.length > maxHexDumpBytes ? `${shown} …` : shown;
}

const maxProtobufDepth = 16;

/**
 * Reads a protobuf message without its schema. Returns its fields as lines, or
 * undefined when the bytes are not a well-formed message.
 */
export function decodeProtobuf(bytes: Uint8Array, depth = 0): string[] | undefined {
  const lines: string[] = [];
  const reader = new ProtobufReader(bytes);

  while (!reader.done) {
    const tag = reader.varint();

    if (tag === undefined) {
      return undefined;
    }

    const fieldNumber = tag >> 3n;
    const wireType = Number(tag & 7n);

    if (fieldNumber === 0n || fieldNumber > 536_870_911n) {
      return undefined;
    }

    switch (wireType) {
      case 0: {
        const value = reader.varint();

        if (value === undefined) {
          return undefined;
        }

        lines.push(`${fieldNumber}: ${value}`);
        break;
      }
      case 1: {
        const value = reader.bytes(8);

        if (!value) {
          return undefined;
        }

        lines.push(`${fieldNumber}: 0x${Buffer.from(value).reverse().toString("hex")}`);
        break;
      }
      case 5: {
        const value = reader.bytes(4);

        if (!value) {
          return undefined;
        }

        lines.push(`${fieldNumber}: 0x${Buffer.from(value).reverse().toString("hex")}`);
        break;
      }
      case 2: {
        const length = reader.varint();
        const value = length === undefined || length > BigInt(bytes.length) ? undefined : reader.bytes(Number(length));

        if (!value) {
          return undefined;
        }

        lines.push(...lengthDelimited(fieldNumber, value, depth));
        break;
      }
      default:
        // Groups (3 and 4) are long deprecated; anything else is not protobuf.
        return undefined;
    }
  }

  return lines;
}

/** Text that reads as such: printable, with no control characters but whitespace. */
const isReadable = (text: string) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text);

function lengthDelimited(fieldNumber: bigint, value: Uint8Array, depth: number): string[] {
  if (value.length === 0) {
    return [`${fieldNumber}: ""`];
  }

  const text = decodeText(value, false);

  if (text !== undefined && isReadable(text)) {
    return [`${fieldNumber}: ${JSON.stringify(text)}`];
  }

  const nested = depth < maxProtobufDepth ? decodeProtobuf(value, depth + 1) : undefined;

  if (nested && nested.length > 0) {
    return [`${fieldNumber} {`, ...nested.map((line) => `  ${line}`), "}"];
  }

  return [`${fieldNumber}: <${hexDump(value)}>`];
}

class ProtobufReader {
  protected offset = 0;

  constructor(protected readonly buffer: Uint8Array) {}

  get done() {
    return this.offset >= this.buffer.length;
  }

  varint(): bigint | undefined {
    let value = 0n;

    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (this.offset >= this.buffer.length) {
        return undefined;
      }

      const byte = this.buffer[this.offset++];

      value |= BigInt(byte & 0x7f) << shift;

      if ((byte & 0x80) === 0) {
        return value;
      }
    }

    return undefined;
  }

  bytes(length: number): Uint8Array | undefined {
    if (this.offset + length > this.buffer.length) {
      return undefined;
    }

    const value = this.buffer.subarray(this.offset, this.offset + length);

    this.offset += length;

    return value;
  }
}
