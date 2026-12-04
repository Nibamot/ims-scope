/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import createStorageInjectable from "../../../utils/create-storage/create-storage.injectable";

export const defaultDrawerWidth = 725;

export interface DrawerStorage {
  width: number;
  /** Whether a drawer that can fill the window does so. */
  maximized?: boolean;
}

const drawerStorageInjectable = getInjectable({
  id: "drawer-storage",

  instantiate: (di) => {
    const createStorage = di.inject(createStorageInjectable);

    return createStorage<DrawerStorage>("drawer", {
      width: defaultDrawerWidth,
      maximized: false,
    });
  },
});

export default drawerStorageInjectable;
