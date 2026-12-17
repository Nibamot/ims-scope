/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { formatDuration } from "@nibamot/utilities";

import type { ParsedCertificate } from "../../secret-certificates/common/certificate";
import type { Problem } from "./problem";

/** The certificate a TLS secret serves, without anything else the secret holds. */
export interface TlsCertificate {
  name: string;
  namespace: string;
  selfLink: string;
  certificate: Pick<ParsedCertificate, "subject" | "dnsNames" | "validFrom" | "validTo">;
}

const day = 24 * 60 * 60 * 1000;

/** No certificate counts as expiring earlier than this. */
export const expiringWithinMs = 30 * day;

/**
 * The part of its lifetime a certificate has left when it counts as expiring. cert-manager renews
 * with a third left, so one that gets below a quarter was not renewed; and a certificate issued
 * for a day is not expiring all its life.
 */
export const expiringLifetimeFraction = 1 / 4;

export function certificateProblems(certificates: TlsCertificate[], now: Date): Problem[] {
  return certificates.flatMap(({ name, namespace, selfLink, certificate }) => {
    const validFrom = Date.parse(certificate.validFrom);
    const validTo = Date.parse(certificate.validTo);
    const left = validTo - now.getTime();
    const servedName = certificate.dnsNames[0] ?? certificate.subject;
    const problem = (severity: Problem["severity"], label: string, summary: string): Problem[] => [
      {
        key: `Secret/${namespace}/${name}/${label}`,
        area: "certificates",
        severity,
        kind: "Secret",
        name,
        namespace,
        label,
        summary,
        selfLink,
      },
    ];

    if (left <= 0) {
      return problem("error", "Expired", `The certificate for ${servedName} expired ${formatDuration(-left)} ago.`);
    }

    if (validFrom > now.getTime()) {
      return problem(
        "error",
        "Not valid yet",
        `The certificate for ${servedName} is only valid in ${formatDuration(validFrom - now.getTime())}.`,
      );
    }

    if (left <= Math.min(expiringWithinMs, (validTo - validFrom) * expiringLifetimeFraction)) {
      return problem("warning", "Expiring", `The certificate for ${servedName} expires in ${formatDuration(left)}.`);
    }

    return [];
  });
}
