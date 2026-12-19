/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { isValidTempShellImage, isValidTempShellNamespace } from "./temp-shell";

/**
 * Where a capture's packets go: into a Wireshark window, or decoded by tshark
 * into the app's own Traffic tab.
 */
export type PodSniffViewer = "wireshark" | "app";

export const podSniffViewers: readonly PodSniffViewer[] = ["wireshark", "app"];

/**
 * A capture of a pod's network traffic. An ephemeral container joins the pod
 * (sharing its network, so it sees exactly the pod's traffic), runs tcpdump,
 * and the packets stream into a local Wireshark, or into tshark for the app's
 * Traffic tab. The pod is neither restarted nor changed otherwise, and nothing
 * privileged runs on the node.
 */
export interface PodSniffSpec {
  namespace: string;
  /**
   * The pod captured, or the first of {@link pods} for a workload.
   */
  pod: string;
  /**
   * Every pod captured, {@link pod} among them, when the capture is of a
   * workload's pods. Each gets its own capture container, and their traffic is
   * shown together in the app (never in Wireshark).
   */
  pods?: string[];
  /**
   * The workload the pods belong to, as `Kind/name` (such as `Deployment/web`),
   * to name the capture by.
   */
  workload?: string;
  image: string;
  /**
   * The network interface to capture on, "any" for all of them.
   */
  interface: string;
  /**
   * A tcpdump (BPF) filter expression, such as "port 443".
   */
  filter?: string;
  durationMinutes: number;
  /**
   * Stop after this many packets.
   */
  packetLimit?: number;
  /**
   * Where Wireshark is, when it is not in its usual place. tshark is looked
   * for next to it.
   */
  wiresharkPath?: string;
  /**
   * Where the packets go. Missing means Wireshark, as before there was a
   * choice: a tab saved by an older version is restored as it was.
   */
  viewer?: PodSniffViewer;
  /**
   * When the capture's time is up, in milliseconds since the epoch. A tab
   * restored after that (the app restarted, say) must not start a new capture
   * and open Wireshark on its own.
   */
  expiresAt: number;
}

export const defaultPodSniffInterface = "any";
export const defaultPodSniffDurationMinutes = 10;
export const maxPodSniffDurationMinutes = 24 * 60;
export const maxPodSniffPacketLimit = 100_000_000;
export const maxPodSniffFilterLength = 2048;
/**
 * The most pods one capture covers: each runs its own tcpdump stream into a
 * tshark on this computer.
 */
export const maxPodSniffPods = 10;

export const podSniffQueryKeys = {
  namespace: "sniffNamespace",
  pod: "sniffPod",
  pods: "sniffPods",
  workload: "sniffWorkload",
  image: "sniffImage",
  interface: "sniffInterface",
  filter: "sniffFilter",
  durationMinutes: "sniffDuration",
  packetLimit: "sniffPacketLimit",
  wiresharkPath: "sniffWireshark",
  viewer: "sniffViewer",
  expiresAt: "sniffExpiresAt",
} as const;

export type PodSniffQuery = Partial<Record<(typeof podSniffQueryKeys)[keyof typeof podSniffQueryKeys], string>>;

export const toPodSniffQuery = (spec: PodSniffSpec): PodSniffQuery => ({
  [podSniffQueryKeys.namespace]: spec.namespace,
  [podSniffQueryKeys.pod]: spec.pod,
  ...(spec.pods ? { [podSniffQueryKeys.pods]: spec.pods.join(",") } : {}),
  ...(spec.workload ? { [podSniffQueryKeys.workload]: spec.workload } : {}),
  [podSniffQueryKeys.image]: spec.image,
  [podSniffQueryKeys.interface]: spec.interface,
  ...(spec.filter ? { [podSniffQueryKeys.filter]: spec.filter } : {}),
  [podSniffQueryKeys.durationMinutes]: String(spec.durationMinutes),
  ...(spec.packetLimit !== undefined ? { [podSniffQueryKeys.packetLimit]: String(spec.packetLimit) } : {}),
  ...(spec.wiresharkPath ? { [podSniffQueryKeys.wiresharkPath]: spec.wiresharkPath } : {}),
  ...(spec.viewer ? { [podSniffQueryKeys.viewer]: spec.viewer } : {}),
  [podSniffQueryKeys.expiresAt]: String(spec.expiresAt),
});

