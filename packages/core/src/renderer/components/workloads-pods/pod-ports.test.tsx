/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Pod } from "@nibamot/kube-object";
import { formatPodPort, getPodPortSearchFields, getPodPorts } from "./pod-ports";

const pod = new Pod({
  apiVersion: "v1",
  kind: "Pod",
  metadata: {
    name: "web",
    namespace: "default",
    resourceVersion: "1",
    uid: "web",
    selfLink: "/api/v1/namespaces/default/pods/web",
  },
  spec: {
    containers: [
      {
        name: "app",
        image: "app",
        ports: [
          { name: "http", containerPort: 8080 },
          { containerPort: 53, protocol: "UDP" },
        ],
      },
    ],
    initContainers: [
      { name: "migrate", image: "migrate", ports: [{ containerPort: 9999 }] },
      { name: "proxy", image: "proxy", restartPolicy: "Always", ports: [{ name: "admin", containerPort: 15000 }] },
    ],
  },
});

describe("pod ports", () => {
  it("lists the ports of the containers and the sidecars, not of the other init containers", () => {
    expect(getPodPorts(pod).map((port) => `${port.container}:${port.containerPort}`)).toEqual([
      "app:8080",
      "app:53",
      "proxy:15000",
    ]);
  });

  it("shows the protocol only when it is not TCP", () => {
    expect(getPodPorts(pod).map(formatPodPort)).toEqual(["8080", "53/UDP", "15000"]);
  });

  it("searches by number, protocol and name", () => {
    expect(getPodPortSearchFields(pod)).toEqual(
      expect.arrayContaining(["8080", "8080/TCP", "http", "53/UDP", "admin"]),
    );
  });
});
