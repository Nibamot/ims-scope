/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { act, fireEvent, render } from "@testing-library/react";
import { VirtualList } from "./virtual-list";

import type { RenderResult } from "@testing-library/react";

const generateListOfIdObjects = (count: number) =>
  [...new Array(count)].map((v, index) => ({
    getId() {
      return `some-id-${index}`;
    },
  }));
const generateListOfRowHeights = (count: number, size: number) => [...new Array(count)].map(() => size);
const renderList = (selectedId?: string, count = 100) => (
  <VirtualList
    items={generateListOfIdObjects(count)}
    rowHeights={generateListOfRowHeights(count, 15)}
    fixedHeight={45}
    selectedItemId={selectedId}
    getRow={(id) => <div data-testid={id}>{id}</div>}
  />
);

describe("VirtualList", () => {
  let result: RenderResult;

  beforeEach(() => {
    result = render(renderList());
  });

  it("renders", () => {
    expect(result.baseElement).toMatchSnapshot();
  });

  it("shows the first item", () => {
    expect(result.queryByTestId("some-id-0")).toBeInTheDocument();
  });

  it("shows the second item", () => {
    expect(result.queryByTestId("some-id-1")).toBeInTheDocument();
  });

  it("shows the third item", () => {
    expect(result.queryByTestId("some-id-2")).toBeInTheDocument();
  });

  describe("when non-visable item is selected", () => {
    beforeEach(() => {
      result.rerender(renderList("some-id-30"));
    });

    it("renders", () => {
      expect(result.baseElement).toMatchSnapshot();
    });

    it("shows selected item", () => {
      expect(result.queryByTestId("some-id-30")).toBeInTheDocument();
    });

    it("does not show the first item", () => {
      expect(result.queryByTestId("some-id-0")).not.toBeInTheDocument();
    });
  });

  describe("when visible item is selected", () => {
    beforeEach(() => {
      result.rerender(renderList("some-id-2"));
    });

    it("renders", () => {
      expect(result.baseElement).toMatchSnapshot();
    });

    it("shows selected item", () => {
      expect(result.queryByTestId("some-id-2")).toBeInTheDocument();
    });
  });

  describe("when the user scrolls away from the selected item", () => {
    beforeEach(() => {
      result.rerender(renderList("some-id-30"));

      const list = result.container.querySelector(".list") as HTMLElement;

      list.scrollTop = 0;
      fireEvent.scroll(list);
    });

    it("shows the first item", () => {
      expect(result.queryByTestId("some-id-0")).toBeInTheDocument();
    });

    it("stays there when the items change", () => {
      result.rerender(renderList("some-id-30", 101));

      expect(result.queryByTestId("some-id-0")).toBeInTheDocument();
    });

    it("scrolls to another item that gets selected", () => {
      result.rerender(renderList("some-id-60"));

      expect(result.queryByTestId("some-id-60")).toBeInTheDocument();
    });
  });

  describe("when the selected item has not loaded yet", () => {
    beforeEach(() => {
      result.rerender(renderList("some-id-130"));
    });

    it("scrolls to it once it loads", () => {
      result.rerender(renderList("some-id-130", 200));

      expect(result.queryByTestId("some-id-130")).toBeInTheDocument();
    });
  });
});

describe("VirtualList before the browser has measured it", () => {
  let resize: (height: number) => void;
  let scrolledTo: number[];

  // Outside of tests the list starts without a height, until ResizeObserver reports it
  const renderUnmeasuredList = async (selectedId: string) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.resetModules();

    const { VirtualList: UnmeasuredList } = await import("./virtual-list");

    render(
      <UnmeasuredList
        items={generateListOfIdObjects(100)}
        rowHeights={generateListOfRowHeights(100, 15)}
        selectedItemId={selectedId}
        getRow={(id) => <div data-testid={id}>{id}</div>}
      />,
    );
  };

  beforeEach(() => {
    const observers: { callback: ResizeObserverCallback; target: Element }[] = [];

    scrolledTo = [];
    resize = (height) =>
      act(() => {
        observers.forEach(({ callback, target }) =>
          callback(
            [{ target, contentRect: { height, width: 100 } } as unknown as ResizeObserverEntry],
            {} as ResizeObserver,
          ),
        );
      });

    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(target: Element) {
          observers.push({ callback: this.callback, target });
        }
        unobserve() {}
        disconnect() {}
      },
    );
    HTMLElement.prototype.scrollTo = ((options: ScrollToOptions) => {
      scrolledTo.push(options.top ?? 0);
    }) as typeof HTMLElement.prototype.scrollTo;
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("waits for its height before it scrolls to the selected item", async () => {
    await renderUnmeasuredList("some-id-50");
    expect(scrolledTo).toEqual([]);

    resize(150);
    // The middle of row 50 (50 * 15 + 7.5) in the middle of the list (150 / 2)
    expect(scrolledTo).toEqual([682.5]);
  });

  it("does not move when the selected item is in view", async () => {
    await renderUnmeasuredList("some-id-2");
    resize(150);

    expect(scrolledTo).toEqual([0]);
  });
});
