/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { withInjectables } from "@ogre-tools/injectable-react";
import openTempShellDialogInjectable from "../dock/temp-shell/open.injectable";
import { MenuItem } from "../menu";

import type { KubeObject } from "@nibamot/kube-object";

import type { OpenTempShellDialog } from "../dock/temp-shell/open.injectable";

export interface NamespaceTempShellMenuProps {
  object: KubeObject;
  toolbar: boolean;
}

interface Dependencies {
  openTempShellDialog: OpenTempShellDialog;
}

const NonInjectedNamespaceTempShellMenu = ({
  object,
  toolbar,
  openTempShellDialog,
}: NamespaceTempShellMenuProps & Dependencies) => (
  <MenuItem onClick={() => openTempShellDialog(object.getName())}>
    <Icon svg="ssh" interactive={toolbar} tooltip={toolbar && "Temp shell"} />
    <span className="title">Temp shell</span>
  </MenuItem>
);

export const NamespaceTempShellMenu = withInjectables<Dependencies, NamespaceTempShellMenuProps>(
  NonInjectedNamespaceTempShellMenu,
  {
    getProps: (di, props) => ({
      ...props,
      openTempShellDialog: di.inject(openTempShellDialogInjectable),
    }),
  },
);
