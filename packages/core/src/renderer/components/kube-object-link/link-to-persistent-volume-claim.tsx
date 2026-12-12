/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { persistentVolumeClaimApiInjectable } from "@nibamot/kube-api-specifics";
import { stopPropagation } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import getMaybeDetailsUrlInjectable, {
  type GetMaybeDetailsUrl,
} from "../kube-detail-params/get-maybe-details-url.injectable";
import { MaybeLink } from "../maybe-link";
import { WithTooltip } from "../with-tooltip";

import type { PersistentVolumeClaimApi } from "@nibamot/kube-api";

interface Dependencies {
  getMaybeDetailsUrl: GetMaybeDetailsUrl;
  persistentVolumeClaimApi: PersistentVolumeClaimApi;
}

interface LinkToPersistentVolumeClaimProps {
  name?: string;
  namespace?: string;
}

function NonInjectedLinkToPersistentVolumeClaim({
  name,
  namespace,
  getMaybeDetailsUrl,
  persistentVolumeClaimApi,
}: LinkToPersistentVolumeClaimProps & Dependencies) {
  if (!name || !namespace) return null;

  return (
    <MaybeLink
      key="link"
      to={getMaybeDetailsUrl(
        persistentVolumeClaimApi.formatUrlForNotListing({
          name,
          namespace,
        }),
      )}
      onClick={stopPropagation}
    >
      <WithTooltip>{name}</WithTooltip>
    </MaybeLink>
  );
}

export const LinkToPersistentVolumeClaim = withInjectables<Dependencies, LinkToPersistentVolumeClaimProps>(
  NonInjectedLinkToPersistentVolumeClaim,
  {
    getProps: (di, props) => ({
      ...props,
      getMaybeDetailsUrl: di.inject(getMaybeDetailsUrlInjectable),
      persistentVolumeClaimApi: di.inject(persistentVolumeClaimApiInjectable),
    }),
  },
);
