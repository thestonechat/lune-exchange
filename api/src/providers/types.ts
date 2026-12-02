/**
 * The swap engines behind one interface, so every source that can price a swap does, and the user gets the best.
 *
 * Every provider quotes (`QuoteSource`). How it settles differs:
 *   - A `DepositProvider` (NEAR Intents, Relay) settles by a deposit to an address its settlement controls.
 *   - A `WalletProvider` (Relay, Jupiter, KyberSwap, Mayan) builds a transaction the user's own wallet signs; the
 *     server checks it before the browser sees it.
 * Either way the rule stands: we never hold funds or keys.
 */
import type { DepositProviderId, Flow, Order, OrderStatus, ProviderId, Quote, RefundType, WalletProviderId } from "@lune-exchange/shared/contracts/quote";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import type { WalletSwap, WalletSwapStatus } from "@lune-exchange/shared/contracts/wallet";

export type SwapInput = {
  from: Token;
  to: Token;
  /** What the user sends, in `from`'s base units. */
  amount: bigint;
  recipient?: string;
  refundTo?: string;
  refundType?: RefundType;
  /** The connected wallet that holds `from` (checked to be an address on its chain), when there is one. */
  owner?: string;
};

export type OrderInput = SwapInput & { recipient: string; refundTo: string; refundType: RefundType };
export type WalletSwapInput = SwapInput & { owner: string; recipient: string };

export interface QuoteSource {
  readonly id: ProviderId;
  /**
   * How it would settle this swap, or null when it can't route it. Cheap: no network. A `wallet` flow is priced without
   * a wallet too (to tell the user a wallet would get more), but only taken with one.
   */
  flowFor(input: SwapInput): Flow | null;
  /** A live price to browse with. Reserves nothing. */
  quote(input: SwapInput): Promise<Quote>;
  /** A wallet route that only delivers to the wallet that signs (Jupiter). */
  readonly paysSigner?: boolean;
}

export interface DepositProvider extends QuoteSource {
  readonly id: DepositProviderId;
  /** A firm quote with where the funds go: the order. */
  order(input: OrderInput): Promise<Order>;
  /** `id` is the provider's own part of the order id (after `<provider>:`). */
  status(id: string, memo?: string): Promise<OrderStatus>;
  /** Optional: tell the provider the deposit's transaction, so it starts sooner. */
  notifyDeposit?(id: string, txHash: string, memo?: string): Promise<OrderStatus>;
}

export interface WalletProvider extends QuoteSource {
  readonly id: WalletProviderId;
  /** A fresh quote and its transaction(s) for `owner` to sign, decoded and checked against the request. */
  swap(input: WalletSwapInput): Promise<WalletSwap>;
  /** Where a sent swap stands: `ref` is its transaction hash or the provider's tracking id, on `chain` (our chain id). */
  walletStatus(chain: string, ref: string): Promise<WalletSwapStatus>;
}
