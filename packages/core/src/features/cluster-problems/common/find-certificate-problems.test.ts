/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { describe, expect, it } from "vitest";
import { certificateProblems } from "./find-certificate-problems";

const now = new Date("2026-12-17T12:00:00Z");
const day = 24 * 60 * 60 * 1000;

/** A certificate issued `age` days ago that ends in `left` days. */
const certificate = (age: number, left: number) => ({
  name: "web-tls",
  namespace: "shop",
  selfLink: "/api/v1/namespaces/shop/secrets/web-tls",
  certificate: {
    subject: "CN=web",
    dnsNames: ["shop.example.test"],
    validFrom: new Date(now.getTime() - age * day).toISOString(),
    validTo: new Date(now.getTime() + left * day).toISOString(),
  },
});

const labelsOf = (age: number, left: number) =>
  certificateProblems([certificate(age, left)], now).map(({ severity, label }) => [severity, label]);

describe("certificateProblems", () => {
  it("reports an expired certificate as an error that opens its secret", () => {
    expect(certificateProblems([certificate(100, -2)], now)).toEqual([
      expect.objectContaining({
        area: "certificates",
        severity: "error",
        kind: "Secret",
        name: "web-tls",
        namespace: "shop",
        label: "Expired",
        summary: "The certificate for shop.example.test expired 2d ago.",
        selfLink: "/api/v1/namespaces/shop/secrets/web-tls",
      }),
    ]);
  });

  it("reports a certificate that is not valid yet", () => {
    expect(labelsOf(-1, 90)).toEqual([["error", "Not valid yet"]]);
  });

  it("warns a month before the end of a certificate issued for a year", () => {
    expect(labelsOf(334, 31)).toEqual([]);
    expect(labelsOf(336, 29)).toEqual([["warning", "Expiring"]]);
  });

  it("leaves a 90 day certificate the time to be renewed with a third left", () => {
    expect(labelsOf(62, 28)).toEqual([]);
    expect(labelsOf(70, 20)).toEqual([["warning", "Expiring"]]);
  });

  it("does not warn about a certificate for a day all its life", () => {
    expect(labelsOf(0.5, 0.5)).toEqual([]);
    expect(labelsOf(0.9, 0.1)).toEqual([["warning", "Expiring"]]);
  });
});
