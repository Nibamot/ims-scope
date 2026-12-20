/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { maxTrafficBodyBytes, maxTrafficEntries } from "../../../common/terminal/pod-traffic";
import { decodeText, Http2BodyBuffer, hexByteLength, http2Body } from "./http2-body";

import type {
  TrafficBody,
  TrafficConnectionState,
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
  "tcp.seq",
  "tcp.ack",
  "tcp.len",
  "tcp.flags.syn",
  "tcp.flags.ack",
  "tcp.flags.fin",
  "tcp.flags.reset",
  "udp.srcport",
  "udp.dstport",
  "udp.stream",
  "udp.length",
  "icmp.type",
  "icmp.code",
  "icmp.ident",
  "icmp.seq",
  "icmp.resp_to",
  "icmp.resptime",
  "icmpv6.type",
  "icmpv6.code",
  "icmpv6.echo.identifier",
  "icmpv6.echo.sequence_number",
  "icmpv6.resp_to",
  "icmpv6.resptime",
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
  "http2.length",
  "http2.flags.end_stream",
  "http2.data.data",
  "http2.body.reassembled.length",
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
 * Of a TCP connection's plain packets, one in this many is decoded. Its
 * sequence numbers tell how much each side has sent so far, so a busy
 * connection's byte counts catch up without every packet going through.
 */
export const tcpSampleEvery = 64;

/**
 * Only the packets that make up an exchange: HTTP/1 messages, HTTP/2 HEADERS
 * and DATA frames, DNS, and TLS client hellos. And those that tell how a
 * connection went: TCP's opening, closing and resetting packets, the first
 * data each side sends, a sample of the rest, all of UDP, and ICMP.
 */
export const tsharkDisplayFilter = [
  "http.request || http.response || http2.type == 1 || http2.type == 0 || dns || tls.handshake.type == 1",
  "tcp.flags.syn == 1 || tcp.flags.fin == 1 || tcp.flags.reset == 1 || (tcp.seq == 1 && tcp.len > 0)",
  `(tcp && frame.number % ${tcpSampleEvery} == 0) || udp || icmp || icmpv6`,
].join(" || ");

/**
 * A TCP connection that carried data for this long, in ms, without any of it
 * being decoded as HTTP or TLS gets an entry of its own. Until then it may
 * still turn out to be one of those, whose first message can take a few
 * packets.
 */
export const undecodedConnectionMs = 1000;

/** A ping without an answer after this long, in ms, is shown as not answered. */
export const pingTimeoutMs = 2000;

/**
 * The most connections followed that have no entry yet, such as idle ones:
 * the oldest are forgotten first.
 */
export const maxPendingConnections = 20_000;

/**
 * tshark keeps state for every packet it has seen; it forgets all of it after
 * this many, so that a long capture does not grow without bound. Requests
 * awaiting an answer across a reset are not paired, and HTTP/2 connections
 * open across it can no longer be decoded.
 */
export const tsharkSessionResetPackets = 500_000;

/**
 * tshark's arguments: read pcap from stdin, print one JSON line per matching
 * packet as soon as it is decoded, and resolve no names. HTTP/2 bodies are
 * left compressed, so that the bytes of each DATA frame are as sent and add up
 * to the body (see {@link TrafficDecoder.handleHttp2Data}).
 */
export function buildTsharkArgs(): string[] {
  return [
    "-i",
    "-",
    "-l",
    "-Q",
    "-n",
    "-o",
    "http2.decompress_body:FALSE",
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
  /** The time on this computer, in ms: when connections and pings are due is told by it. */
  now?: () => number;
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
  /** HTTP/2: the bodies being put together, by entry. */
  protected readonly http2Bodies = new Map<number, Http2Bodies>();
  /** TCP connections and UDP flows, by `tcp:` or `udp:` and tshark's stream number. */
  protected readonly connections = new Map<string, Connection>();
  /** The connections that carried HTTP, DNS or TLS: their exchanges are their entries. */
  protected readonly decodedStreams = new Set<string>();
  /** Pings not answered yet, by entry, with when they were seen on this computer. */
  protected readonly pendingPings = new Map<number, number>();
  protected lastFrame = 0;
  protected droppedCount = 0;
  protected readonly maxEntries: number;
  protected readonly maxBodyBytes: number;
  protected readonly now: () => number;

  constructor(options: TrafficDecoderOptions = {}) {
    this.maxEntries = options.maxEntries ?? maxTrafficEntries;
    this.maxBodyBytes = options.maxBodyBytes ?? maxTrafficBodyBytes;
    this.now = options.now ?? Date.now;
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
    this.catchUp();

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
    this.http2Bodies.clear();
    this.connections.clear();
    this.decodedStreams.clear();
    this.pendingPings.clear();
    this.droppedCount = 0;
  }

  /**
   * Gives an entry to the connections that have carried data long enough
   * without being decoded, and marks the pings that are late as not answered.
   */
  protected catchUp() {
    const now = this.now();

    for (const connection of this.connections.values()) {
      if (
        connection.entryId === undefined &&
        connection.dataSince !== undefined &&
        now - connection.dataSince >= undecodedConnectionMs
      ) {
        this.showConnection(connection);
      }
    }

    for (const [id, since] of this.pendingPings) {
      if (now - since < pingTimeoutMs) {
        break;
      }

      const entry = this.entries.get(id);

      if (entry && entry.replied === undefined) {
        this.update(entry, { replied: false });
      }

      this.pendingPings.delete(id);
    }
  }

  protected handlePacket(layers: Layers) {
    const frame = toNumber(first(layers, "frame.number")) ?? 0;

    // tshark started over (see tsharkSessionResetPackets): the frames that
    // requests were remembered by mean something else now.
    if (frame <= this.lastFrame) {
      this.keys.clear();
      this.keysOf.clear();
      // So do the stream numbers.
      this.connections.clear();
      this.decodedStreams.clear();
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

    // An ICMP error quotes the packet it is about, which may itself look
    // like a DNS query, say: it is only the error.
    if (this.handleIcmp(packet)) {
      return;
    }

    this.handleHttp1(packet);
    this.handleHttp2(packet);
    this.handleDns(packet);
    this.handleTls(packet);
    this.handleConnection(packet);
  }

  /**
   * Follows a TCP connection or UDP flow, unless it carries a protocol the
   * Traffic tab decodes: then its exchanges are shown instead.
   */
  protected handleConnection(packet: Packet) {
    const { layers, tcpStream } = packet;
    const udpStream = first(layers, "udp.stream");
    const key = tcpStream !== undefined ? `tcp:${tcpStream}` : udpStream !== undefined ? `udp:${udpStream}` : undefined;

    if (key === undefined) {
      return;
    }

    const connection = this.connections.get(key);

    if (decodedFields.some((name) => all(layers, name).length > 0)) {
      this.decodedStreams.add(key);

      // One that has an entry already keeps it, up to date.
      if (connection?.entryId === undefined) {
        this.connections.delete(key);

        return;
      }
    } else if (this.decodedStreams.has(key) && connection?.entryId === undefined) {
      return;
    }

    if (tcpStream !== undefined) {
      this.handleTcp(key, packet, connection);
    } else {
      this.handleUdp(key, packet, connection);
    }
  }

  protected handleTcp(key: string, { layers, time, src, dst }: Packet, known: Connection | undefined) {
    const syn = isTrue(first(layers, "tcp.flags.syn"));
    const acks = isTrue(first(layers, "tcp.flags.ack"));
    const fin = isTrue(first(layers, "tcp.flags.fin"));
    const reset = isTrue(first(layers, "tcp.flags.reset"));
    // Relative to the first one tshark saw of each side: they count the
    // bytes sent since then, from 1.
    const seq = toNumber(first(layers, "tcp.seq")) ?? 0;
    const ack = toNumber(first(layers, "tcp.ack"));
    const length = toNumber(first(layers, "tcp.len")) ?? 0;
    let connection = known;

    if (!connection) {
      // The side that opens the connection is the client. Of one that was
      // open before the capture, the side with the higher port most likely is.
      const srcIsClient = syn ? !acks : src.port !== dst.port ? src.port > dst.port : true;

      connection = this.followConnection(key, "TCP", time, srcIsClient ? src : dst, srcIsClient ? dst : src);
      connection.state = syn && !acks ? "connecting" : "open";
      connection.opened = syn;
    } else if (syn && !acks && connection.state === "connecting") {
      // The client is trying again.
      connection.state = "no answer";
    }

    const fromClient = sameEndpoint(src, connection.client);
    const sent = Math.max(0, seq + length - 1);

    if (length > 0) {
      connection[fromClient ? "clientSentData" : "serverSentData"] = true;
    }

    // Of a connection open before the capture, a side's numbers may be one
    // off: tshark counts from the first packet it saw, which can be a
    // keep-alive probe, numbered one byte back. Until the side is seen
    // sending data, it is taken to have sent none.
    const counts = (client: boolean) => connection.opened || connection[client ? "clientSentData" : "serverSentData"];

    connection.lastTime = Math.max(connection.lastTime, time);

    // A side's count is final once it sent its FIN: its later packets, and
    // the other side's acknowledgements, count the FIN as one more.
    if (fromClient) {
      if (!connection.clientFin && counts(true)) {
        connection.sent = Math.max(connection.sent, sent);
      }

      if (acks && ack !== undefined && connection.seenFromServer && !connection.serverFin && counts(false)) {
        connection.received = Math.max(connection.received, ack - 1);
      }

      connection.seenFromClient = true;
      connection.clientFin ||= fin;
    } else {
      if (!connection.serverFin && counts(false)) {
        connection.received = Math.max(connection.received, sent);
      }

      if (acks && ack !== undefined && connection.seenFromClient && !connection.clientFin && counts(true)) {
        connection.sent = Math.max(connection.sent, ack - 1);
      }

      connection.seenFromServer = true;
      connection.serverFin ||= fin;
    }

    const waiting = connection.state === "connecting" || connection.state === "no answer";

    if (reset) {
      if (waiting && !fromClient) {
        connection.state = "refused";
      } else if (connection.state !== "closed" && connection.state !== "refused") {
        connection.state = fromClient ? "reset by client" : "reset by server";
      }
    } else if (waiting && !fromClient) {
      connection.state = "open";
    }

    if (fin && (connection.state === "open" || connection.state === "connecting")) {
      connection.state = "closed";
    }

    if (length > 0) {
      connection.dataSince ??= this.now();
    }

    if (connection.entryId === undefined && connection.state !== "open" && connection.state !== "connecting") {
      this.showConnection(connection);
    } else {
      this.updateConnection(connection);
    }
  }

  /** A UDP flow is shown from its first packet: what it carries is never decoded later. */
  protected handleUdp(key: string, { layers, time, src, dst }: Packet, known: Connection | undefined) {
    const connection = known ?? this.followConnection(key, "UDP", time, src, dst);
    const length = Math.max(0, (toNumber(first(layers, "udp.length")) ?? 8) - 8);

    connection.lastTime = Math.max(connection.lastTime, time);

    if (sameEndpoint(src, connection.client)) {
      connection.sent += length;
    } else {
      connection.received += length;
    }

    if (connection.entryId === undefined) {
      this.showConnection(connection);
    } else {
      this.updateConnection(connection);
    }
  }

  protected followConnection(
    key: string,
    protocol: Connection["protocol"],
    time: number,
    client: TrafficEndpoint,
    server: TrafficEndpoint,
  ): Connection {
    const connection: Connection = {
      key,
      protocol,
      client,
      server,
      time,
      lastTime: time,
      sent: 0,
      received: 0,
      opened: false,
      seenFromClient: false,
      seenFromServer: false,
      clientSentData: false,
      serverSentData: false,
      clientFin: false,
      serverFin: false,
    };

    this.connections.set(key, connection);
    this.forgetPendingConnections();

    return connection;
  }

  /** Forgets the oldest connections without an entry, past {@link maxPendingConnections}. */
  protected forgetPendingConnections() {
    let pending = 0;

    for (const connection of this.connections.values()) {
      pending += connection.entryId === undefined ? 1 : 0;
    }

    for (const [key, connection] of this.connections) {
      if (pending <= maxPendingConnections) {
        return;
      }

      if (connection.entryId === undefined) {
        this.connections.delete(key);
        pending--;
      }
    }
  }

  protected connectionFields(connection: Connection): Partial<TrafficEntry> {
    return {
      bytesSent: connection.sent,
      bytesReceived: connection.received,
      connectionState: connection.protocol === "TCP" ? connection.state : undefined,
      durationMs: connection.lastTime - connection.time,
    };
  }

  protected showConnection(connection: Connection) {
    connection.entryId = this.add(
      {
        protocol: connection.protocol,
        time: connection.time,
        client: connection.client,
        server: connection.server,
        ...this.connectionFields(connection),
      },
      [`connection:${connection.key}`],
    );
  }

  protected updateConnection(connection: Connection) {
    const entry = connection.entryId === undefined ? undefined : this.entries.get(connection.entryId);

    if (entry) {
      this.update(entry, this.connectionFields(connection));
    }
  }

  /**
   * A ping and its answer become one entry, as do a DNS query and its; an
   * error, such as "port unreachable", is an entry about the packet it quotes.
   * Other ICMP messages, such as IPv6's neighbor discovery, are left out.
   */
  protected handleIcmp({ layers, frame, time, src, dst }: Packet): boolean {
    const v6 = first(layers, "icmpv6.type") !== undefined;
    const prefix = v6 ? "icmpv6" : "icmp";
    const type = toNumber(first(layers, `${prefix}.type`));

    if (type === undefined) {
      return false;
    }

    const code = toNumber(first(layers, `${prefix}.code`)) ?? 0;

    if (type === (v6 ? 128 : 8)) {
      const ident = first(layers, v6 ? "icmpv6.echo.identifier" : "icmp.ident");
      const seq = first(layers, v6 ? "icmpv6.echo.sequence_number" : "icmp.seq");
      const id = this.add(
        {
          protocol: "ICMP",
          time,
          client: src,
          server: dst,
          icmpMessage: `ping (id ${ident ?? "?"}, seq ${seq ?? "?"})`,
        },
        [`frame:${frame}`],
      );

      this.pendingPings.set(id, this.now());

      return true;
    }

    if (type === (v6 ? 129 : 0)) {
      const requestFrame = first(layers, `${prefix}.resp_to`);
      const request = requestFrame === undefined ? undefined : this.find(`frame:${requestFrame}`);
      const durationMs = toNumber(first(layers, `${prefix}.resptime`));

      if (request?.protocol === "ICMP" && request.replied !== true) {
        this.update(request, { replied: true, durationMs });
        this.pendingPings.delete(request.id);
      } else if (!request) {
        // The ping was before the capture, or forgotten.
        const ident = first(layers, v6 ? "icmpv6.echo.identifier" : "icmp.ident");
        const seq = first(layers, v6 ? "icmpv6.echo.sequence_number" : "icmp.seq");

        this.add({
          protocol: "ICMP",
          time,
          client: dst,
          server: src,
          icmpMessage: `ping (id ${ident ?? "?"}, seq ${seq ?? "?"})`,
          replied: true,
        });
      }

      return true;
    }

    const message = icmpErrorMessage(v6, type, code);

    if (message === undefined) {
      return true;
    }

    // The addresses of the quoted packet follow the error's own; its ports
    // are the only ones there are.
    const sources = all(layers, v6 ? "ipv6.src" : "ip.src");
    const destinations = all(layers, v6 ? "ipv6.dst" : "ip.dst");

    this.add({
      protocol: "ICMP",
      time,
      client: { ip: sources[1] ?? dst.ip, port: src.port },
      server: { ip: destinations[1] ?? src.ip, port: dst.port },
      icmpMessage: message,
      reportedBy: src.ip,
    });

    return true;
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

  protected handleHttp2(packet: Packet) {
    this.handleHttp2Headers(packet);
    this.handleHttp2Data(packet);
  }

  protected handleHttp2Headers({ layers, time, src, dst, tcpStream }: Packet) {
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

  /**
   * Adds the bytes of DATA frames to their stream's body, and ends it on a
   * frame with END_STREAM.
   *
   * tshark lists the bytes of all DATA frames in the packet together, one
   * value per frame that has any. On the frame that ends a stream it may give
   * the whole body instead, once it put the body together itself: it says so
   * with a reassembled length, which that value has. A value that cannot be
   * matched to its frame this way is not used, and the bodies of the packet's
   * streams are marked as having gaps.
   */
  protected handleHttp2Data({ layers, src, tcpStream }: Packet) {
    const types = all(layers, "http2.type");
    const streams = all(layers, "http2.streamid");
    const lengths = all(layers, "http2.length").map(Number);
    const ends = all(layers, "http2.flags.end_stream");
    const values = all(layers, "http2.data.data");
    const reassembled = all(layers, "http2.body.reassembled.length").map(Number);
    // END_STREAM is a flag of DATA and HEADERS frames only.
    const flagged = types.flatMap((type, index) => (type === "0" || type === "1" ? [index] : []));

    if (!types.includes("0") && reassembled.length === 0 && !ends.some(isTrue)) {
      return;
    }

    if (types.length !== streams.length || flagged.length !== ends.length) {
      return;
    }

    const steps: Http2DataStep[] = [];
    let value = 0;
    let whole = 0;
    let unmatched = false;

    flagged.forEach((frame, index) => {
      const stream = streams[frame];
      const end = isTrue(ends[index]);
      const length = lengths.length === types.length ? lengths[frame] : undefined;
      const next = values[value];

      if (end && whole < reassembled.length && next !== undefined && hexByteLength(next) === reassembled[whole]) {
        steps.push({ stream, kind: "whole", hex: next, size: reassembled[whole] });
        value++;
        whole++;
      } else if (types[frame] === "0" && length !== 0) {
        if (next === undefined) {
          unmatched = true;
        } else {
          steps.push({ stream, kind: "chunk", hex: next });
          value++;
        }
      }

      if (end) {
        steps.push({ stream, kind: "end" });
      }
    });

    const matched = !unmatched && value === values.length && whole === reassembled.length;
    const touched = new Map<TrafficEntry, Http2BodyBuffer>();

    // When values and frames do not match up, the streams the frames are on
    // all get gaps: which of their bytes are which is not known.
    const marked = matched
      ? steps
      : [...new Set(flagged.filter((frame) => types[frame] === "0").map((frame) => streams[frame]))].map(
          (stream): Http2DataStep => ({ stream, kind: "gap" }),
        );
    const endings = matched ? [] : steps.filter((step) => step.kind === "end");

    for (const step of [...marked, ...endings]) {
      const entry = this.find(`h2:${tcpStream}:${step.stream}`);

      if (!entry) {
        // Its HEADERS were not seen: before the capture, or forgotten.
        continue;
      }

      const buffer = this.http2BodyOf(entry, sameEndpoint(entry.client, src) ? "request" : "response");

      if (step.kind === "end") {
        buffer.end();
      } else if (step.kind === "gap") {
        buffer.markGaps();
      } else if (step.kind === "whole") {
        buffer.replace(step.hex, step.size);
      } else {
        buffer.append(step.hex);
      }

      touched.set(entry, buffer);
    }

    for (const [entry, buffer] of touched) {
      const request = this.http2Bodies.get(entry.id)?.request === buffer;
      const shown = request ? entry.requestBody : entry.responseBody;
      // Past the bytes that are kept, only the size changes: the body is not
      // decoded again for every frame of a large download.
      const body =
        buffer.takeChanged() || !shown
          ? http2Body(buffer, request ? entry.requestHeaders : entry.responseHeaders, this.maxBodyBytes)
          : {
              ...shown,
              size: buffer.size,
              ...(shown.compressedSize === undefined ? {} : { compressedSize: buffer.size }),
            };

      if (body) {
        this.update(entry, request ? { requestBody: body } : { responseBody: body });
      }
    }
  }

  protected http2BodyOf(entry: TrafficEntry, direction: "request" | "response") {
    let bodies = this.http2Bodies.get(entry.id);

    if (!bodies) {
      bodies = {};
      this.http2Bodies.set(entry.id, bodies);
    }

    return (bodies[direction] ??= new Http2BodyBuffer(this.maxBodyBytes));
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

  protected add(fields: Omit<TrafficEntry, "id">, keys: string[] = []): number {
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
      this.http2Bodies.delete(oldest);
      this.pendingPings.delete(oldest);
      this.droppedCount++;

      for (const key of this.keysOf.get(oldest) ?? []) {
        if (this.keys.get(key) === oldest) {
          this.keys.delete(key);
        }

        if (key.startsWith("connection:")) {
          this.connections.delete(key.slice("connection:".length));
        }
      }

      this.keysOf.delete(oldest);
    }

    return id;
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

interface Http2Bodies {
  request?: Http2BodyBuffer;
  response?: Http2BodyBuffer;
}

type Http2DataStep =
  | { stream: string; kind: "chunk"; hex: string }
  | { stream: string; kind: "whole"; hex: string; size: number }
  | { stream: string; kind: "end" }
  | { stream: string; kind: "gap" };

const sameEndpoint = (a: TrafficEndpoint, b: TrafficEndpoint) => a.ip === b.ip && a.port === b.port;

/** A packet with any of these carries a protocol the Traffic tab decodes. */
const decodedFields = ["http.request.method", "http.response.code", "http2.type", "dns.qry.name", "tls.handshake.type"];

interface Connection {
  key: string;
  protocol: "TCP" | "UDP";
  client: TrafficEndpoint;
  server: TrafficEndpoint;
  time: number;
  lastTime: number;
  /** Bytes of data the client sent, and the server sent back. */
  sent: number;
  received: number;
  /** TCP: its opening was seen, so its numbers count from the start. */
  opened: boolean;
  seenFromClient: boolean;
  seenFromServer: boolean;
  /** Packets with data were seen from the client, and from the server. */
  clientSentData: boolean;
  serverSentData: boolean;
  clientFin: boolean;
  serverFin: boolean;
  /** TCP only. */
  state?: TrafficConnectionState;
  /** When its first data was seen, on this computer. */
  dataSince?: number;
  entryId?: number;
}

const icmpUnreachable: Partial<Record<number, string>> = {
  0: "network unreachable",
  1: "host unreachable",
  2: "protocol unreachable",
  3: "port unreachable",
  4: "fragmentation needed",
  9: "network prohibited",
  10: "host prohibited",
  13: "prohibited by a filter",
};

const icmpv6Unreachable: Partial<Record<number, string>> = {
  0: "no route",
  1: "prohibited by a filter",
  3: "address unreachable",
  4: "port unreachable",
  5: "prohibited by a filter",
  6: "rejected by a route",
};

/** What an ICMP error says, or `undefined` for a message that is not one. */
export function icmpErrorMessage(v6: boolean, type: number, code: number): string | undefined {
  if (v6) {
    switch (type) {
      case 1:
        return icmpv6Unreachable[code] ?? `destination unreachable (code ${code})`;
      case 2:
        return "packet too big";
      case 3:
        return code === 0 ? "time exceeded (TTL)" : "time exceeded (reassembly)";
      default:
        return undefined;
    }
  }

  switch (type) {
    case 3:
      return icmpUnreachable[code] ?? `destination unreachable (code ${code})`;
    case 5:
      return "redirect";
    case 11:
      return code === 0 ? "time exceeded (TTL)" : "time exceeded (reassembly)";
    default:
      return undefined;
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
