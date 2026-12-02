import { ChevronLeft } from "lucide-react";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";
import { followLinks, navigate, type Route, useRoute } from "@/lib/route";
import { OrderScreen, WalletSheet, WalletSwapScreen } from "../lazy";
import { OrderSkeleton } from "../order/order-skeleton";
import { homePath } from "../swap/page-pair";
import { SwapScreen } from "../swap/swap-screen";
import { Lockup } from "../ui/brand";
import { pressable } from "../ui/button";
import { WalletButton } from "../wallet/wallet-button";
import { resumeWallet, useWallet } from "../wallet/wallet-store";

const SWAP: Route = { kind: "swap" };
const home = () => navigate(homePath());
/** A swap's own page (`?order=`, `?tx=`) is titled for it, not for the page it opened on. */
const SWAP_TITLE = "Swap status · Lune Exchange";

/**
 * The whole app on one page, under one header: the swap form, or one swap followed by its link. The page's static
 * HTML is this island's first render (the form, prices still loading); `data-home` marks what only the form shows.
 */
export function Exchange() {
  // While hydrating, the swap form: the static HTML is that, whatever the URL.
  const route = useRoute();
  const at = route ?? SWAP;
  const inner = at.kind !== "swap";
  const [title, setTitle] = useState("Swap");
  // The wallet sheet's code loads the first time it opens.
  const sheet = useWallet((s) => s.sheet);
  const [walletSheet, setWalletSheet] = useState(false);
  if (sheet && !walletSheet) setWalletSheet(true);

  useEffect(resumeWallet, []);
  useEffect(() => followLinks(homePath), []);
  // `<html data-route>` hides the home-only parts (the static footer; before hydration, the form) on a swap's page.
  const pageTitle = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!route) return;
    document.documentElement.dataset.route = route.kind === "swap" ? "home" : "inner";
    pageTitle.current ??= document.title;
    document.title = route.kind === "swap" ? pageTitle.current : SWAP_TITLE;
  }, [route]);

  return (
    <>
      {/* From `sm` up the page's own nav has the lockup and the wallet: this row is only a swap's back button and title. */}
      <header className="flex h-14 shrink-0 items-center gap-2 sm:hidden inner:flex">
        {inner ? (
          <>
            <button
              type="button"
              onClick={home}
              aria-label="Back to swap"
              className={cn("-ml-2 inline-flex size-10 items-center justify-center rounded-full text-ink hover:bg-surface-2", pressable)}
            >
              <ChevronLeft aria-hidden className="size-6" />
            </button>
            <h1 className="mr-auto truncate text-[17px] font-medium">{title}</h1>
          </>
        ) : (
          // Phones' home: the lockup (the page's h1 is the hero's, under the form).
          <span data-home className="mr-auto">
            <Lockup className="text-[28px]" />
          </span>
        )}
        <WalletButton className="sm:hidden" />
      </header>

      <main className="flex flex-1 flex-col pt-4">
        {at.kind === "order" ? (
          <Suspense fallback={<OrderSkeleton wide />}>
            <OrderScreen key={at.id} id={at.id} memo={at.memo} onNew={home} onTitle={setTitle} />
          </Suspense>
        ) : at.kind === "wallet-swap" ? (
          <Suspense fallback={<OrderSkeleton />}>
            <WalletSwapScreen key={at.id} id={at.id} until={at.until} onNew={home} onTitle={setTitle} />
          </Suspense>
        ) : (
          <div data-home>
            <SwapScreen go={navigate} />
          </div>
        )}
      </main>

      {walletSheet && (
        <Suspense>
          <WalletSheet />
        </Suspense>
      )}
    </>
  );
}
