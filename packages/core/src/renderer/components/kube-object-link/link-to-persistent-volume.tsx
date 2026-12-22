/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { persistentVolumeApiInjectable } from "@nibamot/kube-api-specifics";
import { stopPropagation } from "@nibamot/utilities";
import { withInjectables } from "@ogre-tools/injectable-react";
import getMaybeDetailsUrlInjectable, {
  type GetMaybeDetailsUrl,
} from "../kube-detail-params/get-maybe-details-url.injectable";
import { MaybeLink } from "../maybe-link";
import { WithTooltip } from "../with-tooltip";

import type { PersistentVolumeApi } from "@nibamot/kube-api";

interface Dependencies {
  getMaybeDetailsUrl: GetMaybeDetailsUrl;
  persistentVolumeApi: PersistentVolumeApi;
}

interface LinkToPersistentVolumeProps {
  name?: string;
}

function NonInjectedLinkToPersistentVolume({
  name,
  getMaybeDetailsUrl,
  persistentVolumeApi,
}: LinkToPersistentVolumeProps & Dependencies) {
  if (!name) return null;

  return (
    <MaybeLink
      key="link"
      to={getMaybeDetailsUrl(
        persistentVolumeApi.formatUrlForNotListing({
          name,
        }),
      )}
      onClick={stopPropagation}
    >
      <WithTooltip>{name}</WithTooltip>
    </MaybeLink>
  );
}

export const LinkToPersistentVolume = withInjectables<Dependencies, LinkToPersistentVolumeProps>(
  NonInjectedLinkToPersistentVolume,
  {
    getProps: (di, props) => ({
      ...props,
      getMaybeDetailsUrl: di.inject(getMaybeDetailsUrlInjectable),
      persistentVolumeApi: di.inject(persistentVolumeApiInjectable),
    }),
  },
);
