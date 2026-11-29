/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { X509Certificate } from "node:crypto";
import { maxCertificatesPerBundle, maxPemBundleLength } from "../common/certificate";

import type { ParseCertificatesResult, ParsedCertificate } from "../common/certificate";

const pemBlock = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/**
 * Node writes a distinguished name one attribute per line, `CN=example.com`
 * then `O=Example`. Shown on one line, most specific first, as openssl does.
 */
function formatDistinguishedName(name: string): string {
  return name
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean)
    .reverse()
    .join(", ");
}

/**
 * Node writes the subject alternative names as `DNS:a.example, IP Address:10.0.0.1`.
 */
function parseSubjectAltName(subjectAltName: string | undefined) {
  const dnsNames: string[] = [];
  const ipAddresses: string[] = [];

  for (const entry of subjectAltName?.split(/,\s*/) ?? []) {
    if (entry.startsWith("DNS:")) {
      dnsNames.push(entry.slice("DNS:".length));
    } else if (entry.startsWith("IP Address:")) {
      ipAddresses.push(entry.slice("IP Address:".length));
    }
  }

  return { dnsNames, ipAddresses };
}

function toParsedCertificate(certificate: X509Certificate): ParsedCertificate {
  return {
    subject: formatDistinguishedName(certificate.subject),
    issuer: formatDistinguishedName(certificate.issuer),
    ...parseSubjectAltName(certificate.subjectAltName),
    serialNumber: certificate.serialNumber,
    validFrom: certificate.validFromDate.toISOString(),
    validTo: certificate.validToDate.toISOString(),
    isCertificateAuthority: certificate.ca,
    fingerprintSha256: certificate.fingerprint256,
  };
}

/**
 * Parses each certificate of a PEM bundle. A block that does not parse is
 * reported as a failure and does not stop the others.
 */
export function parseCertificates(pem: string): ParseCertificatesResult {
  const result: ParseCertificatesResult = { certificates: [], failures: [] };

  if (typeof pem !== "string" || pem.length > maxPemBundleLength) {
    return result;
  }

  const blocks = pem.match(pemBlock)?.slice(0, maxCertificatesPerBundle) ?? [];

  blocks.forEach((block, index) => {
    try {
      result.certificates.push(toParsedCertificate(new X509Certificate(block)));
    } catch (error) {
      result.failures.push({ index, error: error instanceof Error ? error.message : String(error) });
    }
  });

  return result;
}
