/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { CoreV1Api } from "@kubernetes/client-node";
import Joi from "joi";
import execFileInjectable from "../../../common/fs/exec-file.injectable";
import { apiPrefix } from "../../../common/vars";
import loadProxyKubeconfigInjectable from "../../../main/cluster/load-proxy-kubeconfig.injectable";
import kubeconfigManagerInjectable from "../../../main/kubeconfig-manager/kubeconfig-manager.injectable";
import createKubectlInjectable from "../../../main/kubectl/create-kubectl.injectable";
import withLensProxyCredentialEnvInjectable from "../../../main/lens-proxy/with-lens-proxy-credential-env.injectable";
import { payloadValidatedClusterRoute } from "../../../main/router/route";
import { getRouteInjectable } from "../../../main/router/router.injectable";
import { debugContainerReferenceError, debugContainerStopScript } from "../common/debug-container";
import { stillRunningMessage, waitForContainerToStop } from "./wait-for-stop";

import type { DebugContainerReference } from "../common/debug-container";

const stopDebugContainerPayloadValidator = Joi.object<DebugContainerReference>({
  namespace: Joi.string().required(),
  pod: Joi.string().required(),
  container: Joi.string().required(),
}).custom((reference: DebugContainerReference, helpers) => {
  const error = debugContainerReferenceError(reference);

  return error ? helpers.message({ custom: error }) : reference;
});

const stopDebugContainerRouteInjectable = getRouteInjectable({
  id: "stop-debug-container-route",
  instantiate: (di) => {
    const createKubectl = di.inject(createKubectlInjectable);
    const execFile = di.inject(execFileInjectable);
    const withProxyCredentialEnv = di.inject(withLensProxyCredentialEnvInjectable);

    return payloadValidatedClusterRoute({
      method: "post",
      path: `${apiPrefix}/debug-containers/stop`,
      payloadValidator: stopDebugContainerPayloadValidator,
    })(async ({ cluster, payload }) => {
      const kubectl = createKubectl(cluster.version.get());
      const kubeconfigPath = await di.inject(kubeconfigManagerInjectable, cluster).ensurePath();
      const result = await execFile(
        await kubectl.getPath(),
        [
          "--kubeconfig",
          kubeconfigPath,
          "exec",
          "--namespace",
          payload.namespace,
          payload.pod,
          `--container=${payload.container}`,
          "--",
          "sh",
          "-c",
          debugContainerStopScript,
        ],
        {
          timeout: 15_000,
          windowsHide: true,
          env: withProxyCredentialEnv({ ...process.env }),
        },
      );

      if (!result.callWasSuccessful) {
        return { statusCode: 400, error: { message: result.error.stderr.trim() || result.error.message } };
      }

      // The script only signals the main process, which may ignore it.
      const coreApi = (await di.inject(loadProxyKubeconfigInjectable, cluster)()).makeApiClient(CoreV1Api);
      const stopped = await waitForContainerToStop({
        readPod: () => coreApi.readNamespacedPod({ name: payload.pod, namespace: payload.namespace }),
        container: payload.container,
      });

      if (!stopped) {
        return { statusCode: 409, error: { message: stillRunningMessage(payload.container) } };
      }

      return { response: {} };
    });
  },
});

export default stopDebugContainerRouteInjectable;
