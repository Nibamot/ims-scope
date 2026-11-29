/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

/**
 * One X.509 certificate of a PEM bundle, as the main process parsed it.
 */
export interface ParsedCertificate {
  subject: string;
  issuer: string;
  dnsNames: string[];
  ipAddresses: string[];
  serialNumber: string;
  /** ISO 8601 */
  validFrom: string;
  /** ISO 8601 */
  validTo: string;
  isCertificateAuthority: boolean;
  fingerprintSha256: string;
}

export interface CertificateParseFailure {
  /** The position of the PEM block in its bundle, from 0. */
  index: number;
  error: string;
}

export interface ParseCertificatesResult {
  certificates: ParsedCertificate[];
  failures: CertificateParseFailure[];
}

export const pemCertificateMarker = "-----BEGIN CERTIFICATE-----";

/** A bundle larger than this is not parsed. */
export const maxPemBundleLength = 1024 * 1024;

/** No more than this many certificates of one bundle are parsed. */
export const maxCertificatesPerBundle = 100;

export type CertificateExpiry = "expired" | "expiring" | "valid" | "not-yet-valid";

/** How long before its end a certificate counts as expiring. */
export const expiringWithinMs = 30 * 24 * 60 * 60 * 1000;

export function getCertificateExpiry(certificate: ParsedCertificate, now: number): CertificateExpiry {
  const validFrom = Date.parse(certificate.validFrom);
  const validTo = Date.parse(certificate.validTo);

  if (validTo <= now) {
    return "expired";
  }

  if (validFrom > now) {
    return "not-yet-valid";
  }

  if (validTo - now <= expiringWithinMs) {
    return "expiring";
  }

  return "valid";
}
