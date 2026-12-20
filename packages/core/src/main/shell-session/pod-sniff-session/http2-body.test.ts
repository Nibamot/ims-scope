/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { decodeGrpc, decodeProtobuf, decompress, Http2BodyBuffer, hexByteLength, http2Body } from "./http2-body";

const hex = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("hex");
const colons = (bytes: Uint8Array | string) => hex(bytes).replace(/(..)(?!$)/g, "$1:");

const bufferOf = (bytes: Uint8Array | string, maxBytes = 1024) => {
  const buffer = new Http2BodyBuffer(maxBytes);

  buffer.append(colons(bytes));
  buffer.end();

  return buffer;
};

/** gRPC's framing: a compressed flag and a length before each message. */
const grpcFrame = (message: Uint8Array, compressed = false) => {
  const head = Buffer.alloc(5);

  head[0] = compressed ? 1 : 0;
  head.writeUInt32BE(message.length, 1);

  return Buffer.concat([head, message]);
};

describe("hexByteLength", () => {
  it("counts bytes with or without colons", () => {
    expect(hexByteLength("0a:0b:0c")).toBe(3);
    expect(hexByteLength("0a0b0c")).toBe(3);
  });
});

describe("decompress", () => {
  const json = JSON.stringify({ items: Array.from({ length: 50 }, (_, index) => index) });

  it("undoes gzip and deflate (either format), and leaves brotli", () => {
    expect(decompress(gzipSync(json), "gzip", 4096)?.bytes.toString()).toBe(json);
    expect(decompress(deflateSync(json), "deflate", 4096)?.bytes.toString()).toBe(json);
    expect(decompress(deflateRawSync(json), "deflate", 4096)?.bytes.toString()).toBe(json);
    expect(decompress(brotliCompressSync(json), "br", 4096)).toBeUndefined();
  });

  it("gives the start of a body that was cut short", () => {
    const text = "a line of text that repeats\n".repeat(2000);
    const compressed = gzipSync(text);
    const start = decompress(compressed.subarray(0, compressed.length / 2), "gzip", 100_000);

    expect(start?.cut).toBe(false);
    expect(start?.bytes.length).toBeGreaterThan(0);
    expect(text.startsWith(start?.bytes.toString() ?? "-")).toBe(true);
  });

  it("stops at maxBytes, however much more there is", () => {
    const text = "a line of text that repeats\n".repeat(20_000);
    const start = decompress(gzipSync(text), "gzip", 4096);

    expect(start?.cut).toBe(true);
    expect(start?.bytes.length).toBeGreaterThan(3000);
    expect(start?.bytes.length).toBeLessThanOrEqual(4096);
    expect(text.startsWith(start?.bytes.toString() ?? "-")).toBe(true);
  });

  it("returns nothing for bytes that are not what the encoding says", () => {
    expect(decompress(Buffer.from("plain"), "gzip", 4096)).toBeUndefined();
    expect(decompress(Buffer.from("plain"), "zstd", 4096)).toBeUndefined();
  });
});

describe("decodeProtobuf", () => {
  it("reads fields by number, as protoc --decode_raw does", () => {
    // 1: "alice", 2: 300, 3 { 1: 7 }, 4: fixed32, 5: fixed64, 6: bytes
    const message = Buffer.from([
      0x0a,
      0x05,
      ...Buffer.from("alice"),
      0x10,
      0xac,
      0x02,
      0x1a,
      0x02,
      0x08,
      0x07,
      0x25,
      0x01,
      0x00,
      0x00,
      0x00,
      0x29,
      0x02,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0x32,
      0x02,
      0xff,
      0x00,
    ]);

    expect(decodeProtobuf(message)).toEqual([
      '1: "alice"',
      "2: 300",
      "3 {",
      "  1: 7",
      "}",
      "4: 0x00000001",
      "5: 0x0000000000000002",
      "6: <ff 00>",
    ]);
  });

  it("reads varints past 2^53", () => {
    expect(decodeProtobuf(Buffer.from([0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]))).toEqual([
      "1: 18446744073709551615",
    ]);
  });

  it("refuses bytes that are not a message", () => {
    expect(decodeProtobuf(Buffer.from("hello"))).toBeUndefined();
    expect(decodeProtobuf(Buffer.from([0x0a, 0x09, 0x01]))).toBeUndefined();
  });
});

describe("decodeGrpc", () => {
  const message = Buffer.from([0x0a, 0x03, ...Buffer.from("bob")]);

  it("reads each message", () => {
    expect(decodeGrpc(Buffer.concat([grpcFrame(message), grpcFrame(Buffer.alloc(0))]), undefined, 4096)).toEqual({
      text: 'message 1, 5 bytes\n  1: "bob"\nmessage 2, 0 bytes: empty',
      messages: 2,
      truncated: false,
    });
  });

  it("decompresses messages by the grpc-encoding", () => {
    expect(decodeGrpc(grpcFrame(gzipSync(message), true), "gzip", 4096).text).toMatch(/, gzip\n {2}1: "bob"$/);
    expect(decodeGrpc(grpcFrame(gzipSync(message), true), undefined, 4096).text).toMatch(/could not be decompressed/);
  });

  it("shows the start of a message that was cut short", () => {
    const decoded = decodeGrpc(grpcFrame(message).subarray(0, 7), undefined, 4096);

    expect(decoded).toEqual({
      text: "message 1, 5 bytes, only its start was kept\n  0a 03",
      messages: 1,
      truncated: true,
    });
  });
});

describe("http2Body", () => {
  it("decompresses by the content encoding, and says so", () => {
    const text = "hello ".repeat(100);

    expect(http2Body(bufferOf(deflateSync(text)), [["content-encoding", "deflate"]], 4096)).toMatchObject({
      text,
      size: 600,
      compressedSize: deflateSync(text).length,
      decodedFrom: "deflate",
      binary: false,
      truncated: false,
    });
  });

  it("leaves brotli bodies compressed, and says so", () => {
    const compressed = brotliCompressSync("hello ".repeat(100));

    expect(http2Body(bufferOf(compressed), [["content-encoding", "br"]], 4096)).toEqual({
      size: compressed.length,
      truncated: false,
      binary: true,
      compressedWith: "br",
    });
  });

  it("reports the compressed size when only the start was kept", () => {
    const compressed = gzipSync("a line of text that repeats\n".repeat(2000));
    const buffer = new Http2BodyBuffer(64);

    buffer.append(hex(compressed));

    expect(http2Body(buffer, [["content-encoding", "gzip"]], 64)).toMatchObject({
      size: compressed.length,
      compressedSize: compressed.length,
      truncated: true,
      partial: true,
    });
  });

  it("shows binary bodies by their size only", () => {
    expect(http2Body(bufferOf(Buffer.from([0x89, 0x50, 0x00, 0x47])), [], 4096)).toEqual({
      size: 4,
      truncated: false,
      binary: true,
    });
  });

  it("reads gRPC bodies by their content type", () => {
    const body = http2Body(
      bufferOf(grpcFrame(Buffer.from([0x08, 0x01]))),
      [["content-type", "application/grpc+proto"]],
      4096,
    );

    expect(body).toMatchObject({ grpcMessages: 1, text: "message 1, 2 bytes\n  1: 1" });
  });

  it("marks a body with gaps as partial even once ended", () => {
    const buffer = bufferOf("abc");

    buffer.markGaps();

    expect(http2Body(buffer, [], 4096)).toMatchObject({ text: "abc", partial: true });
  });
});
