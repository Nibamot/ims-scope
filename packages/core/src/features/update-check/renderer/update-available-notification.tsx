/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Button } from "@nibamot/button";
import { useState } from "react";

import type { UpdateAvailable } from "../common/channels";

export interface UpdateAvailableNotificationProps {
  productName: string;
  update: UpdateAvailable;
  onDownload: () => void;
  /** Downloads and installs the update; offered when the app can update itself. */
  onInstall: () => void;
  /** Resolves once the command is in the clipboard. */
  onCopyCommand: (command: string) => Promise<void>;
  onReleaseNotes: () => void;
  onSkip: () => void;
  onDismiss: () => void;
}

export const UpdateAvailableNotification = ({
  productName,
  update,
  onDownload,
  onInstall,
  onCopyCommand,
  onReleaseNotes,
  onSkip,
  onDismiss,
}: UpdateAvailableNotificationProps) => {
  const [copied, setCopied] = useState(false);
  const { upgrade } = update;

  return (
    <div className="flex flex-col gap-2" data-testid="update-available-notification">
      <p>
        {productName} {update.version} is available (you have {update.currentVersion})
      </p>
      {upgrade && (
        <>
          <p>You installed it with {upgrade.packageManager}. Update it by running this in a terminal:</p>
          <code className="font-mono break-all select-all" data-testid="update-available-command">
            {upgrade.command}
          </code>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {upgrade ? (
          <Button
            primary
            label={copied ? "Copied" : "Copy command"}
            onClick={() => void onCopyCommand(upgrade.command).then(() => setCopied(true))}
            data-testid="update-available-copy-command"
          />
        ) : update.canInstall ? (
          <Button primary label="Update" onClick={onInstall} data-testid="update-available-install" />
        ) : (
          <Button primary label="Download" onClick={onDownload} data-testid="update-available-download" />
        )}
        <Button outlined label="Release notes" onClick={onReleaseNotes} data-testid="update-available-release-notes" />
        <Button plain label="Skip this version" onClick={onSkip} data-testid="update-available-skip" />
        <Button plain label="Dismiss" onClick={onDismiss} data-testid="update-available-dismiss" />
      </div>
    </div>
  );
};
