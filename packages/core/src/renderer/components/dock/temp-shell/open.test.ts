/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { pickTempShellNamespace } from "./open.injectable";

describe("pickTempShellNamespace", () => {
  const allNamespaces = ["default", "kube-system", "team-a", "team-b"];

  it("takes the namespace selected in the filter", () => {
    expect(pickTempShellNamespace({ allNamespaces, contextNamespaces: ["team-a"], hasSelectedAll: false })).toBe(
      "team-a",
    );
  });

  it("takes default when all namespaces are selected", () => {
    expect(pickTempShellNamespace({ allNamespaces, contextNamespaces: allNamespaces, hasSelectedAll: true })).toBe(
      "default",
    );
  });

  it("takes the first of several selected namespaces when default is not among them", () => {
    expect(
      pickTempShellNamespace({ allNamespaces, contextNamespaces: ["team-b", "team-a"], hasSelectedAll: false }),
    ).toBe("team-b");
  });

  it("takes default when it is one of several selected", () => {
    expect(
      pickTempShellNamespace({ allNamespaces, contextNamespaces: ["team-a", "default"], hasSelectedAll: false }),
    ).toBe("default");
  });

  it("falls back to the first allowed namespace when default is not allowed", () => {
    expect(
      pickTempShellNamespace({ allNamespaces: ["team-a"], contextNamespaces: ["team-a"], hasSelectedAll: true }),
    ).toBe("team-a");
  });
});
