/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { PcapBuffer } from "./pcap-buffer";

const globalHeader = (littleEndian = true) => {
  const header = Buffer.alloc(24);

  if (littleEndian) {
    header.writeUInt32LE(0xa1b2c3d4, 0);
  } else {
    header.writeUInt32BE(0xa1b2c3d4, 0);
  }

  return header;
};

const record = (payload: string, littleEndian = true) => {
  const header = Buffer.alloc(16);
  const data = Buffer.from(payload);

  if (littleEndian) {
    header.writeUInt32LE(data.length, 8);
    header.writeUInt32LE(data.length, 12);
  } else {
    header.writeUInt32BE(data.length, 8);
    header.writeUInt32BE(data.length, 12);
  }

  return Buffer.concat([header, data]);
};

describe("pcap buffer", () => {
  it("keeps whole packets, however the stream is split", () => {
    const stream = Buffer.concat([globalHeader(), record("one"), record("two")]);
    const buffer = new PcapBuffer();

    for (let at = 0; at < stream.length; at += 7) {
      buffer.write(stream.subarray(at, at + 7));
    }

    expect(buffer.packetCount).toBe(2);
    expect(buffer.toBuffer()).toEqual(stream);
  });

  it("leaves out a packet that has not fully arrived", () => {
    const buffer = new PcapBuffer();

    buffer.write(Buffer.concat([globalHeader(), record("one"), record("two").subarray(0, 18)]));

    expect(buffer.toBuffer()).toEqual(Buffer.concat([globalHeader(), record("one")]));
  });

  it("reads big-endian pcap", () => {
    const stream = Buffer.concat([globalHeader(false), record("one", false)]);
    const buffer = new PcapBuffer();

    buffer.write(stream);

    expect(buffer.toBuffer()).toEqual(stream);
  });

  it("drops the oldest packets beyond its size, always keeping the latest", () => {
    const buffer = new PcapBuffer(40);

    buffer.write(Buffer.concat([globalHeader(), record("aaaa"), record("bbbb"), record("cccc")]));

    expect(buffer.toBuffer()).toEqual(Buffer.concat([globalHeader(), record("bbbb"), record("cccc")]));

    buffer.write(record("x".repeat(100)));

    expect(buffer.toBuffer()).toEqual(Buffer.concat([globalHeader(), record("x".repeat(100))]));
  });

  it("has nothing to export before the first packet, or after clear", () => {
    const buffer = new PcapBuffer();

    buffer.write(globalHeader());
    expect(buffer.toBuffer()).toBeUndefined();

    buffer.write(record("one"));
    buffer.clear();
    expect(buffer.toBuffer()).toBeUndefined();

    buffer.write(record("two"));
    expect(buffer.toBuffer()).toEqual(Buffer.concat([globalHeader(), record("two")]));
  });

  it("keeps nothing of a stream that is not pcap", () => {
    const buffer = new PcapBuffer();

    buffer.write(Buffer.from("this is not a pcap file at all"));
    buffer.write(record("one"));

    expect(buffer.toBuffer()).toBeUndefined();
  });
});
