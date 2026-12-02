import type { OrderState } from "@lune-exchange/shared/contracts/quote";
import type { WalletSwapStatus } from "@lune-exchange/shared/contracts/wallet";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/format";
import { queries } from "@/lib/queries";
import { type RecentOrder, readRecent, recentHref } from "@/lib/recent";

const LABEL: Record<OrderState, string> = {
  awaiting_deposit: "Waiting for deposit",
  deposit_seen: "Deposit received",
  incomplete_deposit: "Part of the deposit received",
  processing: "Swapping",
  success: "Done",
  refunded: "Refunded",
  failed: "Didn't go through",
};
const WALLET_LABEL: Record<WalletSwapStatus["state"], string> = {
  processing: "Confirming",
  success: "Done",
  failed: "Didn't go through",
  expired: "Didn't go through",
  refunded: "Refunded",
};
const TONE: Record<string, string> = { success: "text-ok", refunded: "text-warn", failed: "text-danger", expired: "text-danger" };

const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Swaps started on this device (nothing is kept on our side), each with where it stands. */
export function RecentSwaps() {
  const [orders, setOrders] = useState<RecentOrder[]>([]);
  useEffect(() => setOrders(readRecent().slice(0, 5)), []);
  if (orders.length === 0) return null;
  return (
    <section aria-labelledby="recent" className="mt-10">
      <h2 id="recent" className="mb-2 px-1 text-[13px] text-muted">
        Your recent swaps
      </h2>
      <ul className="-mx-2">
        {orders.map((order) => (
          <li key={order.id}>
            <Row order={order} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Row({ order }: { order: RecentOrder }) {
  // One look per row, no polling: the swap's own page follows it live.
  const once = { refetchInterval: false, staleTime: 30_000, retry: false } as const;
  const viaWallet = order.wallet;
  const deposit = useQuery({ ...queries.order(order.id, order.memo), ...once, enabled: !viaWallet });
  const wallet = useQuery({ ...queries.walletSwap(order.id, order.until ?? 0), ...once, enabled: viaWallet });
  const status = viaWallet ? wallet : deposit;
  const state = viaWallet ? wallet.data?.state : deposit.data?.state;
  const label = wallet.data ? WALLET_LABEL[wallet.data.state] : deposit.data ? LABEL[deposit.data.state] : null;
  return (
    <a href={recentHref(order)} className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-surface-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px]">
          {order.send} → {order.receive}
        </span>
        <span className={cn("block truncate text-[12px] text-muted", state && TONE[state])}>
          {label ?? (status.isError ? "Couldn't check" : "Checking…")} · {when(order.createdAt)}
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
    </a>
  );
}
