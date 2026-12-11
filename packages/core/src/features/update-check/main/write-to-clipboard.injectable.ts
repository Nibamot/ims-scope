/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { getInjectable } from "@ogre-tools/injectable";
import { clipboard } from "electron";

export type WriteToClipboard = (text: string) => void;

const writeToClipboardInjectable = getInjectable({
  id: "update-check-write-to-clipboard",
  instantiate: (): WriteToClipboard => (text) => clipboard.writeText(text),
  causesSideEffects: true,
});

export default writeToClipboardInjectable;
