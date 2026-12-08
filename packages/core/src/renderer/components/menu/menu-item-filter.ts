/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import React from "react";

/**
 * Decides what a `MenuItem` with a title renders in place of itself: the item (`render()`), nothing,
 * or something else, such as a checkbox to show or hide it. The title is the text of the item's
 * `<span className="title">`, without a trailing ellipsis. Items nested in a filtered item, such as
 * the entries of its submenu, are not filtered.
 */
export type MenuItemFilter = (title: string, render: () => React.ReactNode) => React.ReactNode;

export const MenuItemFilterContext = React.createContext<MenuItemFilter | undefined>(undefined);

const textOf = (node: React.ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);

  return "";
};

/** The title of a menu item, from the first `title` element among its children. */
export function menuItemTitle(children: React.ReactNode): string | undefined {
  for (const child of React.Children.toArray(children)) {
    if (!React.isValidElement<{ className?: unknown; children?: React.ReactNode }>(child)) continue;

    const { className, children: nested } = child.props;

    if (typeof className === "string" && className.split(/\s+/).includes("title")) {
      const title = textOf(nested)
        .trim()
        .replace(/(\.\.\.|…)$/, "")
        .trim();

      if (title) return title;
    }

    const found = menuItemTitle(nested);

    if (found) return found;
  }

  return undefined;
}
