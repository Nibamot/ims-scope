/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Copyright (c) OpenLens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import semver, { coerce } from "semver";

/** */

export enum Ordering {
  LESS = -1,
  EQUAL = 0,
  GREATER = 1,
}

/**
 * This function switches the direction of `ordering` if `direction` is `"desc"`
 * @param ordering The original ordering (assumed to be an "asc" ordering)
 * @param direction The new desired direction
 */
export function rectifyOrdering(ordering: Ordering, direction: "asc" | "desc"): Ordering {
  if (direction === "desc") {
    return -ordering;
  }

  return ordering;
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Compares two strings as a person reads them: runs of digits by the value of
 * their number, so `job-2` comes before `job-10`, and letters without regard to
 * their case. Strings the collator holds equal, such as `a` and `A`, fall back
 * to comparing their code points, so the order stays total and stable.
 */
export function compareNaturally(left: string, right: string): Ordering {
  const ordering = naturalCollator.compare(left, right);

  if (ordering !== 0) {
    return ordering < 0 ? Ordering.LESS : Ordering.GREATER;
  }

  if (left === right) {
    return Ordering.EQUAL;
  }

  return left < right ? Ordering.LESS : Ordering.GREATER;
}

/**
 * An ascending sorting function. Two strings are compared naturally, see
 * `compareNaturally`, and `null` or `undefined` sorts after every value.
 * @param left An item from an array
 * @param right An item from an array
 * @returns The relative ordering in an ascending manner.
 * - Less if left < right
 * - Equal if left == right
 * - Greater if left > right
 */
export function sortCompare<T>(left: T, right: T): Ordering {
  if (left == null || right == null) {
    if (left == null && right == null) {
      return Ordering.EQUAL;
    }

    return left == null ? Ordering.GREATER : Ordering.LESS;
  }

  if (typeof left === "string" && typeof right === "string") {
    return compareNaturally(left, right);
  }

  if (left < right) {
    return Ordering.LESS;
  }

  if (left === right) {
    return Ordering.EQUAL;
  }

  return Ordering.GREATER;
}

/**
 * This function sorts of list of items that have what should be a semver version formatted string
 * as the field `version` but if it is not loosely coercible to semver falls back to sorting them
 * alphanumerically
 */
export function sortBySemverVersion<T extends { version: string }>(versioned: T[]): T[] {
  return versioned
    .map((versioned) => ({
      __version: coerce(versioned.version, { loose: true }),
      raw: versioned,
    }))
    .sort((left, right) => {
      if (left.__version && right.__version) {
        return semver.compare(right.__version, left.__version);
      }

      if (!left.__version && right.__version) {
        return Ordering.GREATER;
      }

      if (left.__version && !right.__version) {
        return Ordering.LESS;
      }

      return sortCompare(left.raw.version, right.raw.version);
    })
    .map(({ raw }) => raw);
}
