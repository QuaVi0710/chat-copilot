export interface SelectorStrategy {
  /** Human-readable strategy identifier (e.g. 'aria-label', 'role-textbox', 'container-fallback'). */
  name: string;
  /** CSS selector string. */
  selector: string;
  /** Optional guidance for maintainers verifying selectors against live DOM. */
  note?: string;
  /** Optional filter predicate to disambiguate matched DOM elements. */
  filter?: (element: Element) => boolean;
}

export interface SelectorMatchResult<T extends Element = Element> {
  element: T;
  strategyName: string;
}

export interface SelectorListMatchResult<T extends Element = Element> {
  elements: T[];
  strategyName: string | null;
}

/**
 * Evaluates ordered fallback selector strategies and returns the first matching element.
 */
export function queryFirstWithStrategy<T extends Element = Element>(
  root: ParentNode,
  strategies: readonly SelectorStrategy[],
): SelectorMatchResult<T> | null {
  for (const strategy of strategies) {
    let candidates: NodeListOf<Element>;
    try {
      candidates = root.querySelectorAll(strategy.selector);
    } catch {
      continue;
    }

    for (const candidate of candidates) {
      if (!strategy.filter || strategy.filter(candidate)) {
        return {
          element: candidate as T,
          strategyName: strategy.name,
        };
      }
    }
  }
  return null;
}

/**
 * Evaluates ordered fallback selector strategies and returns all matching elements
 * from the first strategy that yields at least one valid match.
 */
export function queryAllWithStrategy<T extends Element = Element>(
  root: ParentNode,
  strategies: readonly SelectorStrategy[],
): SelectorListMatchResult<T> {
  for (const strategy of strategies) {
    let candidates: NodeListOf<Element>;
    try {
      candidates = root.querySelectorAll(strategy.selector);
    } catch {
      continue;
    }

    const matched: T[] = [];
    for (const candidate of candidates) {
      if (!strategy.filter || strategy.filter(candidate)) {
        matched.push(candidate as T);
      }
    }

    if (matched.length > 0) {
      return {
        elements: matched,
        strategyName: strategy.name,
      };
    }
  }

  return {
    elements: [],
    strategyName: null,
  };
}
