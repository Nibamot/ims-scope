/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { maxTrafficEntries } from "../../../common/terminal/pod-traffic";

import type { TrafficEntry, TrafficUpdate } from "../../../common/terminal/pod-traffic";

/**
 * How far apart two pods may see the same request, in ms. Their clocks are
 * the nodes', and a request reaches the server a little after the client sent
 * it.
 */
export const duplicateWindowMs = 1000;

/**
 * How long an entry can still be found as a duplicate, in ms: a pod's decoded
 * traffic reaches the merger a little late, but never by this much.
 */
const duplicateHorizonMs = 30_000;

/**
 * What tells one request of a client apart from its next ones, or `undefined`
 * when there is nothing to tell it by (a response whose request was not seen).
 */
function requestOf(entry: TrafficEntry): string | undefined {
  switch (entry.protocol) {
    case "HTTP/1":
    case "HTTP/2":
      return entry.method === undefined ? undefined : `${entry.method} ${entry.path ?? ""}`;
    case "DNS":
      return entry.query === undefined ? undefined : `${entry.queryType ?? ""} ${entry.query}`;
    case "TLS":
      return entry.serverName ?? "";
    // A client's connection has a port of its own: there is nothing more to tell it by.
    case "TCP":
    case "UDP":
      return "";
    case "ICMP":
      return entry.icmpMessage ?? "";
  }
}

/**
 * The same request has the same client address and port in every pod that
 * sees it. Not the same server address: the client sends to a Service's
 * address, which the node rewrites to a pod's before that pod sees it.
 */
function duplicateKeyOf(entry: TrafficEntry): string | undefined {
  const request = requestOf(entry);

  return request === undefined ? undefined : `${entry.protocol}|${entry.client.ip}|${entry.client.port}|${request}`;
}

/**
 * Copies the fields of `from` into `into`: every one it has when `overwrite`,
 * else only those `into` lacks.
 */
function copyFields(into: TrafficEntry, from: TrafficEntry, overwrite: boolean) {
  for (const [name, value] of Object.entries(from)) {
    if (name === "id" || name === "capturedIn" || value === undefined) {
      continue;
    }

    const field = name as keyof TrafficEntry;

    if (overwrite || into[field] === undefined) {
      (into as unknown as Record<string, unknown>)[field] = value;
    }
  }
}

export interface TrafficMergerOptions {
  maxEntries?: number;
}

/**
 * Puts the decoded traffic of several pods' captures together, as one list
 * with its own ids. A request two of the pods both saw (one called the other)
 * becomes one entry, captured in both: it is filled from the pod that saw it
 * first, and from the other only where the first lacks something, such as a
 * response it missed.
 */
export class TrafficMerger {
  protected nextId = 1;
  /** By id, so oldest first. */
  protected readonly entries = new Map<number, TrafficEntry>();
  /** The merged id of each pod's entry, by `pod`, NUL, the pod's own id. */
  protected readonly mergedIds = new Map<string, number>();
  /** The pod each merged entry takes its fields from. */
  protected readonly primaries = new Map<number, string>();
  /** The pods' entries each merged entry was made of. */
  protected readonly sources = new Map<number, [pod: string, id: number][]>();
  /**
   * The highest id of a pod's entry that was dropped. A pod's entries come in
   * the order of their ids, so a later change to one at or below it is to an
   * entry that is gone, and must not come back as a new one.
   */
  protected readonly droppedUpTo = new Map<string, number>();
  /** The entries a duplicate could be one of, by {@link duplicateKeyOf}, oldest first. */
  protected readonly candidates = new Map<string, number[]>();
  protected readonly changed = new Set<number>();
  protected droppedCount = 0;
  protected readonly maxEntries: number;

  constructor(options: TrafficMergerOptions = {}) {
    this.maxEntries = options.maxEntries ?? maxTrafficEntries;
  }

  get size() {
    return this.entries.size;
  }

  get dropped() {
    return this.droppedCount;
  }

  /** Takes in the new or changed entries of one pod's capture. */
  add(pod: string, entries: TrafficEntry[]) {
    for (const entry of entries) {
      this.addEntry(pod, entry);
    }

    this.trim();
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
    this.mergedIds.clear();
    this.primaries.clear();
    this.sources.clear();
    this.candidates.clear();
    this.droppedUpTo.clear();
    this.changed.clear();
    this.droppedCount = 0;
  }

  protected addEntry(pod: string, entry: TrafficEntry) {
    const source = `${pod}\0${entry.id}`;
    const known = this.mergedIds.get(source);

    if (known !== undefined) {
      const merged = this.entries.get(known);

      if (merged) {
        copyFields(merged, entry, this.primaries.get(known) === pod);
        this.changed.add(known);
      }

      return;
    }

    if (entry.id <= (this.droppedUpTo.get(pod) ?? 0)) {
      return;
    }

    const key = duplicateKeyOf(entry);
    const duplicate = key === undefined ? undefined : this.findDuplicate(key, pod, entry.time);

    if (duplicate !== undefined) {
      const merged = this.entries.get(duplicate)!;

      merged.capturedIn = [...(merged.capturedIn ?? []), pod];
      copyFields(merged, entry, false);
      this.mergedIds.set(source, duplicate);
      this.sources.get(duplicate)?.push([pod, entry.id]);
      this.changed.add(duplicate);

      return;
    }

    const id = this.nextId++;

    this.entries.set(id, { ...entry, id, capturedIn: [pod] });
    this.mergedIds.set(source, id);
    this.primaries.set(id, pod);
    this.sources.set(id, [[pod, entry.id]]);
    this.changed.add(id);

    if (key !== undefined) {
      const list = this.candidates.get(key);

      if (list) {
        list.push(id);
      } else {
        this.candidates.set(key, [id]);
      }
    }
  }

  /**
   * The entry of another pod that saw the same request at about the same
   * time, and has no duplicate from `pod` yet.
   */
  protected findDuplicate(key: string, pod: string, time: number): number | undefined {
    const list = this.candidates.get(key);

    if (!list) {
      return undefined;
    }

    // Forget the ones too old to be found again.
    while (list.length > 0 && (this.entries.get(list[0])?.time ?? 0) < time - duplicateHorizonMs) {
      list.shift();
    }

    if (list.length === 0) {
      this.candidates.delete(key);

      return undefined;
    }

    let best: number | undefined;
    let bestDistance = Infinity;

    for (const id of list) {
      const entry = this.entries.get(id);
      const distance = entry ? Math.abs(entry.time - time) : Infinity;

      if (entry && distance <= duplicateWindowMs && distance < bestDistance && !entry.capturedIn?.includes(pod)) {
        best = id;
        bestDistance = distance;
      }
    }

    return best;
  }

  protected trim() {
    for (const [id, entry] of this.entries) {
      if (this.entries.size <= this.maxEntries) {
        return;
      }

      this.entries.delete(id);
      this.primaries.delete(id);
      this.changed.delete(id);

      for (const [pod, sourceId] of this.sources.get(id) ?? []) {
        this.mergedIds.delete(`${pod}\0${sourceId}`);
        this.droppedUpTo.set(pod, Math.max(sourceId, this.droppedUpTo.get(pod) ?? 0));
      }

      this.sources.delete(id);

      const key = duplicateKeyOf(entry);
      const list = key === undefined ? undefined : this.candidates.get(key);
      const index = list?.indexOf(id) ?? -1;

      if (list && index >= 0) {
        list.splice(index, 1);

        if (list.length === 0) {
          this.candidates.delete(key!);
        }
      }

      this.droppedCount++;
    }
  }
}
