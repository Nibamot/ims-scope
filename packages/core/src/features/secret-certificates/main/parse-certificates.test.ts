/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getCertificateExpiry } from "../common/certificate";
import { parseCertificates } from "./parse-certificates";

// A self-signed certificate made for this test, valid from 2026-11-29 for a
// century, for web.example.test, *.web.example.test and 10.0.0.1. Its private
// key was thrown away.
const certificate = [
  "-----BEGIN CERTIFICATE-----",
  "MIIClTCCAjugAwIBAgICEjQwCgYIKoZIzj0EAwIwNDEXMBUGA1UECgwOSU1TLVNj",
  "b3BlIFRlc3QxGTAXBgNVBAMMEHdlYi5leGFtcGxlLnRlc3QwIBcNMjYxMTI5MDk1",
  "MjMwWhgPMjEyNjExMDUwOTUyMzBaMDQxFzAVBgNVBAoMDklNUy1TY29wZSBUZXN0",
  "MRkwFwYDVQQDDBB3ZWIuZXhhbXBsZS50ZXN0MIIBSzCCAQMGByqGSM49AgEwgfcC",
  "AQEwLAYHKoZIzj0BAQIhAP////8AAAABAAAAAAAAAAAAAAAA////////////////",
  "MFsEIP////8AAAABAAAAAAAAAAAAAAAA///////////////8BCBaxjXYqjqT57Pr",
  "vVV2mIa8ZR0GsMxTsPY7zjw+J9JgSwMVAMSdNgiG5wSTamZ44ROdJreBn36QBEEE",
  "axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpZP40Li/hp/m47n60p8D54W",
  "K84zV2sxXs7LtkBoN79R9QIhAP////8AAAAA//////////+85vqtpxeehPO5ysL8",
  "YyVRAgEBA0IABNQAgXdmgifMFQdShG05TEkBSJM+u0kU3y8zhuMpDDcL9REscCXk",
  "Pn0dFguzl+5uZTSkVaKqEI27fzfTNw/DHIqjRzBFMDUGA1UdEQQuMCyCEHdlYi5l",
  "eGFtcGxlLnRlc3SCEioud2ViLmV4YW1wbGUudGVzdIcECgAAATAMBgNVHRMBAf8E",
  "AjAAMAoGCCqGSM49BAMCA0gAMEUCIQCTcNPAOCLvkwhyYzgK8WPaGTA0uwvhI12h",
  "hnbbLUIIMQIgG7YfD/Q7K+3dR5ocKPPXisknJXl2Nj+IiiNjtItez+c=",
  "-----END CERTIFICATE-----",
].join("\n");

describe("parseCertificates", () => {
  it("reads the fields of a certificate", () => {
    const { certificates, failures } = parseCertificates(certificate);

    expect(failures).toEqual([]);
    expect(certificates).toEqual([
      {
        subject: "CN=web.example.test, O=IMS-Scope Test",
        issuer: "CN=web.example.test, O=IMS-Scope Test",
        dnsNames: ["web.example.test", "*.web.example.test"],
        ipAddresses: ["10.0.0.1"],
        serialNumber: "1234",
        validFrom: "2026-11-29T09:52:30.000Z",
        validTo: "2126-11-05T09:52:30.000Z",
        isCertificateAuthority: false,
        fingerprintSha256: expect.stringMatching(/^3A:E7:0D:A9:/),
      },
    ]);
  });

  it("reads every certificate of a bundle, with text between them", () => {
    const { certificates } = parseCertificates(`leaf\n${certificate}\nintermediate\n${certificate}\n`);

    expect(certificates).toHaveLength(2);
  });

  it("reports a block that does not parse without dropping the others", () => {
    const broken = "-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----";
    const { certificates, failures } = parseCertificates(`${broken}\n${certificate}`);

    expect(certificates).toHaveLength(1);
    expect(failures).toEqual([{ index: 0, error: expect.any(String) }]);
  });

  it("parses nothing without a PEM certificate, or from a bundle that is too large", () => {
    expect(parseCertificates("just text")).toEqual({ certificates: [], failures: [] });
    expect(parseCertificates(`${certificate}${" ".repeat(1024 * 1024)}`)).toEqual({ certificates: [], failures: [] });
  });
});

describe("getCertificateExpiry", () => {
  const [parsed] = parseCertificates(certificate).certificates;
  const validTo = Date.parse("2126-11-05T09:52:30.000Z");
  const day = 24 * 60 * 60 * 1000;

  it("tells a valid, an expiring, an expired and a not yet valid certificate apart", () => {
    expect(getCertificateExpiry(parsed, validTo - 365 * day)).toBe("valid");
    expect(getCertificateExpiry(parsed, validTo - 10 * day)).toBe("expiring");
    expect(getCertificateExpiry(parsed, validTo + day)).toBe("expired");
    expect(getCertificateExpiry(parsed, Date.parse("2026-01-01T00:00:00.000Z"))).toBe("not-yet-valid");
  });
});
