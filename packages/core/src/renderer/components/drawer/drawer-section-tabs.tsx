/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { useEffect, useRef, useState } from "react";
import { Tab, Tabs } from "../tabs";

export interface DrawerSection {
  label: string;
  /** The heading of the section, or null for the overview at the top. */
  element: HTMLElement | null;
}

export const overviewSectionLabel = "Overview";

/**
 * The top-level section headings in the drawer content, preceded by the
 * overview at the top. Headings of nested drawers and sub-titles are left out.
 */
export function findDrawerSections(container: HTMLElement): DrawerSection[] {
  const headings = Array.from(container.querySelectorAll<HTMLElement>(".DrawerTitle.title")).filter(
    (heading) => heading.closest(".drawer-content") === container,
  );
  const sections = headings
    .map((element) => ({ label: element.textContent?.trim() ?? "", element }))
    .filter((section) => section.label.length > 0);

  return [{ label: overviewSectionLabel, element: null }, ...sections];
}

const offsetIn = (container: HTMLElement, element: HTMLElement) =>
  element.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;

/** The index of the last section whose heading has been scrolled to. */
export function activeDrawerSection(container: HTMLElement, sections: DrawerSection[]): number {
  let active = 0;

  sections.forEach(({ element }, index) => {
    if (element && offsetIn(container, element) <= container.scrollTop + 24) {
      active = index;
    }
  });

  return active;
}

const sameSections = (a: DrawerSection[], b: DrawerSection[]) =>
  a.length === b.length &&
  a.every((section, index) => section.element === b[index].element && section.label === b[index].label);

export interface DrawerSectionTabsProps {
  getContainer: () => HTMLElement | null;
}

/**
 * Tabs for the sections of a drawer, which scroll the drawer to a section when
 * clicked and follow the section in view while scrolling. Hidden when the
 * drawer has no section headings.
 */
export function DrawerSectionTabs({ getContainer }: DrawerSectionTabsProps) {
  const [sections, setSections] = useState<DrawerSection[]>([]);
  const [active, setActive] = useState(0);
  // The tab clicked last stays active until its scroll ends, even when a short
  // section at the bottom cannot reach the top of the drawer.
  const clicked = useRef<number | null>(null);

  useEffect(() => {
    const container = getContainer();

    if (!container) return;

    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const found = findDrawerSections(container);

        setSections((previous) => (sameSections(previous, found) ? previous : found));
        setActive(clicked.current ?? activeDrawerSection(container, found));
      });
    };
    const endClick = () => {
      clicked.current = null;
    };
    const observer = new MutationObserver(update);

    observer.observe(container, { childList: true, subtree: true, characterData: true });
    container.addEventListener("scroll", update, { passive: true });
    container.addEventListener("scrollend", endClick);
    update();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      container.removeEventListener("scroll", update);
      container.removeEventListener("scrollend", endClick);
    };
  }, [getContainer]);

  if (sections.length < 2) {
    return null;
  }

  const scrollTo = (index: number) => {
    const container = getContainer();
    const element = sections[index]?.element;

    if (!container) return;

    const top = element ? offsetIn(container, element) : 0;
    const reachable = Math.min(top, container.scrollHeight - container.clientHeight);

    setActive(index);
    clicked.current = Math.abs(reachable - container.scrollTop) < 1 ? null : index;
    container.scrollTo({ top, behavior: "smooth" });
  };

  return (
    <Tabs className="drawer-section-tabs" value={active} onChange={scrollTo} wrap scrollable={false}>
      {sections.map((section, index) => (
        <Tab key={`${index}-${section.label}`} value={index} label={section.label} data-testid="drawer-section-tab" />
      ))}
    </Tabs>
  );
}
