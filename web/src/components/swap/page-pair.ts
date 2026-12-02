import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { pairOfPath, resolvePair, sideOf, swapPath } from "@lune-exchange/shared/swap-slugs";
import { useEffect, useMemo } from "react";

/** The page's path at load: a `/swap/{pair}` page keeps it while the island moves between the form and a swap. */
const PATH = typeof window === "undefined" ? null : window.location.pathname;
/** `/swap` itself: the page for any pair, with none named yet. */
const BARE = PATH !== null && /^\/swap\/?$/.test(PATH);
/** The pair this page is about: a pair, null on a swap page whose link names none, undefined on any other page. */
const PAGE = PATH === null || BARE ? undefined : pairOfPath(PATH);

/** The document's own path, where "back to the form" goes: a swap page shows its own pair; every other page is home. */
let home = PATH !== null && (BARE || PAGE !== undefined) ? PATH : "/";
export const homePath = () => home;

/**
 * The tokens a `/swap/{pair}` page starts the form with, once the list has them. When it can't (a token Lune doesn't
 * list, or no pair at all) the page shows its not-found state (`<html data-pair="missing">`); when the URL named a
 * token without its chain, the address bar gets the canonical path the list implies (`/swap/wif-to-sol` →
 * `/swap/wif-sol-to-sol`).
 */
export function usePagePair(tokens: Token[] | undefined): { from: Token; to: Token } | null {
  const loaded = !!tokens?.length;
  const found = useMemo(() => (PAGE && tokens ? resolvePair(tokens, PAGE) : null), [tokens]);
  useEffect(() => {
    if (PAGE === undefined || !loaded) return;
    // Only the page built in the browser has a not-found state: a curated page keeps its words (and its title).
    const fallback = !!document.querySelector("[data-pair-missing]");
    if (!found) {
      if (!fallback) return;
      document.documentElement.dataset.pair = "missing";
      document.title = "No swap at this link · Lune Exchange";
      return;
    }
    delete document.documentElement.dataset.pair;
    const path = swapPath({ from: sideOf(found.from), to: sideOf(found.to) });
    if (window.location.pathname !== PATH || path === PATH) return;
    window.history.replaceState(window.history.state, "", `${path}${window.location.search}${window.location.hash}`);
    home = path;
  }, [loaded, found]);
  return found;
}
