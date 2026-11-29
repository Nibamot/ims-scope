/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { ingressClassApiInjectable } from "@nibamot/kube-api-specifics";
import { stopPropagation } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import getMaybeDetailsUrlInjectable, {
  type GetMaybeDetailsUrl,
} from "../kube-detail-params/get-maybe-details-url.injectable";
import { MaybeLink } from "../maybe-link";
import { WithTooltip } from "../with-tooltip";

import type { IngressClassApi } from "@nibamot/kube-api";

interface Dependencies {
  getMaybeDetailsUrl: GetMaybeDetailsUrl;
  ingressClassApi: IngressClassApi;
}

interface LinkToIngressClassProps {
  name?: string;
}

function NonInjectedLinkToIngressClass({
  name,
  getMaybeDetailsUrl,
  ingressClassApi,
}: LinkToIngressClassProps & Dependencies) {
  if (!name) return null;

  return (
    <MaybeLink
      key="link"
      to={getMaybeDetailsUrl(
        ingressClassApi.formatUrlForNotListing({
          name,
        }),
      )}
      onClick={stopPropagation}
    >
      <WithTooltip>{name}</WithTooltip>
    </MaybeLink>
  );
}

export const LinkToIngressClass = withInjectables<Dependencies, LinkToIngressClassProps>(
  NonInjectedLinkToIngressClass,
  {
    getProps: (di, props) => ({
      ...props,
      getMaybeDetailsUrl: di.inject(getMaybeDetailsUrlInjectable),
      ingressClassApi: di.inject(ingressClassApiInjectable),
    }),
  },
);
