/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Container, EphemeralContainer, Pod } from "@nibamot/kube-object";

export function findOptimalDefaultContainerOfPod(pod: Pod): Container | EphemeralContainer {
  return findOptimalDefaultContainer(pod.getAllContainers(), pod.getAnnotations(true));
}

const defaultContainerAnnotation = "kubectl.kubernetes.io/default-container=";

/**
 * The container the `kubectl.kubernetes.io/default-container` annotation of a
 * pod names, taken from the annotations as `Pod.getAnnotations(true)` returns
 * them, or `undefined` when the pod has no such annotation.
 */
export function getAnnotatedDefaultContainerName(annotations: string[]): string | undefined {
  return (
    annotations.find((s) => s.startsWith(defaultContainerAnnotation))?.substring(defaultContainerAnnotation.length) ||
    undefined
  );
}

export function getAnnotatedDefaultContainerNameOfPod(pod: Pod): string | undefined {
  return getAnnotatedDefaultContainerName(pod.getAnnotations(true));
}

export function findOptimalDefaultContainer(
  containers: (Container | EphemeralContainer)[],
  annotations: string[],
): Container | EphemeralContainer {
  const defaultContainer = getAnnotatedDefaultContainerName(annotations);

  if (defaultContainer) {
    const container = containers.find((container) => container.name == defaultContainer);
    if (container) {
      return container;
    }
  }
  return containers[0];
}
