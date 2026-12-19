/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { maxTrafficBodyBytes, maxTrafficEntries } from "../../../common/terminal/pod-traffic";

import type {
  TrafficBody,
  TrafficEndpoint,
  TrafficEntry,
  TrafficHeader,
  TrafficUpdate,
} from "../../../common/terminal/pod-traffic";

/**
 * The fields tshark prints for each packet the Traffic tab cares about. In its
 * "ek" output a field's dots become underscores, and every value is a list.
 */
export const tsharkFields = [
  "frame.number",
  "frame.time_epoch",
  "ip.src",
  "ip.dst",
  "ipv6.src",
  "ipv6.dst",
  "tcp.srcport",
  "tcp.dstport",
  "tcp.stream",
  "udp.srcport",
  "udp.dstport",
  "http.request.method",
  "http.request.uri",
  "http.host",
  "http.request.line",
  "http.response.code",
  "http.response.phrase",
  "http.response.line",
  "http.request_in",
  "http.time",
  "http.file_data",
  "http2.type",
  "http2.streamid",
  "http2.header.count",
  "http2.header.name",
  "http2.header.value",
  "dns.flags.response",
  "dns.qry.name",
  "dns.qry.type",
  "dns.flags.rcode",
  "dns.response_to",
  "dns.time",
  "dns.a",
  "dns.aaaa",
  "dns.cname",
  "tls.handshake.type",
  "tls.handshake.extensions_server_name",
] as const;

/**
 * Only the packets that start or answer an exchange: HTTP/1 messages, HTTP/2
 * HEADERS frames, DNS, and TLS client hellos.
 */
export const tsharkDisplayFilter = "http.request || http.response || http2.type == 1 || dns || tls.handshake.type == 1";

/**
 * tshark keeps state for every packet it has seen; it forgets all of it after
 * this many, so that a long capture does not grow without bound. Requests
 * awaiting an answer across a reset are not paired, and HTTP/2 connections
 * open across it can no longer be decoded.
 */
export const tsharkSessionResetPackets = 500_000;

/**
 * tshark's arguments: read pcap from stdin, print one JSON line per matching
 * packet as soon as it is decoded, and resolve no names.
 */
export function buildTsharkArgs(): string[] {
  return [
    "-i",
    "-",
    "-l",
    "-Q",
    "-n",
    "-M",
    String(tsharkSessionResetPackets),
    "-T",
    "ek",
    "-Y",
    tsharkDisplayFilter,
    ...tsharkFields.flatMap((field) => ["-e", field]),
  ];
}

type Layers = Partial<Record<string, string[]>>;

const dnsTypes: Partial<Record<string, string>> = {
  "1": "A",
  "2": "NS",
  "5": "CNAME",
  "6": "SOA",
  "12": "PTR",
  "15": "MX",
  "16": "TXT",
  "28": "AAAA",
  "33": "SRV",
  "64": "SVCB",
  "65": "HTTPS",
  "255": "ANY",
};

const dnsRcodes: Partial<Record<string, string>> = {
  "0": "NOERROR",
  "1": "FORMERR",
  "2": "SERVFAIL",
  "3": "NXDOMAIN",
  "4": "NOTIMP",
  "5": "REFUSED",
};

const field = (name: string) => name.replaceAll(".", "_");
const all = (layers: Layers, name: string): string[] => layers[field(name)] ?? [];
const first = (layers: Layers, name: string): string | undefined => all(layers, name)[0];
const isTrue = (value: string | undefined) => value === "1" || value?.toLowerCase() === "true";

