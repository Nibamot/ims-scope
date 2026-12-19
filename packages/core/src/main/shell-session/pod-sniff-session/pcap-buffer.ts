/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

/** The most packet bytes a capture keeps for export: older packets go first. */
export const maxPcapBufferBytes = 64 * 1024 * 1024;

const globalHeaderLength = 24;
const recordHeaderLength = 16;
/** No record is larger than tcpdump's largest snapshot length, with room to spare. */
const maxRecordLength = 1024 * 1024;

/**
 * The latest packets of a pcap stream, such as tcpdump's `-w -`, kept whole so
 * that they can be saved or opened in Wireshark at any time as a valid pcap.
 */
export class PcapBuffer {
  protected globalHeader?: Buffer;
  protected littleEndian = true;
  protected pending: Buffer = Buffer.alloc(0);
  protected records: Buffer[] = [];
  /** Where the records start: dropped ones before it are cleared now and then. */
  protected head = 0;
  protected bytes = 0;
  /** Set when the stream turned out not to be pcap: nothing more is kept. */
  protected broken = false;

  constructor(protected readonly maxBytes = maxPcapBufferBytes) {}

  get packetCount() {
    return this.records.length - this.head;
  }

  get isEmpty() {
    return this.packetCount === 0;
  }

  write(chunk: Buffer) {
    if (this.broken) {
      return;
    }

    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);

    if (!this.globalHeader) {
      if (this.pending.length < globalHeaderLength) {
        return;
      }

      const magic = this.pending.readUInt32LE(0);

      // microsecond or nanosecond pcap, in either byte order
      if (magic === 0xa1b2c3d4 || magic === 0xa1b23c4d) {
        this.littleEndian = true;
      } else if (magic === 0xd4c3b2a1 || magic === 0x4d3cb2a1) {
        this.littleEndian = false;
      } else {
        this.break();

        return;
      }

      this.globalHeader = Buffer.from(this.pending.subarray(0, globalHeaderLength));
      this.pending = this.pending.subarray(globalHeaderLength);
    }

    while (this.pending.length >= recordHeaderLength) {
      const length = this.littleEndian ? this.pending.readUInt32LE(8) : this.pending.readUInt32BE(8);

      if (length > maxRecordLength) {
        this.break();

        return;
      }

      const total = recordHeaderLength + length;

      if (this.pending.length < total) {
        break;
      }

      // A copy: the stream's chunk may be much larger than this one record.
      this.add(Buffer.from(this.pending.subarray(0, total)));
      this.pending = this.pending.subarray(total);
    }
  }

  /** The packets kept, as one pcap file; `undefined` while there are none. */
  toBuffer(): Buffer | undefined {
    if (!this.globalHeader || this.isEmpty) {
      return undefined;
    }

    return Buffer.concat([this.globalHeader, ...this.records.slice(this.head)]);
  }

  clear() {
    this.records = [];
    this.head = 0;
    this.bytes = 0;
  }

  protected add(record: Buffer) {
    this.records.push(record);
    this.bytes += record.length;

    while (this.bytes > this.maxBytes && this.packetCount > 1) {
      this.bytes -= this.records[this.head].length;
      this.head++;
    }

    if (this.head > 1024 && this.head * 2 > this.records.length) {
      this.records = this.records.slice(this.head);
      this.head = 0;
    }
  }

  protected break() {
    this.broken = true;
    this.pending = Buffer.alloc(0);
    this.clear();
  }
}
