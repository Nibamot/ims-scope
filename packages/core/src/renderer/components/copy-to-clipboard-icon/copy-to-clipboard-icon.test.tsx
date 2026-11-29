/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import "@testing-library/jest-dom/vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { getDiForUnitTesting } from "../../getDiForUnitTesting";
import { renderFor } from "../test-utils/renderFor";
import { CopyToClipboardIcon } from "./copy-to-clipboard-icon";

import type { DiRender } from "../test-utils/renderFor";

describe("<CopyToClipboardIcon />", () => {
  let writeText: ReturnType<typeof vi.fn>;
  let render: DiRender;

  beforeEach(() => {
    render = renderFor(getDiForUnitTesting());
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });

  it("copies a fixed value and shows a check mark", async () => {
    render(<CopyToClipboardIcon value="some-value" data-testid="copy" />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy"));
    });

    expect(writeText).toHaveBeenCalledWith("some-value");
    expect(screen.getByTestId("copy")).toHaveTextContent("check");
  });

  it("reads a function value at the moment of the click", async () => {
    let current = "before";

    render(<CopyToClipboardIcon value={() => current} data-testid="copy" />);
    current = "after";

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy"));
    });

    expect(writeText).toHaveBeenCalledWith("after");
  });

  it("does not pass the click to the element around it", async () => {
    const onParentClick = vi.fn();

    render(
      <div onClick={onParentClick}>
        <CopyToClipboardIcon value="x" data-testid="copy" />
      </div>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy"));
    });

    expect(onParentClick).not.toHaveBeenCalled();
  });
});
