/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { releasePageUrl } from "../common/release";
import { UpdateDownloadedNotification } from "./update-downloaded-notification";
import { UpdateInstallFailedNotification } from "./update-install-failed-notification";

describe("UpdateDownloadedNotification", () => {
  const props = () => ({
    productName: "IMS-Scope",
    update: { version: "2.8.0", currentVersion: "2.7.0", url: releasePageUrl("2.8.0") },
    onRestart: vi.fn(),
    onReleaseNotes: vi.fn(),
    onDismiss: vi.fn(),
  });

  it("says the update installs on quit, and restarts now when asked", () => {
    const current = props();

    render(<UpdateDownloadedNotification {...current} />);

    expect(screen.getByTestId("update-downloaded-notification")).toHaveTextContent(
      "IMS-Scope 2.8.0 is ready (you have 2.7.0). It installs when you quit IMS-Scope, or restart now to update.",
    );

    fireEvent.click(screen.getByTestId("update-downloaded-restart"));
    expect(current.onRestart).toHaveBeenCalledOnce();
  });

  it("leaves the install for later", () => {
    const current = props();

    render(<UpdateDownloadedNotification {...current} />);
    fireEvent.click(screen.getByTestId("update-downloaded-dismiss"));

    expect(current.onDismiss).toHaveBeenCalledOnce();
    expect(current.onRestart).not.toHaveBeenCalled();
  });
});

describe("UpdateInstallFailedNotification", () => {
  it("explains the failure and offers the release page", () => {
    const onDownload = vi.fn();

    render(
      <UpdateInstallFailedNotification
        productName="IMS-Scope"
        failure={{ version: "2.8.0", url: releasePageUrl("2.8.0"), error: "sha512 checksum mismatch" }}
        onDownload={onDownload}
        onDismiss={vi.fn()}
      />,
    );

    expect(screen.getByTestId("update-install-failed-notification")).toHaveTextContent(
      "IMS-Scope could not download version 2.8.0: sha512 checksum mismatch",
    );
    fireEvent.click(screen.getByTestId("update-install-failed-download"));
    expect(onDownload).toHaveBeenCalledOnce();
  });
});
