/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { loggerInjectionToken } from "@nibamot/logger";
import { getInjectable } from "@ogre-tools/injectable";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import caCertificatesInjectable from "../../../common/certificate/ca-certificates.injectable";
import { resolveSystemProxyInjectionToken } from "../../../common/utils/resolve-system-proxy/resolve-system-proxy-injection-token";
import httpsAgentInjectable from "../../../main/fetch/https-agent.injectable";
import userPreferencesStateInjectable from "../../user-preferences/common/state.injectable";
import { proxyUriFromPacResult } from "./request-latest-release";

import type { UpdateCheckFetch } from "./request-latest-release";

/**
 * The fetch behind the update check. The proxy set in Preferences wins (the
 * shared HTTPS agent applies it), otherwise the system proxy that Electron
 * resolves for the URL is used, otherwise the request goes direct.
 */
const updateCheckFetchInjectable = getInjectable({
  id: "update-check-fetch",
  instantiate: (di): UpdateCheckFetch => {
    const httpsAgent = di.inject(httpsAgentInjectable);
    const resolveSystemProxy = di.inject(resolveSystemProxyInjectionToken);
    const userPreferencesState = di.inject(userPreferencesStateInjectable);
    const ca = di.inject(caCertificatesInjectable);
    const logger = di.inject(loggerInjectionToken);

    return async (url, init) => {
      let systemProxy: string | undefined;

      if (!userPreferencesState.httpsProxy) {
        try {
          systemProxy = proxyUriFromPacResult(await resolveSystemProxy(url));
        } catch (error) {
          logger.warn(`[UPDATE-CHECK]: could not resolve the system proxy, connecting directly: ${String(error)}`);
        }
      }

      const connect = { ca, rejectUnauthorized: !userPreferencesState.allowUntrustedCAs };
      const proxyAgent = systemProxy ? new ProxyAgent({ uri: systemProxy, connect, proxyTls: connect }) : undefined;

      try {
        const response = await undiciFetch(url, { ...init, dispatcher: proxyAgent ?? httpsAgent() });
        const body = await response.text();

        return {
          status: response.status,
          statusText: response.statusText,
          json: async () => JSON.parse(body) as unknown,
        };
      } finally {
        void proxyAgent?.close();
      }
    };
  },
  causesSideEffects: true,
});

export default updateCheckFetchInjectable;
