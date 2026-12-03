/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { fireEvent } from "@testing-library/react";
import { getDiForUnitTesting } from "../../../getDiForUnitTesting";
import hideDetailsInjectable from "../../kube-detail-params/hide-details.injectable";
import podSniffDialogStateInjectable from "../../pod-sniff/state.injectable";
import { type DiRender, renderFor } from "../../test-utils/renderFor";
import { PodSniffMenu } from "../pod-sniff-menu";

import type { DiContainer } from "@ogre-tools/injectable";
import type React from "react";

// A real MenuItem needs a surrounding Menu; only the click matters here.
vi.mock("../../menu", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  MenuItem: ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
    <li onClick={onClick}>{children}</li>
  ),
}));

const podObject = (phase: string) => ({
  apiVersion: "v1",
  kind: "Pod",
  metadata: {
    name: "some-pod",
    namespace: "some-namespace",
    uid: "some-uid",
    resourceVersion: "1",
    selfLink: "/api/v1/namespaces/some-namespace/pods/some-pod",
  },
  spec: { containers: [] },
  status: { phase },
});

describe("pod-sniff-menu", () => {
  let di: DiContainer;
  let render: DiRender;

  beforeEach(() => {
    di = getDiForUnitTesting();
    render = renderFor(di);
  });

  it("does not render for a pod that is not running", () => {
    const { container } = render(<PodSniffMenu object={podObject("Pending") as never} toolbar={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("leaves the dialog open when hiding the details closes open dialogs", () => {
    const state = di.inject(podSniffDialogStateInjectable);

    // Hiding the details changes the URL, and every dialog closes itself on
    // navigation: model that, so that opening the dialog first would fail.
    di.override(hideDetailsInjectable, () => () => state.set(undefined));

    const { getByText } = render(<PodSniffMenu object={podObject("Running") as never} toolbar={false} />);

    fireEvent.click(getByText("Capture traffic"));

    expect(state.get()).toEqual({ namespace: "some-namespace", pod: "some-pod" });
  });
});
