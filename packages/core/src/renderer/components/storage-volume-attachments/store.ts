/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { KubeObjectStore } from "../../../common/k8s-api/kube-object.store";

import type { VolumeAttachmentApi } from "@nibamot/kube-api";
import type { VolumeAttachment } from "@nibamot/kube-object";

export class VolumeAttachmentStore extends KubeObjectStore<VolumeAttachment, VolumeAttachmentApi> {}
