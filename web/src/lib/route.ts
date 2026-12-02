/**
 * The page's one piece of URL state: the swap form, or one swap followed by its link: `?order=<order id>[&memo=]`, or
 * `?tx=<wallet swap id>` (`?tx=<signature>&until=<block height>` for a Jupiter swap, as its links have always been).
 * History API only: no router, no reloads.
 */
import { useMemo, useSyncExternalStore } from "react";

export type Route = { kind: "swap" } | { kind: "order"; id: string; memo: string | null } | { kind: "wallet-swap"; id: string; until: number };

const NAVIGATE = "lune:navigate";

export function parseRoute(search: string): Route {
  const params = new URLSearchParams(search);
  const id = params.get("order");
  if (id) return { kind: "order", id, memo: params.get("memo") };
  const tx = params.get("tx");
  const until = Number(params.get("until"));
  if (tx) return { kind: "wallet-swap", id: tx, until: Number.isSafeInteger(until) ? until : 0 };
  return { kind: "swap" };
}

export { parseOrderId, parseWalletSwapId, walletSwapIdOf } from "@lune-exchange/shared/providers";

/** A wallet swap's link; a Jupiter swap followed by its signature also needs its last valid block height. */
export const walletSwapHref = (id: string, until: number | null) => `/?tx=${encodeURIComponent(id)}${until === null ? "" : `&until=${until}`}`;

const subscribe = (onChange: () => void) => {
  window.addEventListener("popstate", onChange);
  window.addEventListener(NAVIGATE, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(NAVIGATE, onChange);
  };
};

/**
 * The current route; null while hydrating (the static HTML is the swap form, so the first client render must be too),
 * then the URL's.
 */
export function useRoute(): Route | null {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => null,
  );
  return useMemo(() => (search === null ? null : parseRoute(search)), [search]);
}

/**
 * Goes to `href` on this page (a new history entry): to its `#section` once that has rendered, else to the top. A hash
 * that names no element (an order's `#rk=` refund key) is not a section: the top too.
 */
export function navigate(href: string) {
  const url = new URL(href, window.location.href);
  if (url.href !== window.location.href) {
    window.history.pushState(null, "", url);
    window.dispatchEvent(new Event(NAVIGATE));
  }
  const id = url.hash.slice(1);
  // A new screen starts where it starts: no glide (the home page's smooth scrolling is for its own links).
  const top = () => window.scrollTo({ top: 0, behavior: "instant" });
  if (!id) top();
  else
    requestAnimationFrame(() => {
      const section = document.getElementById(id);
      if (section) section.scrollIntoView({ behavior: "instant" });
      else top();
    });
}

/**
 * Every plain link to this page (the island's and the static nav's and footer's) navigates in place, without a reload.
 * A modified click opens a tab as usual, and a jump within the current view stays the browser's own. "This page" is
 * the document's own path (`page()`): a swap page showing an order at `/?order=` still loads `/` for a link to it.
 * Returns the cleanup.
 */
export function followLinks(page: () => string = () => "/") {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (!link || link.target || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    const { origin, pathname, search } = window.location;
    if (url.origin !== origin || url.pathname !== pathname || url.pathname !== page() || (url.search === search && url.hash)) return;
    event.preventDefault();
    navigate(url.href);
  };
  document.addEventListener("click", onClick);
  return () => document.removeEventListener("click", onClick);
}
