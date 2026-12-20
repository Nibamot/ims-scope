/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { TrafficBody, TrafficEndpoint, TrafficEntry } from "../../../../common/terminal/pod-traffic";
import type { EndpointName } from "./endpoint-names.injectable";

/** An endpoint as the table shows it: its name when known, otherwise its address. */
export function formatEndpoint(endpoint: TrafficEndpoint, names: Map<string, EndpointName>): string {
  const name = names.get(endpoint.ip);

  if (!name) {
    return endpoint.ip.includes(":") ? `[${endpoint.ip}]:${endpoint.port}` : `${endpoint.ip}:${endpoint.port}`;
  }

  const kind = name.kind === "Pod" ? "" : ` (${name.kind})`;

  return `${name.name}${kind}:${endpoint.port}`;
}

/** A TCP connection or UDP flow: its protocol is not decoded, only how much went each way. */
export const isConnection = (entry: TrafficEntry) => entry.protocol === "TCP" || entry.protocol === "UDP";

/**
 * What was asked: the request line, the DNS question or the TLS server name.
 * Of a connection, how much each side sent; of ICMP, what the message says.
 */
export function formatRequest(entry: TrafficEntry): string {
  switch (entry.protocol) {
    case "TCP":
    case "UDP":
      return `${formatBytes(entry.bytesSent ?? 0)} sent, ${formatBytes(entry.bytesReceived ?? 0)} back`;
    case "ICMP":
      return entry.icmpMessage ?? "ICMP";
    case "DNS":
      return `${entry.queryType ?? "?"} ${entry.query ?? ""}`;
    case "TLS":
      return entry.serverName ? `TLS hello: ${entry.serverName}` : "TLS hello";
    default:
      return entry.method ? `${entry.method} ${entry.path ?? ""}` : `(request not captured) ${entry.path ?? ""}`;
  }
}

/** The heading of an entry's details. */
export function formatTitle(entry: TrafficEntry): string {
  switch (entry.protocol) {
    case "TCP":
      return "TCP connection";
    case "UDP":
      return "UDP flow";
    default:
      return formatRequest(entry);
  }
}

/**
 * How it was answered, or nothing while it has not been. Of a TCP
 * connection, how it stands or ended; of an ICMP error, who sent it.
 */
export function formatResult(entry: TrafficEntry, names?: Map<string, EndpointName>): string {
  switch (entry.protocol) {
    case "TCP":
      return entry.connectionState ?? "";
    case "UDP":
      return "";
    case "ICMP":
      if (entry.reportedBy !== undefined) {
        return `reported by ${names?.get(entry.reportedBy)?.name ?? entry.reportedBy}`;
      }

      return entry.replied === true ? "answered" : entry.replied === false ? "no answer" : "";
  }

  if (entry.protocol === "DNS") {
    if (entry.rcode === undefined) {
      return "";
    }

    return entry.answers?.length ? entry.answers.join(", ") : entry.rcode;
  }

  if (entry.status === undefined) {
    return "";
  }

  return entry.statusText ? `${entry.status} ${entry.statusText}` : String(entry.status);
}

/** gRPC's own status, from the response trailers, when it is not OK. */
export function grpcError(entry: TrafficEntry): string | undefined {
  const status = entry.responseHeaders?.find(([name]) => name === "grpc-status")?.[1];

  return status !== undefined && status !== "0" ? status : undefined;
}

export type Outcome = "ok" | "error" | "pending" | "none";

export function outcomeOf(entry: TrafficEntry): Outcome {
  switch (entry.protocol) {
    case "TLS":
    case "UDP":
      return "none";
    case "TCP":
      switch (entry.connectionState) {
        case "refused":
        case "no answer":
          return "error";
        case "closed":
          return "ok";
        case "open":
        case "connecting":
          return "pending";
        // Many clients and servers end a connection with a reset rather than
        // closing it: it is no sign of trouble by itself.
        default:
          return "none";
      }
    case "ICMP":
      if (entry.reportedBy !== undefined) {
        return "error";
      }

      return entry.replied === undefined ? "pending" : entry.replied ? "ok" : "error";
    case "DNS":
      if (entry.rcode === undefined) {
        return "pending";
      }

      // Most "no such name" answers are a resolver trying the pod's search
      // domains in turn, which is how cluster DNS works, not a failure.
      return entry.rcode === "NOERROR" || entry.rcode === "NXDOMAIN" ? "ok" : "error";
    default:
      if (entry.status === undefined) {
        return "pending";
      }

      return entry.status >= 400 || grpcError(entry) ? "error" : "ok";
  }
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined) {
    return "";
  }

  if (ms < 1) {
    return "<1 ms";
  }

  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

export function formatTime(time: number): string {
  const date = new Date(time);
  const pad = (value: number, length = 2) => String(value).padStart(length, "0");

  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

export function formatBytes(size: number): string {
  if (size < 1024) {
    return `${size} B`;
  }

  return size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * A body's size for its heading: how much there is, how it was sent when it
 * was compressed, and whether only its start is shown.
 */
export function formatBodySize(body: TrafficBody): string {
  const parts = [formatBytes(body.size)];

  if (body.decodedFrom && body.compressedSize !== undefined) {
    parts[0] = body.truncated
      ? `${formatBytes(body.compressedSize)} ${body.decodedFrom}-compressed`
      : `${formatBytes(body.size)}, ${formatBytes(body.compressedSize)} as sent with ${body.decodedFrom}`;
  }

  if (body.compressedWith) {
    parts[0] = `${formatBytes(body.size)} ${body.compressedWith}-compressed`;
  }

  if (body.grpcMessages !== undefined) {
    parts.push(`${body.grpcMessages} gRPC ${body.grpcMessages === 1 ? "message" : "messages"}`);
  }

  if (body.truncated) {
    parts.push("only the start is shown");
  }

  return parts.join(", ");
}

/** JSON bodies are shown indented; anything else as it came. */
export function prettyBody(text: string, headers: [string, string][] | undefined): string {
  const contentType = headers?.find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? "";
  const looksLikeJson = /json/i.test(contentType) || /^\s*[{[]/.test(text);

  if (!looksLikeJson) {
    return text;
  }

  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
