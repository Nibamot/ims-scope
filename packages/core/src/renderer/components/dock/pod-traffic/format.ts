/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { TrafficEndpoint, TrafficEntry } from "../../../../common/terminal/pod-traffic";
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

/** What was asked: the request line, the DNS question or the TLS server name. */
export function formatRequest(entry: TrafficEntry): string {
  switch (entry.protocol) {
    case "DNS":
      return `${entry.queryType ?? "?"} ${entry.query ?? ""}`;
    case "TLS":
      return entry.serverName ? `TLS hello: ${entry.serverName}` : "TLS hello";
    default:
      return entry.method ? `${entry.method} ${entry.path ?? ""}` : `(request not captured) ${entry.path ?? ""}`;
  }
}

/** How it was answered, or nothing while it has not been. */
export function formatResult(entry: TrafficEntry): string {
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
      return "none";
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
