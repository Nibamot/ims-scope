/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { observable } from "mobx";

export interface TempShellDialogState {
  namespace: string;
}

const tempShellDialogStateInjectable = getInjectable({
  id: "temp-shell-dialog-state",
  instantiate: () => observable.box<TempShellDialogState | undefined>(undefined),
});

export default tempShellDialogStateInjectable;
