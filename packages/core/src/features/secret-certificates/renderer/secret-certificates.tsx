/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { base64, formatDuration } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import { useEffect, useState } from "react";
import { DrawerItem, DrawerTitle } from "../../../renderer/components/drawer";
import { LocaleDate } from "../../../renderer/components/locale-date";
import { getCertificateExpiry, pemCertificateMarker } from "../common/certificate";
import requestParseCertificatesInjectable from "./request-parse-certificates.injectable";
import styles from "./secret-certificates.module.scss";

import type { CertificateExpiry, ParseCertificatesResult, ParsedCertificate } from "../common/certificate";
import type { RequestParseCertificates } from "./request-parse-certificates.injectable";

export interface SecretCertificatesProps {
  /**
   * Base64 encoded values by key, as in the data of a secret. The values that
   * hold a PEM certificate are shown.
   */
  data: Partial<Record<string, string>> | undefined;
}

interface Dependencies {
  requestParseCertificates: RequestParseCertificates;
}

interface KeyCertificates extends ParseCertificatesResult {
  key: string;
}

/**
 * The keys whose decoded value holds a PEM certificate, with that value.
 */
export function getPemEntries(data: SecretCertificatesProps["data"]): [string, string][] {
  const entries: [string, string][] = [];

  for (const [key, value] of Object.entries(data ?? {})) {
    if (!value) continue;

    try {
      const decoded = base64.decode(value);

      if (decoded.includes(pemCertificateMarker)) {
        entries.push([key, decoded]);
      }
    } catch {
      // Not base64: not a certificate either.
    }
  }

  return entries;
}

const expiryClassName: Record<CertificateExpiry, string | undefined> = {
  expired: styles.expired,
  expiring: styles.expiring,
  "not-yet-valid": styles.notYetValid,
  valid: undefined,
};

function describeExpiry(certificate: ParsedCertificate, expiry: CertificateExpiry, now: number) {
  const validTo = Date.parse(certificate.validTo);

  switch (expiry) {
    case "expired":
      return `expired ${formatDuration(now - validTo, false)} ago`;
    case "expiring":
      return `expires in ${formatDuration(validTo - now, false)}`;
    case "not-yet-valid":
      return "not valid yet";
    case "valid":
      return `expires in ${formatDuration(validTo - now, false)}`;
  }
}

function CertificateDetails({ certificate, now }: { certificate: ParsedCertificate; now: number }) {
  const expiry = getCertificateExpiry(certificate, now);

  return (
    <div className={styles.certificate} data-testid="secret-certificate">
      <DrawerItem name="Subject">{certificate.subject}</DrawerItem>
      <DrawerItem name="Issuer">{certificate.issuer}</DrawerItem>
      {certificate.dnsNames.length > 0 && (
        <DrawerItem name="DNS Names" className={styles.names}>
          {certificate.dnsNames.join(", ")}
        </DrawerItem>
      )}
      {certificate.ipAddresses.length > 0 && (
        <DrawerItem name="IP Addresses" className={styles.names}>
          {certificate.ipAddresses.join(", ")}
        </DrawerItem>
      )}
      <DrawerItem name="Serial Number" className={styles.names}>
        {certificate.serialNumber}
      </DrawerItem>
      <DrawerItem name="Valid From">
        <LocaleDate date={certificate.validFrom} />
      </DrawerItem>
      <DrawerItem name="Valid To">
        <LocaleDate date={certificate.validTo} />{" "}
        <span className={expiryClassName[expiry]} data-testid={`secret-certificate-expiry-${expiry}`}>
          ({describeExpiry(certificate, expiry, now)})
        </span>
      </DrawerItem>
      {certificate.isCertificateAuthority && <DrawerItem name="Certificate Authority">Yes</DrawerItem>}
      <DrawerItem name="SHA-256 Fingerprint" className={styles.names}>
        {certificate.fingerprintSha256}
      </DrawerItem>
    </div>
  );
}

function NonInjectedSecretCertificates({ data, requestParseCertificates }: SecretCertificatesProps & Dependencies) {
  const [parsed, setParsed] = useState<KeyCertificates[]>([]);
  // The values are compared rather than the object, which a caller may build
  // on every render.
  const dataKey = JSON.stringify(data ?? {});

  useEffect(() => {
    let cancelled = false;
    const entries = getPemEntries(data);

    if (!entries.length) {
      setParsed([]);

      return;
    }

    Promise.all(entries.map(async ([key, pem]) => ({ key, ...(await requestParseCertificates(pem)) }))).then(
      (results) => {
        if (!cancelled) setParsed(results);
      },
      () => {
        if (!cancelled) setParsed([]);
      },
    );

    return () => {
      cancelled = true;
    };
  }, [dataKey]);

  const shown = parsed.filter(({ certificates, failures }) => certificates.length || failures.length);

  if (!shown.length) {
    return null;
  }

  const now = Date.now();

  return (
    <div className="SecretCertificates" data-testid="secret-certificates">
      <DrawerTitle>Certificates</DrawerTitle>
      {shown.map(({ key, certificates, failures }) => (
        <div key={key}>
          <DrawerTitle size="sub-title">{key}</DrawerTitle>
          {certificates.map((certificate) => (
            <CertificateDetails
              key={`${certificate.fingerprintSha256}-${certificate.serialNumber}`}
              certificate={certificate}
              now={now}
            />
          ))}
          {failures.map(({ index, error }) => (
            <DrawerItem key={index} name={`Certificate ${index + 1}`} className={styles.failure}>
              {`Could not be parsed: ${error}`}
            </DrawerItem>
          ))}
        </div>
      ))}
    </div>
  );
}

export const SecretCertificates = withInjectables<Dependencies, SecretCertificatesProps>(
  NonInjectedSecretCertificates,
  {
    getProps: (di, props) => ({
      ...props,
      requestParseCertificates: di.inject(requestParseCertificatesInjectable),
    }),
  },
);