const toNumber = (value: string | undefined): number | undefined => {
  if (value === undefined || value === "") {
    return undefined;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : undefined;
};

const seconds = (value: string | undefined) => {
  const number = toNumber(value);

  return number === undefined ? undefined : number * 1000;
};

/**
 * Parses tshark's "Name: value\r\n" header lines.
 */
export function parseHeaderLines(lines: string[]): TrafficHeader[] {
  return lines.flatMap((line): TrafficHeader[] => {
    const text = line.replace(/\r?\n$/, "");
    const colon = text.indexOf(":");

    return colon > 0 ? [[text.slice(0, colon).trim(), text.slice(colon + 1).trim()]] : [];
  });
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Whether `bytes` is text: UTF-8 without NULs. A body cut short may end in the
 * middle of a character, which does not make it binary.
 */
function decodeText(bytes: Uint8Array, truncated: boolean): string | undefined {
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
 * A body from tshark's hex dump of it, cut to `maxBytes`.
 */
export function decodeBody(hex: string | undefined, maxBytes = maxTrafficBodyBytes): TrafficBody | undefined {
  if (!hex) {
    return undefined;
  }

  const digits = hex.replaceAll(":", "");
  const size = Math.floor(digits.length / 2);
  const truncated = size > maxBytes;
  const bytes = Buffer.from(digits.slice(0, Math.min(size, maxBytes) * 2), "hex");
  const text = decodeText(bytes, truncated);

  return text === undefined ? { size, truncated, binary: true } : { text, size, truncated, binary: false };
}

export interface TrafficDecoderOptions {
  maxEntries?: number;
  maxBodyBytes?: number;
}

/**
 * Turns tshark's packets into exchanges: a request and its response become
 * one entry, as do a DNS query and its answer.
 */
export class TrafficDecoder {
  protected nextId = 1;
  /** By id, so oldest first. */
  protected readonly entries = new Map<number, TrafficEntry>();
  /** What a later packet can find an entry by, such as the frame of its request. */
  protected readonly keys = new Map<string, number>();
  protected readonly keysOf = new Map<number, string[]>();
  protected readonly changed = new Set<number>();
  protected lastFrame = 0;
  protected droppedCount = 0;
  protected readonly maxEntries: number;
  protected readonly maxBodyBytes: number;

  constructor(options: TrafficDecoderOptions = {}) {
    this.maxEntries = options.maxEntries ?? maxTrafficEntries;
    this.maxBodyBytes = options.maxBodyBytes ?? maxTrafficBodyBytes;
  }

  get size() {
    return this.entries.size;
  }

  get dropped() {
    return this.droppedCount;
  }

  /**
   * Handles one line of tshark's output. Lines that are not a packet (the
   * index lines of the "ek" format, say) are ignored.
   */
  handleLine(line: string) {
    if (!line.startsWith('{"timestamp"')) {
      return;
    }

    let layers: Layers;

    try {
      layers = (JSON.parse(line) as { layers?: Layers }).layers ?? {};
    } catch {
      return;
    }

    this.handlePacket(layers);
  }

  /** The entries added or changed since the last call. */
  takeChanges(): TrafficUpdate {
    const entries = [...this.changed].flatMap((id) => {
      const entry = this.entries.get(id);

      return entry ? [entry] : [];
    });

    this.changed.clear();

    return { entries, dropped: this.droppedCount };
  }

  /** Everything there is, for a tab that has just connected. */
  snapshot(): TrafficUpdate {
    this.changed.clear();

    return { reset: true, entries: [...this.entries.values()], dropped: this.droppedCount };
  }

  clear() {
    this.entries.clear();
    this.keys.clear();
    this.keysOf.clear();
    this.changed.clear();
    this.droppedCount = 0;
  }

  protected handlePacket(layers: Layers) {
    const frame = toNumber(first(layers, "frame.number")) ?? 0;

    // tshark started over (see tsharkSessionResetPackets): the frames that
    // requests were remembered by mean something else now.
    if (frame <= this.lastFrame) {
      this.keys.clear();
      this.keysOf.clear();
    }

    this.lastFrame = frame;

    const time = seconds(first(layers, "frame.time_epoch")) ?? Date.now();
    const tcp = first(layers, "tcp.srcport") !== undefined;
    const src: TrafficEndpoint = {
      ip: first(layers, "ip.src") ?? first(layers, "ipv6.src") ?? "",
      port: toNumber(first(layers, tcp ? "tcp.srcport" : "udp.srcport")) ?? 0,
    };
    const dst: TrafficEndpoint = {
      ip: first(layers, "ip.dst") ?? first(layers, "ipv6.dst") ?? "",
      port: toNumber(first(layers, tcp ? "tcp.dstport" : "udp.dstport")) ?? 0,
    };
    const packet: Packet = { layers, frame, time, src, dst, tcpStream: first(layers, "tcp.stream") };

    this.handleHttp1(packet);
    this.handleHttp2(packet);
    this.handleDns(packet);
    this.handleTls(packet);
  }

  protected handleHttp1({ layers, frame, time, src, dst }: Packet) {
    const methods = all(layers, "http.request.method");
    const codes = all(layers, "http.response.code");
    const uris = all(layers, "http.request.uri");
    const hosts = all(layers, "http.host");
    const bodies = all(layers, "http.file_data");
    // Headers and a body belong to a message only when the packet holds just
    // the one: several pipelined messages share a single list of each.
    const single = methods.length + codes.length === 1;

    methods.forEach((method, index) => {
      this.add(
        {
          protocol: "HTTP/1",
          time,
          client: src,
          server: dst,
          method,
          path: uris[index],
          host: hosts.length === methods.length ? hosts[index] : undefined,
          ...(single
            ? {
                requestHeaders: parseHeaderLines(all(layers, "http.request.line")),
                requestBody: decodeBody(bodies[0], this.maxBodyBytes),
              }
            : {}),
        },
        [`frame:${frame}`],
      );
    });

    const phrases = all(layers, "http.response.phrase");
    const requestFrames = all(layers, "http.request_in");
    const times = all(layers, "http.time");

    codes.forEach((code, index) => {
      const response: Partial<TrafficEntry> = {
        status: toNumber(code),
        statusText: phrases.length === codes.length ? phrases[index] : undefined,
        durationMs: times.length === codes.length ? seconds(times[index]) : undefined,
        ...(single
          ? {
              responseHeaders: parseHeaderLines(all(layers, "http.response.line")),
              responseBody: decodeBody(bodies[0], this.maxBodyBytes),
            }
          : {}),
      };
      const requestFrame = requestFrames.length === codes.length ? requestFrames[index] : undefined;
      const request = requestFrame === undefined ? undefined : this.find(`frame:${requestFrame}`);

      if (request && request.status === undefined) {
        this.update(request, response);
      } else {
        // The request was before the capture, or forgotten.
        this.add({
          protocol: "HTTP/1",
          time,
          client: dst,
          server: src,
          path: methods.length === 0 && uris.length === codes.length ? uris[index] : undefined,
          ...response,
        });
      }
    });
  }

  protected handleHttp2({ layers, time, src, dst, tcpStream }: Packet) {
    const types = all(layers, "http2.type");
    const streams = all(layers, "http2.streamid");
    const counts = all(layers, "http2.header.count").map(Number);
    const names = all(layers, "http2.header.name");
    const values = all(layers, "http2.header.value");
    const headerFrames = types.flatMap((type, index) => (type === "1" ? [streams[index]] : []));
    const total = counts.reduce((sum, count) => sum + count, 0);

    // The header lists of all HEADERS frames in the packet are run together:
    // they can only be split by the frames' counts when every count is there.
    if (
      headerFrames.length === 0 ||
      types.length !== streams.length ||
      headerFrames.length !== counts.length ||
      names.length !== total ||
      values.length !== total
    ) {
      return;
    }

    let offset = 0;

    headerFrames.forEach((stream, index) => {
      const headers = names
        .slice(offset, offset + counts[index])
        .map((name, at): TrafficHeader => [name, values[offset + at]]);

      offset += counts[index];

      const header = (name: string) => headers.find(([key]) => key === name)?.[1];
      const key = `h2:${tcpStream}:${stream}`;
      const method = header(":method");
      const status = header(":status");

      if (method !== undefined) {
        this.add(
          {
            protocol: "HTTP/2",
            time,
            client: src,
            server: dst,
            method,
            path: header(":path"),
            host: header(":authority"),
            requestHeaders: headers,
          },
          [key],
        );

        return;
      }

      const request = this.find(key);

      if (status !== undefined) {
        const response: Partial<TrafficEntry> = { status: toNumber(status), responseHeaders: headers };

        if (!request) {
          this.add({ protocol: "HTTP/2", time, client: dst, server: src, ...response }, [key]);
        } else if (request.status === undefined || request.status < 200) {
          this.update(request, { ...response, durationMs: Math.max(0, time - request.time) });
        }
      } else if (request?.status !== undefined) {
        // Trailers, such as gRPC's status.
        this.update(request, { responseHeaders: [...(request.responseHeaders ?? []), ...headers] });
      }
    });
  }

  protected handleDns({ layers, frame, time, src, dst }: Packet) {
    const query = first(layers, "dns.qry.name");

    if (query === undefined) {
      return;
    }

    const queryType = first(layers, "dns.qry.type");
    const question = { query, queryType: queryType === undefined ? undefined : (dnsTypes[queryType] ?? queryType) };

    if (!isTrue(first(layers, "dns.flags.response"))) {
      this.add({ protocol: "DNS", time, client: src, server: dst, ...question }, [`frame:${frame}`]);

      return;
    }

    const rcode = first(layers, "dns.flags.rcode") ?? "0";
    const answer: Partial<TrafficEntry> = {
      rcode: dnsRcodes[rcode] ?? `RCODE ${rcode}`,
      answers: [...all(layers, "dns.a"), ...all(layers, "dns.aaaa"), ...all(layers, "dns.cname")],
      durationMs: seconds(first(layers, "dns.time")),
    };
    const queryFrame = first(layers, "dns.response_to");
    const request = queryFrame === undefined ? undefined : this.find(`frame:${queryFrame}`);

    if (request && request.rcode === undefined) {
      this.update(request, answer);
    } else {
      this.add({ protocol: "DNS", time, client: dst, server: src, ...question, ...answer });
    }
  }

  protected handleTls({ layers, time, src, dst }: Packet) {
    if (!all(layers, "tls.handshake.type").includes("1")) {
      return;
    }

    this.add({
      protocol: "TLS",
      time,
      client: src,
      server: dst,
      serverName: first(layers, "tls.handshake.extensions_server_name"),
    });
  }

  protected find(key: string) {
    const id = this.keys.get(key);

    return id === undefined ? undefined : this.entries.get(id);
  }

  protected add(fields: Omit<TrafficEntry, "id">, keys: string[] = []) {
    const id = this.nextId++;
    const entry = Object.fromEntries(
      Object.entries({ ...fields, id }).filter(([, value]) => value !== undefined),
    ) as unknown as TrafficEntry;

    this.entries.set(id, entry);
    this.changed.add(id);

    for (const key of keys) {
      this.keys.set(key, id);
    }

    if (keys.length > 0) {
      this.keysOf.set(id, keys);
    }

    while (this.entries.size > this.maxEntries) {
      const [oldest] = this.entries.keys();

      this.entries.delete(oldest);
      this.changed.delete(oldest);
      this.droppedCount++;

      for (const key of this.keysOf.get(oldest) ?? []) {
        if (this.keys.get(key) === oldest) {
          this.keys.delete(key);
        }
      }

      this.keysOf.delete(oldest);
    }
  }

  protected update(entry: TrafficEntry, fields: Partial<TrafficEntry>) {
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) {
        (entry as unknown as Record<string, unknown>)[name] = value;
      }
    }

    this.changed.add(entry.id);
  }
}

interface Packet {
  layers: Layers;
  frame: number;
  time: number;
  src: TrafficEndpoint;
  dst: TrafficEndpoint;
  tcpStream: string | undefined;
}
