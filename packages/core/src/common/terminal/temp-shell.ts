/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

/**
 * A temp shell is a short-lived pod, started in a namespace of the user's
 * choosing, that the terminal attaches to. It is created as a Job so that the
 * cluster removes it on its own once its time is up, even when the app quits
 * or crashes before it can clean up.
 */
export interface TempShellSpec {
  namespace: string;
  image: string;
  /**
   * The name of a secret in `namespace` to pull `image` with.
   */
  imagePullSecret?: string;
  ttlMinutes: number;
}

export const defaultTempShellImage = "docker.io/nicolaka/netshoot:latest";
export const defaultTempShellTtlMinutes = 60;
export const maxTempShellTtlMinutes = 24 * 60;

/**
 * Set on both the Job and its pod, so that leftovers are easy to find with a
 * label selector.
 */
export const tempShellLabel = "ims-scope.app/temp-shell";

/**
 * The query parameters a temp shell travels in, from the terminal tab to the
 * main process.
 */
export const tempShellQueryKeys = {
  namespace: "tempShellNamespace",
  image: "tempShellImage",
  imagePullSecret: "tempShellPullSecret",
  ttlMinutes: "tempShellTtl",
} as const;

export type TempShellQuery = Partial<Record<(typeof tempShellQueryKeys)[keyof typeof tempShellQueryKeys], string>>;

export const toTempShellQuery = (spec: TempShellSpec): TempShellQuery => ({
  [tempShellQueryKeys.namespace]: spec.namespace,
  [tempShellQueryKeys.image]: spec.image,
  ...(spec.imagePullSecret ? { [tempShellQueryKeys.imagePullSecret]: spec.imagePullSecret } : {}),
  [tempShellQueryKeys.ttlMinutes]: String(spec.ttlMinutes),
});

// RFC 1123 label, which is what both namespace and secret names must be.
const dnsLabel = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
// RFC 1123 subdomain, which is what a secret name must be.
const dnsSubdomain = /^(?=.{1,253}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
// No whitespace or control characters: anything else is left to the registry.
const imageReference = /^[^\s\p{Cc}]{1,512}$/u;

export const isValidTempShellNamespace = (value: string) => dnsLabel.test(value);
export const isValidTempShellPullSecret = (value: string) => dnsSubdomain.test(value);
export const isValidTempShellImage = (value: string) => imageReference.test(value);
export const isValidTempShellTtl = (value: number) =>
  Number.isInteger(value) && value >= 1 && value <= maxTempShellTtlMinutes;

/**
 * Reads a temp shell out of the shell request's query, or returns `undefined`
 * when the request is not for one. Throws when it is, but a field is invalid,
 * so that a malformed request never reaches the cluster.
 */
export function parseTempShellQuery(searchParams: URLSearchParams): TempShellSpec | undefined {
  const namespace = searchParams.get(tempShellQueryKeys.namespace);

  if (namespace === null) {
    return undefined;
  }

  const image = searchParams.get(tempShellQueryKeys.image) ?? "";
  const imagePullSecret = searchParams.get(tempShellQueryKeys.imagePullSecret) || undefined;
  const ttlMinutes = Number(searchParams.get(tempShellQueryKeys.ttlMinutes));

  if (!isValidTempShellNamespace(namespace)) {
    throw new Error(`Invalid namespace for a temp shell: ${JSON.stringify(namespace)}`);
  }

  if (!isValidTempShellImage(image)) {
    throw new Error(`Invalid image for a temp shell: ${JSON.stringify(image)}`);
  }

  if (imagePullSecret !== undefined && !isValidTempShellPullSecret(imagePullSecret)) {
    throw new Error(`Invalid image pull secret for a temp shell: ${JSON.stringify(imagePullSecret)}`);
  }

  if (!isValidTempShellTtl(ttlMinutes)) {
    throw new Error(`A temp shell's time limit must be 1 to ${maxTempShellTtlMinutes} minutes`);
  }

  return { namespace, image, imagePullSecret, ttlMinutes };
}
