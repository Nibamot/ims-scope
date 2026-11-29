/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { WithTooltip } from "../with-tooltip";

import type { ContainerPort, Pod } from "@nibamot/kube-object";

export interface PodPort extends ContainerPort {
  container: string;
}

/**
 * The ports a pod declares: those of its containers and of its sidecars, the
 * init containers that keep running beside them (`restartPolicy: Always`).
 */
export function getPodPorts(pod: Pod): PodPort[] {
  const containers = [
    ...pod.getContainers(),
    ...pod.getInitContainers().filter((container) => container.restartPolicy === "Always"),
  ];

  return containers.flatMap((container) =>
    (container.ports ?? []).map((port) => ({ ...port, container: container.name })),
  );
}

export function formatPodPort(port: ContainerPort): string {
  const protocol = port.protocol ?? "TCP";

  return protocol === "TCP" ? `${port.containerPort}` : `${port.containerPort}/${protocol}`;
}

/**
 * The words the search of a pods list matches a port by: its number, its
 * name and its protocol.
 */
export function getPodPortSearchFields(pod: Pod): string[] {
  return getPodPorts(pod).flatMap((port) => [
    `${port.containerPort}`,
    `${port.containerPort}/${port.protocol ?? "TCP"}`,
    ...(port.name ? [port.name] : []),
  ]);
}

function describePort(port: PodPort): string {
  const name = port.name ? `${port.name}: ` : "";

  return `${name}${port.containerPort}/${port.protocol ?? "TCP"} (${port.container})`;
}

export interface PodPortsProps {
  pod: Pod;
}

export function PodPorts({ pod }: PodPortsProps) {
  const ports = getPodPorts(pod);

  if (!ports.length) {
    return null;
  }

  return (
    <WithTooltip
      tooltip={
        <>
          {ports.map((port) => (
            <div key={`${port.container}-${port.containerPort}-${port.protocol ?? "TCP"}`}>{describePort(port)}</div>
          ))}
        </>
      }
    >
      {ports.map(formatPodPort).join(", ")}
    </WithTooltip>
  );
}
