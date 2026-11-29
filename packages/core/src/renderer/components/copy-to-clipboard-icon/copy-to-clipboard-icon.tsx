/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Icon } from "@nibamot/icon";
import { noop } from "@nibamot/utilities";
import { useEffect, useRef, useState } from "react";

import type React from "react";

export interface CopyToClipboardIconProps {
  /**
   * What to copy. A function is called at the moment of the click, so that the
   * value copied is the one shown then, unsaved edits included.
   */
  value: string | (() => string);
  /**
   * @default "Copy"
   */
  tooltip?: string;
  className?: string;
  "data-testid"?: string;
}

const copiedFeedbackMs = 2000;

/**
 * An icon that copies a value to the clipboard, and turns into a check mark
 * for a moment when it did.
 */
export function CopyToClipboardIcon({
  value,
  tooltip = "Copy",
  className,
  "data-testid": testId,
}: CopyToClipboardIconProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = (event: React.MouseEvent) => {
    // The icon often sits in a header that toggles or selects on click.
    event.stopPropagation();
    event.preventDefault();

    const text = typeof value === "function" ? value() : value;

    // A refused write leaves the icon as it was, which is the feedback.
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), copiedFeedbackMs);
    }, noop);
  };

  return (
    <Icon
      small
      material={copied ? "check" : "content_copy"}
      tooltip={copied ? "Copied" : tooltip}
      className={className}
      onClick={copy}
      data-testid={testId}
    />
  );
}
