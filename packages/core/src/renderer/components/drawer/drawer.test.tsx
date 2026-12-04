/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { fireEvent, waitFor } from "@testing-library/react";
import { getDiForUnitTesting } from "../../getDiForUnitTesting";
import { renderFor } from "../test-utils/renderFor";
import { Drawer } from "./drawer";
import drawerStorageInjectable from "./drawer-storage/drawer-storage.injectable";
import { DrawerTitle } from "./drawer-title";

import type { DiContainer } from "@ogre-tools/injectable";

describe("<Drawer />", () => {
  let di: DiContainer;

  beforeEach(() => {
    di = getDiForUnitTesting();
  });

  const renderDrawer = (props: { maximizable?: boolean; sectionTabs?: boolean } = {}) =>
    renderFor(di)(
      <Drawer open title="Pod: app" {...props}>
        <div>Overview items</div>
        <div>
          <DrawerTitle>Containers</DrawerTitle>
          <DrawerTitle size="sub-title">Not a section</DrawerTitle>
        </div>
        <DrawerTitle>Events</DrawerTitle>
      </Drawer>,
    );

  it("fills the window and back with the maximise button, and remembers it", () => {
    const result = renderDrawer({ maximizable: true });
    const drawer = () => result.container.querySelector<HTMLElement>(".Drawer");

    expect(drawer()?.style.getPropertyValue("--size")).toBe("725px");

    fireEvent.click(result.getByTestId("drawer-maximize"));

    expect(drawer()).toHaveClass("maximized");
    expect(drawer()?.style.getPropertyValue("--size")).toBe("100%");
    expect(di.inject(drawerStorageInjectable).get().maximized).toBe(true);

    fireEvent.click(result.getByTestId("drawer-maximize"));

    expect(drawer()).not.toHaveClass("maximized");
    expect(drawer()?.style.getPropertyValue("--size")).toBe("725px");
  });

  it("has no maximise button or section tabs unless asked for", () => {
    const result = renderDrawer();

    expect(result.queryByTestId("drawer-maximize")).toBeNull();
    expect(result.queryAllByTestId("drawer-section-tab")).toHaveLength(0);
  });

  it("shows a tab for each section heading, which scrolls to it", async () => {
    const scrollTo = vi.fn();

    HTMLElement.prototype.scrollTo = scrollTo;

    const result = renderDrawer({ sectionTabs: true });
    const tabs = await waitFor(() => {
      const found = result.getAllByTestId("drawer-section-tab");

      expect(found).toHaveLength(3);

      return found;
    });

    expect(tabs.map((tab) => tab.textContent)).toEqual(["Overview", "Containers", "Events"]);

    fireEvent.click(tabs[1]);

    expect(scrollTo).toHaveBeenCalledWith({ top: expect.any(Number), behavior: "smooth" });
    expect(result.getAllByTestId("drawer-section-tab")[1]).toHaveClass("active");
  });
});
