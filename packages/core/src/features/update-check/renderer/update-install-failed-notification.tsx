/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";

import type { UpdateInstallFailed } from "../common/channels";

export interface UpdateInstallFailedNotificationProps {
  productName: string;
  failure: UpdateInstallFailed;
  onDownload: () => void;
  onDismiss: () => void;
}

export const UpdateInstallFailedNotification = ({
  productName,
  failure,
  onDownload,
  onDismiss,
}: UpdateInstallFailedNotificationProps) => (
  <div className="flex flex-col gap-2" data-testid="update-install-failed-notification">
    <p>
      {productName} could not download version {failure.version}: {failure.error}
    </p>
    <p>You can download it from the release page and install it yourself.</p>
    <div className="flex flex-wrap gap-2">
      <Button primary label="Download" onClick={onDownload} data-testid="update-install-failed-download" />
      <Button plain label="Dismiss" onClick={onDismiss} data-testid="update-install-failed-dismiss" />
    </div>
  </div>
);
