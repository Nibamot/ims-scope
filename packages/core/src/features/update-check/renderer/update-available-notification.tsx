/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";

import type { UpdateAvailable } from "../common/channels";

export interface UpdateAvailableNotificationProps {
  productName: string;
  update: UpdateAvailable;
  onDownload: () => void;
  onReleaseNotes: () => void;
  onSkip: () => void;
  onDismiss: () => void;
}

export const UpdateAvailableNotification = ({
  productName,
  update,
  onDownload,
  onReleaseNotes,
  onSkip,
  onDismiss,
}: UpdateAvailableNotificationProps) => (
  <div className="flex flex-col gap-2" data-testid="update-available-notification">
    <p>
      {productName} {update.version} is available (you have {update.currentVersion})
    </p>
    <div className="flex flex-wrap gap-2">
      <Button primary label="Download" onClick={onDownload} data-testid="update-available-download" />
      <Button outlined label="Release notes" onClick={onReleaseNotes} data-testid="update-available-release-notes" />
      <Button plain label="Skip this version" onClick={onSkip} data-testid="update-available-skip" />
      <Button plain label="Dismiss" onClick={onDismiss} data-testid="update-available-dismiss" />
    </div>
  </div>
);
