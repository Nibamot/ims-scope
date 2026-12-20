/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import type { TrafficEndpoint, TrafficEntry } from "../../../../common/terminal/pod-traffic";

/**
 * The Traffic tab's filter: words that must all match. A word is either plain
 * text, found anywhere in an entry, or `field` `operator` `value`, such as
 * `status>=500`, `method=post`, `path~/api`, `status=5xx`, `proto=tcp`,
 * `state=refused` or `bytes>1000000`.
 */

type Operator = "=" | "!=" | "~" | ">=" | "<=" | ">" | "<";

const fields = {
  status: "number",
  duration: "number",
  method: "text",
  path: "text",
  host: "text",
  proto: "text",
  src: "text",
  dst: "text",
  query: "text",
  sni: "text",
  pod: "text",
  state: "text",
  bytes: "number",
} as const;

type Field = keyof typeof fields;

const aliases: Partial<Record<string, Field>> = {
  protocol: "proto",
  client: "src",
  from: "src",
  server: "dst",
  to: "dst",
  dns: "query",
  ms: "duration",
};

export type TrafficFilterTerm = { text: string } | { field: Field; operator: Operator; value: string };

const termPattern = /^([a-z]+)(>=|<=|!=|=|~|>|<)(.*)$/i;

/** Splits on spaces, keeping "quoted words" together. */
const words = (filter: string) =>
  [...filter.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]).filter((word) => word !== "");

export function parseTrafficFilter(filter: string): TrafficFilterTerm[] {
  return words(filter).map((word): TrafficFilterTerm => {
    const match = termPattern.exec(word);
    const name = match?.[1].toLowerCase();
    const field = name === undefined ? undefined : name in fields ? (name as Field) : aliases[name];

    if (!match || !field || match[3] === "") {
      return { text: word.toLowerCase() };
    }

    const operator = match[2] as Operator;
    const numeric = fields[field] === "number";

    // "status~4" or "path>3" mean nothing: read them as plain text instead.
    if (numeric ? operator === "~" : !["=", "!=", "~"].includes(operator)) {
      return { text: word.toLowerCase() };
    }

    return { field, operator, value: match[3].toLowerCase() };
  });
}

export type DescribeEndpoint = (endpoint: TrafficEndpoint) => string;

const describeDefault: DescribeEndpoint = ({ ip, port }) => `${ip}:${port}`;

function fieldValue(entry: TrafficEntry, field: Field, describe: DescribeEndpoint): string | number | undefined {
  switch (field) {
    case "status":
      return entry.status;
    case "duration":
      return entry.durationMs;
    case "method":
      return entry.method;
    case "path":
      return entry.path;
    case "host":
      return entry.host ?? entry.serverName;
    case "proto":
      return entry.protocol;
    case "src":
      return `${describe(entry.client)} ${entry.client.ip}:${entry.client.port}`;
    case "dst":
      return `${describe(entry.server)} ${entry.server.ip}:${entry.server.port}`;
    case "query":
      return entry.query;
    case "sni":
      return entry.serverName;
    case "pod":
      return entry.capturedIn?.join(" ");
    case "state":
      return entry.connectionState;
    case "bytes":
      return entry.bytesSent === undefined && entry.bytesReceived === undefined
        ? undefined
        : (entry.bytesSent ?? 0) + (entry.bytesReceived ?? 0);
  }
}

function matchesNumber(actual: number | undefined, operator: Operator, value: string): boolean {
  // "5xx" for any status from 500 to 599
  const range = /^([1-5])xx$/.exec(value);

  if (range) {
    const inRange = actual !== undefined && Math.floor(actual / 100) === Number(range[1]);

    return operator === "!=" ? !inRange : operator === "=" && inRange;
  }

  const expected = Number(value);

  if (actual === undefined || !Number.isFinite(expected)) {
    return operator === "!=";
  }

  switch (operator) {
    case "=":
      return actual === expected;
    case "!=":
      return actual !== expected;
    case ">=":
      return actual >= expected;
    case "<=":
      return actual <= expected;
    case ">":
      return actual > expected;
    case "<":
      return actual < expected;
    default:
      return false;
  }
}

function matchesText(actual: string | undefined, operator: Operator, value: string): boolean {
  const text = actual?.toLowerCase();

  switch (operator) {
    case "=":
      return text === value;
    case "!=":
      return text !== value;
    case "~":
      return text?.includes(value) ?? false;
    default:
      return false;
  }
}

/** Everything plain text in the filter is looked for in. */
export function searchableText(entry: TrafficEntry, describe: DescribeEndpoint = describeDefault): string {
  return [
    entry.protocol,
    entry.method,
    entry.path,
    entry.host,
    entry.status,
    entry.statusText,
    entry.query,
    entry.queryType,
    entry.rcode,
    ...(entry.answers ?? []),
    entry.serverName,
    entry.connectionState,
    entry.icmpMessage,
    entry.reportedBy,
    ...(entry.capturedIn ?? []),
    describe(entry.client),
    describe(entry.server),
    `${entry.client.ip}:${entry.client.port}`,
    `${entry.server.ip}:${entry.server.port}`,
  ]
    .filter((part) => part !== undefined)
    .join(" ")
    .toLowerCase();
}

export function matchesTrafficFilter(
  entry: TrafficEntry,
  terms: TrafficFilterTerm[],
  describe: DescribeEndpoint = describeDefault,
): boolean {
  let text: string | undefined;

  return terms.every((term) => {
    if ("text" in term) {
      text ??= searchableText(entry, describe);

      return text.includes(term.text);
    }

    const actual = fieldValue(entry, term.field, describe);

    if (fields[term.field] === "number") {
      return matchesNumber(actual as number | undefined, term.operator, term.value);
    }

    // An endpoint is a name and an address: "src=web" means one of them has
    // it. A request can be seen in several pods: "pod=api-0" means in that one.
    if (term.field === "src" || term.field === "dst" || term.field === "pod") {
      const found = matchesText(actual as string, "~", term.value);

      return term.operator === "!=" ? !found : found;
    }

    return matchesText(actual as string | undefined, term.operator, term.value);
  });
}
