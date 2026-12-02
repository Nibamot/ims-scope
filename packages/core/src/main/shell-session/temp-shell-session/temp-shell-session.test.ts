/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { tempShellLabel } from "../../../common/terminal/temp-shell";
import { buildTempShellJob, classifyTempShellPod, describeError } from "./temp-shell-session";

import type { V1Pod } from "@kubernetes/client-node";

describe("temp shell job", () => {
  const job = buildTempShellJob("temp-shell-abc12345", {
    namespace: "team-a",
    image: "docker.io/nicolaka/netshoot:latest",
    imagePullSecret: "regcred",
    ttlMinutes: 45,
  });

  it("is removed by the cluster once its time limit runs out", () => {
    expect(job.spec?.activeDeadlineSeconds).toBe(45 * 60);
    expect(job.spec?.ttlSecondsAfterFinished).toBe(0);
    expect(job.spec?.backoffLimit).toBe(0);
    expect(job.spec?.template.spec?.restartPolicy).toBe("Never");
  });

  it("runs in the chosen namespace with the chosen image and pull secret", () => {
    const podSpec = job.spec?.template.spec;

    expect(job.metadata?.namespace).toBe("team-a");
    expect(podSpec?.containers[0].image).toBe("docker.io/nicolaka/netshoot:latest");
    expect(podSpec?.imagePullSecrets).toEqual([{ name: "regcred" }]);
  });

  it("has no pull secret unless one was chosen", () => {
    const withoutSecret = buildTempShellJob("temp-shell-abc12345", {
      namespace: "team-a",
      image: "busybox",
      ttlMinutes: 5,
    });

    expect(withoutSecret.spec?.template.spec?.imagePullSecrets).toBeUndefined();
  });

  it("is an interactive, unprivileged shell without a service account token", () => {
    const podSpec = job.spec?.template.spec;
    const [container] = podSpec?.containers ?? [];

    expect(podSpec?.automountServiceAccountToken).toBe(false);
    expect(container).toMatchObject({ name: "shell", stdin: true, stdinOnce: true, tty: true });
    expect(container.securityContext).toBeUndefined();
  });

  it("labels both the job and its pod so the pod can be found", () => {
    expect(job.metadata?.labels?.[tempShellLabel]).toBe("temp-shell-abc12345");
    expect(job.spec?.template.metadata?.labels?.[tempShellLabel]).toBe("temp-shell-abc12345");
  });
});

describe("temp shell pod state", () => {
  const pod = (status: V1Pod["status"]): V1Pod => ({ status });

  it("is ready once running", () => {
    expect(classifyTempShellPod(pod({ phase: "Running" }))).toEqual({ state: "ready" });
  });

  it("keeps waiting while the image is pulled", () => {
    expect(
      classifyTempShellPod(
        pod({
          phase: "Pending",
          containerStatuses: [
            {
              name: "shell",
              image: "busybox",
              imageID: "",
              ready: false,
              restartCount: 0,
              state: { waiting: { reason: "ContainerCreating" } },
            },
          ],
        }),
      ),
    ).toBeUndefined();
  });

  it("fails at once when the image cannot be pulled", () => {
    expect(
      classifyTempShellPod(
        pod({
          phase: "Pending",
          containerStatuses: [
            {
              name: "shell",
              image: "registry.example.com/private:1",
              imageID: "",
              ready: false,
              restartCount: 0,
              state: { waiting: { reason: "ImagePullBackOff", message: "unauthorized" } },
            },
          ],
        }),
      ),
    ).toEqual({ state: "failed", reason: "ImagePullBackOff: unauthorized" });
  });

  it("fails with the exit code when the shell stopped before attaching", () => {
    expect(
      classifyTempShellPod(
        pod({
          phase: "Failed",
          containerStatuses: [
            {
              name: "shell",
              image: "busybox",
              imageID: "",
              ready: false,
              restartCount: 0,
              state: { terminated: { reason: "Error", exitCode: 127 } },
            },
          ],
        }),
      ),
    ).toEqual({ state: "failed", reason: "Error (exit code 127)" });
  });

  it("keeps waiting while the pod cannot be scheduled", () => {
    expect(
      classifyTempShellPod(
        pod({
          phase: "Pending",
          conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable" }],
        }),
      ),
    ).toBeUndefined();
  });
});

describe("describeError", () => {
  it("shows the status message of an API error whose body is JSON text", () => {
    const error = Object.assign(new Error("HTTP-Code: 403 Message: Unknown API Status Code! Body: ..."), {
      code: 403,
      body: JSON.stringify({ kind: "Status", message: 'jobs.batch is forbidden: User "dev" cannot create' }),
    });

    expect(describeError(error)).toBe('jobs.batch is forbidden: User "dev" cannot create');
  });

  it("shows the status message of an API error whose body is an object", () => {
    expect(describeError({ body: { message: 'namespaces "gone" not found' } })).toBe('namespaces "gone" not found');
  });

  it("shows the message of any other error without an Error prefix", () => {
    expect(describeError(new Error("ImagePullBackOff: unauthorized"))).toBe("ImagePullBackOff: unauthorized");
  });
});
