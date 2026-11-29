/**
 * ownership.ts — who owns each rendered element: the component library or the app.
 *
 * Two signals, in order:
 *   1. An element carrying `data-slot` on itself is library-owned. The library sets it on every
 *      component root, and an `asChild` child never sets it, so it survives Slot's prop merge.
 *   2. Otherwise its `data-dsrc` (`<project-relative file>:<line>`, written by the Storybook
 *      source-tag transform) decides: library-owned when the file matches the `exempt` globs,
 *      otherwise app-owned. That covers the `app` globs, and a file matching neither counts
 *      against the app's budgets rather than escaping them.
 *
 * An element with neither signal takes the owner of its nearest tagged ancestor; with no tagged
 * ancestor (a portal wrapper hung off `body`), the owner of its first tagged descendant; with
 * neither, the library.
 */

export type Owner = "library" | "app";

export interface OwnershipGlobs {
  /** Library files, e.g. `src/components/ui/**`. Every other tagged file is app-owned. */
  exempt: readonly string[];
}

export interface OwnedElement {
  id: string;
  parent: string | null;
  slot: string | null;
  src: string | null;
}

/** `src/screens/a.tsx:12` → `src/screens/a.tsx`. */
export function sourceFile(src: string): string {
  return src.replace(/:\d+$/, "");
}

function matches(globs: readonly string[], file: string): boolean {
  return globs.some((g) => new Bun.Glob(g).match(file));
}

/** The owner an element's own signals give, or null when it carries neither. */
export function ownSignal(el: OwnedElement, globs: OwnershipGlobs): Owner | null {
  if (el.slot !== null) return "library";
  if (el.src === null) return null;
  const file = sourceFile(el.src);
  if (matches(globs.exempt, file)) return "library";
  return "app";
}

/**
 * The owner of every element, keyed by id. `elements` must be in document order with parents
 * before children, as a capture lists them.
 */
export function classifyOwnership(elements: readonly OwnedElement[], globs: OwnershipGlobs): Map<string, Owner> {
  const own = new Map<string, Owner | null>();
  const parentOf = new Map<string, string | null>();
  const children = new Map<string | null, string[]>();
  for (const el of elements) {
    parentOf.set(el.id, el.parent);
    own.set(el.id, ownSignal(el, globs));
    const list = children.get(el.parent) ?? [];
    list.push(el.id);
    children.set(el.parent, list);
  }

  const firstTaggedDescendant = (id: string): Owner | null => {
    const stack = [...(children.get(id) ?? [])].reverse();
    while (stack.length > 0) {
      const next = stack.pop() as string;
      const signal = own.get(next) ?? null;
      if (signal !== null) return signal;
      const kids = children.get(next) ?? [];
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i] as string);
    }
    return null;
  };

  const result = new Map<string, Owner>();
  for (const el of elements) {
    const signal = own.get(el.id) ?? null;
    if (signal !== null) {
      result.set(el.id, signal);
      continue;
    }
    let inherited: Owner | null = null;
    for (let p = el.parent; p !== null; ) {
      const parentSignal = own.get(p) ?? null;
      if (parentSignal !== null) {
        inherited = parentSignal;
        break;
      }
      p = parentOf.get(p) ?? null;
    }
    result.set(el.id, inherited ?? firstTaggedDescendant(el.id) ?? "library");
  }
  return result;
}
