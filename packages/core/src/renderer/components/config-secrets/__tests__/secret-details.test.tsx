/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Secret, SecretType } from "@nibamot/kube-object";
import { base64 } from "@nibamot/utilities";
import { fireEvent } from "@testing-library/react";
import directoryForKubeConfigsInjectable from "../../../../common/app-paths/directory-for-kube-configs/directory-for-kube-configs.injectable";
import directoryForUserDataInjectable from "../../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import { Cluster } from "../../../../common/cluster/cluster";
import requestParseCertificatesInjectable from "../../../../features/secret-certificates/renderer/request-parse-certificates.injectable";
import hostedClusterInjectable from "../../../cluster-frame-context/hosted-cluster.injectable";
import { getDiForUnitTesting } from "../../../getDiForUnitTesting";
import storesAndApisCanBeCreatedInjectable from "../../../stores-apis-can-be-created.injectable";
import { renderFor } from "../../test-utils/renderFor";
import { SecretDetails } from "../secret-details";

import type { RenderResult } from "@testing-library/react";

vi.mock("../../kube-object-meta/kube-object-meta", () => ({
  KubeObjectMeta: () => null,
}));

describe("SecretDetails tests", () => {
  it("should show the visibility toggle when the secret value is ''", () => {
    const di = getDiForUnitTesting();
    const render = renderFor(di);

    di.override(directoryForUserDataInjectable, () => "/some-user-data");
    di.override(directoryForKubeConfigsInjectable, () => "/some-kube-configs");
    di.override(storesAndApisCanBeCreatedInjectable, () => true);

    di.override(
      hostedClusterInjectable,
      () =>
        new Cluster({
          contextName: "some-context-name",
          id: "some-cluster-id",
          kubeConfigPath: "/some-path-to-a-kubeconfig",
        }),
    );

    const secret = new Secret({
      apiVersion: "v1",
      kind: "secret",
      metadata: {
        name: "test",
        resourceVersion: "1",
        uid: "uid",
        namespace: "default",
        selfLink: "/api/v1/secrets/default/test",
      },
      data: {
        foobar: "",
      },
      type: SecretType.Opaque,
    });
    const result = render(<SecretDetails object={secret} />);

    expect(result.getByTestId("foobar-secret-entry").querySelector(".Icon")).toBeDefined();
  });

  it("shows the certificates a secret holds, marked when they have expired", async () => {
    const di = getDiForUnitTesting();
    const render = renderFor(di);
    const requestParseCertificates = vi.fn().mockResolvedValue({
      certificates: [
        {
          subject: "CN=web.example.test",
          issuer: "CN=Example CA",
          dnsNames: ["web.example.test"],
          ipAddresses: [],
          serialNumber: "1234",
          validFrom: "2020-01-01T00:00:00.000Z",
          validTo: "2021-01-01T00:00:00.000Z",
          isCertificateAuthority: false,
          fingerprintSha256: "AA:BB",
        },
      ],
      failures: [],
    });

    di.override(directoryForUserDataInjectable, () => "/some-user-data");
    di.override(directoryForKubeConfigsInjectable, () => "/some-kube-configs");
    di.override(storesAndApisCanBeCreatedInjectable, () => true);
    di.override(requestParseCertificatesInjectable, () => requestParseCertificates);
    di.override(
      hostedClusterInjectable,
      () =>
        new Cluster({
          contextName: "some-context-name",
          id: "some-cluster-id",
          kubeConfigPath: "/some-path-to-a-kubeconfig",
        }),
    );

    const pem = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
    const secret = new Secret({
      apiVersion: "v1",
      kind: "secret",
      metadata: {
        name: "tls",
        resourceVersion: "1",
        uid: "uid",
        namespace: "default",
        selfLink: "/api/v1/secrets/default/tls",
      },
      data: {
        "tls.crt": base64.encode(pem),
        "tls.key": base64.encode("not a certificate"),
      },
      type: SecretType.TLS,
    });
    const result = render(<SecretDetails object={secret} />);

    expect(await result.findByTestId("secret-certificate")).toHaveTextContent("CN=web.example.test");
    expect(result.getByTestId("secret-certificate-expiry-expired")).toBeDefined();
    expect(requestParseCertificates).toHaveBeenCalledTimes(1);
    expect(requestParseCertificates).toHaveBeenCalledWith(pem);
  });
});

