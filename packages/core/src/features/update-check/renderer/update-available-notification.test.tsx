/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { act, fireEvent, render, screen } from "@testing-library/react";
import { homebrewUpgrade } from "../common/package-manager-upgrade";
import { releasePageUrl } from "../common/release";
import { UpdateAvailableNotification } from "./update-available-notification";

import type { UpdateAvailable } from "../common/channels";
import type { UpdateAvailableNotificationProps } from "./update-available-notification";

const update: UpdateAvailable = { version: "2.6.0", currentVersion: "2.5.0", url: releasePageUrl("2.6.0") };

describe("UpdateAvailableNotification", () => {
  let props: UpdateAvailableNotificationProps;

  beforeEach(() => {
    props = {
      productName: "IMS-Scope",
      update,
      onDownload: vi.fn(),
      onInstall: vi.fn(),
      onCopyCommand: vi.fn(async () => {}),
      onReleaseNotes: vi.fn(),
      onSkip: vi.fn(),
      onDismiss: vi.fn(),
    };
  });

  it("offers a download when no package manager owns the install", () => {
    render(<UpdateAvailableNotification {...props} />);

    fireEvent.click(screen.getByTestId("update-available-download"));

    expect(props.onDownload).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("update-available-command")).not.toBeInTheDocument();
    expect(screen.queryByTestId("update-available-copy-command")).not.toBeInTheDocument();
  });

  it("offers to update when the app can install the update itself", () => {
    render(<UpdateAvailableNotification {...props} update={{ ...update, canInstall: true }} />);

    fireEvent.click(screen.getByTestId("update-available-install"));

    expect(props.onInstall).toHaveBeenCalledOnce();
    expect(props.onDownload).not.toHaveBeenCalled();
    expect(screen.queryByTestId("update-available-download")).not.toBeInTheDocument();
  });

  describe("given Homebrew owns the install", () => {
    beforeEach(() => {
      render(<UpdateAvailableNotification {...props} update={{ ...update, upgrade: homebrewUpgrade }} />);
    });

    it("shows the command instead of a download", () => {
      expect(screen.getByTestId("update-available-command")).toHaveTextContent(
        "brew update && brew upgrade --cask nibamot/ims-scope/ims-scope",
      );
      expect(screen.queryByTestId("update-available-download")).not.toBeInTheDocument();
    });

    it("copies the command and says so", async () => {
      await act(async () => {
        fireEvent.click(screen.getByTestId("update-available-copy-command"));
      });

      expect(props.onCopyCommand).toHaveBeenCalledWith(
        "brew update && brew upgrade --cask nibamot/ims-scope/ims-scope",
      );
      expect(screen.getByTestId("update-available-copy-command")).toHaveTextContent("Copied");
    });
  });
});