// RFC 1123 subdomain, which is what a pod name must be.
const dnsSubdomain = /^(?=.{1,253}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
// Linux interface names: at most 15 characters, no slashes or whitespace.
const interfaceName = /^[A-Za-z0-9_.:@-]{1,15}$/;
// Printable text only: it is passed to tcpdump as a single argument, never
// through a shell, so quotes and the like are harmless.
const printableText = /^[^\p{Cc}]*$/u;

export const isValidPodSniffPod = (value: string) => dnsSubdomain.test(value);
// A kind (such as StatefulSet) and an object name.
const workloadPattern = /^[A-Za-z][A-Za-z0-9]{0,62}\/(.+)$/;

export const isValidPodSniffWorkload = (value: string) => {
  const match = workloadPattern.exec(value);

  return match !== null && dnsSubdomain.test(match[1]);
};

/**
 * The pods a capture covers: those of its workload, or its one pod.
 */
export const podSniffPods = (spec: Pick<PodSniffSpec, "pod" | "pods">): string[] => spec.pods ?? [spec.pod];

/**
 * What a capture is named by: its workload, such as "Deployment web", or its pod.
 */
export const podSniffTargetName = (spec: Pick<PodSniffSpec, "pod" | "workload">): string =>
  spec.workload ? spec.workload.replace("/", " ") : spec.pod;
export const isValidPodSniffInterface = (value: string) => interfaceName.test(value);
export const isValidPodSniffFilter = (value: string) =>
  value.length <= maxPodSniffFilterLength && printableText.test(value);
export const isValidPodSniffDuration = (value: number) =>
  Number.isInteger(value) && value >= 1 && value <= maxPodSniffDurationMinutes;
export const isValidPodSniffPacketLimit = (value: number) =>
  Number.isInteger(value) && value >= 1 && value <= maxPodSniffPacketLimit;
export const isValidWiresharkPath = (value: string) =>
  value.length > 0 && value.length <= 1024 && printableText.test(value);

export const isValidPodSniffViewer = (value: string): value is PodSniffViewer =>
  podSniffViewers.includes(value as PodSniffViewer);

export const isPodSniffExpired = (spec: Pick<PodSniffSpec, "expiresAt">, now = Date.now()) => spec.expiresAt <= now;

/**
 * Reads a capture out of the shell request's query, or returns `undefined`
 * when the request is not for one. Throws when it is, but a field is invalid.
 */
export function parsePodSniffQuery(searchParams: URLSearchParams): PodSniffSpec | undefined {
  const pod = searchParams.get(podSniffQueryKeys.pod);

  if (pod === null) {
    return undefined;
  }

  const namespace = searchParams.get(podSniffQueryKeys.namespace) ?? "";
  const image = searchParams.get(podSniffQueryKeys.image) ?? "";
  const iface = searchParams.get(podSniffQueryKeys.interface) ?? "";
  const filter = searchParams.get(podSniffQueryKeys.filter) || undefined;
  const durationMinutes = Number(searchParams.get(podSniffQueryKeys.durationMinutes));
  const rawPacketLimit = searchParams.get(podSniffQueryKeys.packetLimit);
  const packetLimit = rawPacketLimit ? Number(rawPacketLimit) : undefined;
  const wiresharkPath = searchParams.get(podSniffQueryKeys.wiresharkPath) || undefined;
  const expiresAt = Number(searchParams.get(podSniffQueryKeys.expiresAt));
  const viewer = searchParams.get(podSniffQueryKeys.viewer) || undefined;
  const rawPods = searchParams.get(podSniffQueryKeys.pods);
  const pods = rawPods ? rawPods.split(",") : undefined;
  const workload = searchParams.get(podSniffQueryKeys.workload) || undefined;

  if (!isValidTempShellNamespace(namespace)) {
    throw new Error(`Invalid namespace for a capture: ${JSON.stringify(namespace)}`);
  }

  if (!isValidPodSniffPod(pod)) {
    throw new Error(`Invalid pod name for a capture: ${JSON.stringify(pod)}`);
  }

  if (pods !== undefined) {
    if (pods.length > maxPodSniffPods) {
      throw new Error(`A capture covers at most ${maxPodSniffPods} pods`);
    }

    const invalid = pods.find((name) => !isValidPodSniffPod(name));

    if (invalid !== undefined) {
      throw new Error(`Invalid pod name for a capture: ${JSON.stringify(invalid)}`);
    }

    if (new Set(pods).size !== pods.length || !pods.includes(pod)) {
      throw new Error("A capture's pods must be different, and include its first pod");
    }

    if (viewer !== "app") {
      throw new Error("The traffic of several pods can only be shown in the app");
    }
  }

  if (workload !== undefined && !isValidPodSniffWorkload(workload)) {
    throw new Error(`Invalid workload for a capture: ${JSON.stringify(workload)}`);
  }

  if (!isValidTempShellImage(image)) {
    throw new Error(`Invalid image for a capture: ${JSON.stringify(image)}`);
  }

  if (!isValidPodSniffInterface(iface)) {
    throw new Error(`Invalid network interface for a capture: ${JSON.stringify(iface)}`);
  }

  if (filter !== undefined && !isValidPodSniffFilter(filter)) {
    throw new Error(`A capture filter must be printable text of at most ${maxPodSniffFilterLength} characters`);
  }

  if (!isValidPodSniffDuration(durationMinutes)) {
    throw new Error(`A capture's time limit must be 1 to ${maxPodSniffDurationMinutes} minutes`);
  }

  if (packetLimit !== undefined && !isValidPodSniffPacketLimit(packetLimit)) {
    throw new Error(`A capture's packet limit must be 1 to ${maxPodSniffPacketLimit}`);
  }

  if (wiresharkPath !== undefined && !isValidWiresharkPath(wiresharkPath)) {
    throw new Error("Invalid Wireshark path");
  }

  if (viewer !== undefined && !isValidPodSniffViewer(viewer)) {
    throw new Error(`Invalid viewer for a capture: ${JSON.stringify(viewer)}`);
  }

  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new Error("Invalid end time for a capture");
  }

  return {
    namespace,
    pod,
    ...(pods ? { pods } : {}),
    ...(workload ? { workload } : {}),
    image,
    interface: iface,
    filter,
    durationMinutes,
    packetLimit,
    wiresharkPath,
    ...(viewer ? { viewer } : {}),
    expiresAt,
  };
}