describe("SecretDetails when the secret changes in the cluster", () => {
  let render: (ui: React.ReactElement) => RenderResult;

  function getSecret(
    data: Partial<Record<string, string>>,
    resourceVersion = "1",
    annotations?: Partial<Record<string, string>>,
  ) {
    return new Secret({
      apiVersion: "v1",
      kind: "secret",
      metadata: {
        name: "test",
        resourceVersion,
        uid: "uid",
        namespace: "default",
        selfLink: "/api/v1/secrets/default/test",
        annotations,
      },
      data,
      type: SecretType.Opaque,
    });
  }

  const textareaOf = (result: RenderResult, key: string) =>
    result.getByTestId(`${key}-secret-entry`).querySelector("textarea") as HTMLTextAreaElement;
  // The last icon of an entry toggles its value: the first one copies it.
  const revealIconOf = (result: RenderResult, key: string) =>
    Array.from(result.getByTestId(`${key}-secret-entry`).querySelectorAll(".Icon")).at(-1) as HTMLElement;

  beforeEach(() => {
    const di = getDiForUnitTesting();

    render = renderFor(di);
    di.override(directoryForUserDataInjectable, () => "/some-user-data");
    di.override(directoryForKubeConfigsInjectable, () => "/some-kube-configs");
    di.override(storesAndApisCanBeCreatedInjectable, () => true);
    di.override(
      hostedClusterInjectable,
      () =>
        new Cluster({
          contextName: "some-context-name",
          id: "some-cluster-id",
          kubeConfigPath: "/some-path-to-a-kubeconfig",
        }),
    );
  });

  it("shows the data of the newest object", () => {
    const result = render(<SecretDetails object={getSecret({ password: base64.encode("hunter2") })} />);

    // The store builds a new object for every change that comes from the watch.
    result.rerender(
      <SecretDetails object={getSecret({ password: base64.encode("hunter3"), user: base64.encode("admin") }, "2")} />,
    );

    expect(textareaOf(result, "password")).toHaveValue(base64.encode("hunter3"));
    expect(textareaOf(result, "user")).toHaveValue(base64.encode("admin"));
  });

  it("keeps an unsaved edit and the shown values when only the metadata changes", () => {
    const data = { password: base64.encode("hunter2"), user: base64.encode("admin") };
    const result = render(<SecretDetails object={getSecret(data)} />);

    fireEvent.click(revealIconOf(result, "user"));
    fireEvent.change(textareaOf(result, "password"), { target: { value: base64.encode("edited") } });
    result.rerender(<SecretDetails object={getSecret({ ...data }, "2", { "example.com/touched": "yes" })} />);

    expect(textareaOf(result, "password")).toHaveValue(base64.encode("edited"));
    expect(textareaOf(result, "user")).toHaveValue("admin");
  });

  it("replaces an unsaved edit and hides the shown values when the data changes", () => {
    const data = { password: base64.encode("hunter2"), user: base64.encode("admin") };
    const result = render(<SecretDetails object={getSecret(data)} />);

    fireEvent.click(revealIconOf(result, "user"));
    fireEvent.change(textareaOf(result, "password"), { target: { value: base64.encode("edited") } });
    result.rerender(<SecretDetails object={getSecret({ ...data, password: base64.encode("hunter3") }, "2")} />);

    expect(textareaOf(result, "password")).toHaveValue(base64.encode("hunter3"));
    expect(textareaOf(result, "user")).toHaveValue(base64.encode("admin"));
  });
});
