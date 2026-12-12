/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";

import type { UpdateDownloaded } from "../common/channels";

export interface UpdateDownloadedNotificationProps {
  productName: string;
  update: UpdateDownloaded;
  onRestart: () => void;
  onReleaseNotes: () => void;
  onDismiss: () => void;
}

export const UpdateDownloadedNotification = ({
  productName,
  update,
  onRestart,
  onReleaseNotes,
  onDismiss,
}: UpdateDownloadedNotificationProps) => (
  <div className="flex flex-col gap-2" data-testid="update-downloaded-notification">
    <p>
      {`${productName} ${update.version} is ready (you have ${update.currentVersion}). `}
      {`It installs when you quit ${productName}, or restart now to update.`}
    </p>
    <div className="flex flex-wrap gap-2">
      <Button primary label="Restart now" onClick={onRestart} data-testid="update-downloaded-restart" />
      <Button outlined label="Release notes" onClick={onReleaseNotes} data-testid="update-downloaded-release-notes" />
      <Button plain label="Later" onClick={onDismiss} data-testid="update-downloaded-dismiss" />
    </div>
  </div>
);
