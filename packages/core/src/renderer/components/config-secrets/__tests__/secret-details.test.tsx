/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Secret, SecretType } from "@nibamot/kube-object";
import { base64 } from "@nibamot/utilities";
import directoryForKubeConfigsInjectable from "../../../../common/app-paths/directory-for-kube-configs/directory-for-kube-configs.injectable";
import directoryForUserDataInjectable from "../../../../common/app-paths/directory-for-user-data/directory-for-user-data.injectable";
import { Cluster } from "../../../../common/cluster/cluster";
import requestParseCertificatesInjectable from "../../../../features/secret-certificates/renderer/request-parse-certificates.injectable";
import hostedClusterInjectable from "../../../cluster-frame-context/hosted-cluster.injectable";
import { getDiForUnitTesting } from "../../../getDiForUnitTesting";
import storesAndApisCanBeCreatedInjectable from "../../../stores-apis-can-be-created.injectable";
import { renderFor } from "../../test-utils/renderFor";
import { SecretDetails } from "../secret-details";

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
