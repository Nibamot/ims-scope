/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

/**
 * The traffic of a pod capture, decoded by tshark on this computer and shown
 * in the app's Traffic tab: one entry per HTTP exchange, DNS lookup or TLS
 * connection, rather than per packet.
 */

export type TrafficProtocol = "HTTP/1" | "HTTP/2" | "DNS" | "TLS";

export interface TrafficEndpoint {
  ip: string;
  port: number;
}

export type TrafficHeader = [name: string, value: string];

export interface TrafficBody {
  /** The body as text, when it is text; cut to {@link maxTrafficBodyBytes}. */
  text?: string;
  /** Its size in bytes, as captured (after decompression). */
  size: number;
  /** Whether {@link text} is only the start of the body. */
  truncated: boolean;
  /** The body is not text, so only its size is shown. */
  binary: boolean;
  /**
   * HTTP/2: the content encoding it was decompressed from, and its size as
   * sent. When {@link truncated}, the size after decompression is not known,
   * and {@link size} is this one.
   */
  decodedFrom?: string;
  compressedSize?: number;
  /**
   * HTTP/2: the content encoding of a body that was left compressed, because
   * the app does not undo it (such as Brotli) or it would not decompress.
   */
  compressedWith?: string;
  /** gRPC: how many messages it holds; {@link text} shows them field by field. */
  grpcMessages?: number;
  /**
   * HTTP/2: not all of it was seen, because the stream is still sending it,
   * or because some of it could not be told apart from another stream's.
   */
  partial?: boolean;
}

export interface TrafficEntry {
  /** Unique within a capture, and the order the entries were seen in. */
  id: number;
  protocol: TrafficProtocol;
  /** When the request (or query, or TLS hello) was seen, in ms since the epoch. */
  time: number;
  /** Who sent the request. */
  client: TrafficEndpoint;
  /** Who it was sent to. */
  server: TrafficEndpoint;

  /** HTTP: the request, as far as it was seen. Missing when only the response was. */
  method?: string;
  path?: string;
  host?: string;
  requestHeaders?: TrafficHeader[];
  requestBody?: TrafficBody;

  /** HTTP: the response, once it was seen. */
  status?: number;
  statusText?: string;
  responseHeaders?: TrafficHeader[];
  responseBody?: TrafficBody;
  /** HTTP and DNS: how long the answer took, in ms. */
  durationMs?: number;

  /** DNS: the name that was looked up, its record type, and the answer. */
  query?: string;
  queryType?: string;
  answers?: string[];
  /** DNS: the response code, such as NOERROR or NXDOMAIN, once answered. */
  rcode?: string;

  /** TLS: the server name the client asked for (SNI). */
  serverName?: string;

  /**
   * The pods whose capture saw it, when a capture covers several: two of them
   * talking to each other both see the same request.
   */
  capturedIn?: string[];
}

/**
 * Sent by the main process to the Traffic tab. `reset` replaces everything the
 * tab has (on connecting, and after Clear); otherwise `entries` are new or
 * updated ones, by id.
 */
export interface TrafficUpdate {
  reset?: boolean;
  entries: TrafficEntry[];
  /** How many entries were dropped to stay within {@link maxTrafficEntries}. */
  dropped?: number;
  /** The capture has ended: nothing more will come. */
  ended?: boolean;
}

/** Sent by the Traffic tab to the main process. */
export type TrafficCommand = "clear" | "save-pcap" | "open-in-wireshark";

export const trafficCommands: readonly TrafficCommand[] = ["clear", "save-pcap", "open-in-wireshark"];

export const isTrafficCommand = (value: unknown): value is TrafficCommand =>
  trafficCommands.includes(value as TrafficCommand);

/** The most entries a capture keeps: older ones are dropped first. */
export const maxTrafficEntries = 10_000;

/** The most of a body that is kept, in bytes. */
export const maxTrafficBodyBytes = 64 * 1024;

/**
 * Headers whose value is a credential: the Traffic tab hides them until asked.
 */
const sensitiveHeaders = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-amz-security-token",
]);

export const isSensitiveHeader = (name: string) => sensitiveHeaders.has(name.toLowerCase());
