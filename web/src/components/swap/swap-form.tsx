import type { ApiError } from "@/lib/api";
import { cn, formatQuantity, toNumber } from "@/lib/format";
import { TERMS_URL } from "../landing/links";
import { Button } from "../ui/button";
import { AddressField } from "./address-field";
import type { Side } from "./draft-store";
import { FlipButton } from "./flip-button";
import { CountdownRing, QuoteDetails } from "./quote-details";
import { AmountInput, QuotedAmount, SwapCard, TickUsd, UnitToggle } from "./swap-card";
import type { QuoteView } from "./use-quote";
import type { SwapDraft } from "./use-swap-draft";

const INFERRED = { typed: null, wallet: "Your connected wallet" } as const;

/**
 * What the route the user can't take yet (`better`) needs: a connected wallet on the chain sent from, or, with one
 * connected, receiving in it (a route that pays only the wallet that signs, like Jupiter's).
 */
const UNLOCK = {
  connect: { note: "Connect a wallet to get more", button: "Connect a wallet to swap" },
  receive: { note: "Receive in your connected wallet to get more", button: "Receive in your connected wallet to swap" },
} as const;

type Unlock = { note: string; act: () => void };

/** What the main button says, whether it can be pressed and whether it unlocks the better rate, in the order to fix things. */
export function swapAction(draft: SwapDraft, quote: QuoteView): { label: string; ready: boolean; unlock?: boolean } {
  if (!draft.from || !draft.to) return { label: "Swap", ready: false };
  if (!draft.request) return { label: "Enter an amount", ready: false };
  if (quote.error?.field === "amount") return { label: "Change the amount", ready: false };
  // Only the wallet swap the user can't take yet can do it.
  if (!quote.data && quote.better && !quote.loading) return { label: UNLOCK[draft.owner ? "receive" : "connect"].button, ready: true, unlock: true };
  if (draft.recipientCheck === "empty") return { label: "Add your receive address", ready: false };
  if (draft.recipientCheck === "invalid" || quote.error?.field === "recipient") return { label: "Check the receive address", ready: false };
  if (!quote.data || quote.stale || quote.loading) return { label: "Getting a price…", ready: false };
  return { label: "Swap", ready: true };
}

/** The note under a quote when a wallet swap would pay more: what it takes, and how much more. */
function BetterNote({ quote, unlock }: { quote: QuoteView; unlock: Unlock }) {
  const { better, data } = quote;
  if (!better || !data || quote.stale) return null;
  const { token } = better.receive;
  const gain = toNumber((BigInt(better.receive.amount) - BigInt(data.receive.amount)).toString(), token.decimals);
  if (gain <= 0) return null;
  const more = `+${formatQuantity(gain, token.symbol)} ${token.symbol}`;
  return (
    <button type="button" onClick={unlock.act} className="text-left underline-offset-2 hover:underline">
      {unlock.note} <span className="text-muted">· {more}</span>
    </button>
  );
}

/**
 * The swap form: send card, flip, receive card, the live price and its all-in cost, both addresses and the main button.
 * Controlled: the screen owns the draft, the quote and what Swap does.
 */
export function SwapForm({
  draft,
  quote,
  onPickToken,
  onSwap,
  onConnect,
  submitting,
  viaWallet,
  orderError,
  notice,
}: {
  draft: SwapDraft;
  quote: QuoteView;
  onPickToken: (side: Side) => void;
  onSwap: () => void;
  /** Opens the wallet sheet. */
  onConnect: () => void;
  /** What the button says while Swap is under way; null when it isn't. */
  submitting: string | null;
  /** The quote Swap takes is signed by the user's wallet: no deposit, so nothing to refund. */
  viaWallet: boolean;
  /** Why the last Swap press failed. */
  orderError: ApiError | null;
  /** One line in place of the price when there is none to get (the token list didn't load). */
  notice?: string | null;
}) {
  const { from, to, owner } = draft;
  const unlock: Unlock = { ...UNLOCK[owner ? "receive" : "connect"], act: owner ? () => draft.setRecipient(owner) : onConnect };
  // The price on screen belongs to this pair (a pair change hides the old pair's numbers until the new ones land).
  const shown = draft.request && quote.data?.send.token.assetId === from?.assetId && quote.data?.receive.token.assetId === to?.assetId ? quote.data : undefined;
  // A refusal (a restricted address) is final: said calmly under the button, nothing to press or retry.
  const restricted = quote.error?.final ? quote.error.message : orderError?.code === "restricted" ? orderError.message : null;
  // Nowhere safe for a refund (Hyperliquid's refunds stay on Hyperliquid): said under the button, like a refusal.
  const unrefundable =
    !viaWallet && draft.from && draft.recipientCheck === "valid" && !draft.refund
      ? `Swaps from ${draft.from.chain.name} can only be refunded on ${draft.from.chain.name}. Receive on an EVM chain or send another token.`
      : null;
  const action = restricted || unrefundable ? { label: "Swap", ready: false } : swapAction(draft, quote);
  const turn = draft.flips > 0 ? draft.flips : undefined;
  const fieldError = (field: NonNullable<ApiError["field"]>) =>
    restricted ? null : orderError?.field === field ? orderError.message : quote.error?.field === field ? quote.error.message : null;
  const missing = quote.error && !quote.error.final && quote.error.field !== "recipient" ? quote.error.message : (notice ?? null);
  const details = !!draft.request || !!missing;

  return (
    <div className="flex flex-col">
      <SwapCard
        key={`from-${turn}`}
        label="You send"
        token={from}
        onPickToken={() => onPickToken("from")}
        danger={quote.error?.field === "amount"}
        enter={turn ? "rise" : undefined}
        below={<UnitToggle unit={draft.unit} token={from} amount={draft.sendAmount} onToggle={draft.toggleUnit} />}
      >
        <AmountInput value={draft.entry} onChange={draft.setEntry} unit={draft.unit} danger={quote.error?.field === "amount"} />
      </SwapCard>

      <FlipButton turns={draft.flips} onFlip={() => draft.flip(quote.stale ? null : shown?.receive)} disabled={!from || !to} />

      <SwapCard
        key={`to-${turn}`}
        label="You receive"
        token={to}
        onPickToken={() => onPickToken("to")}
        enter={turn ? "drop" : undefined}
        below={<TickUsd value={shown?.receiveUsd ?? null} />}
      >
        <QuotedAmount amount={shown?.receive.amount ?? null} token={to} loading={quote.loading && !!draft.request} stale={quote.stale} />
      </SwapCard>

      {/* Opens with the first amount (an input's own shift, so CLS stays 0): no empty space before there's a quote. */}
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          details ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className={cn("min-h-0", details && "pt-3")}>
          {details && (
            <QuoteDetails
              quote={shown}
              loading={quote.loading}
              missing={missing}
              better={quote.better && quote.data && !quote.stale ? <BetterNote quote={quote} unlock={unlock} /> : null}
              ring={
                <CountdownRing
                  secondsLeft={quote.secondsLeft}
                  totalSeconds={quote.totalSeconds}
                  refreshing={quote.loading || quote.refreshing || quote.stale}
                  onRefresh={quote.refresh}
                />
              }
            />
          )}
        </div>
      </div>

      <div className="mt-3">
        <AddressField
          label="Receive address"
          token={to}
          value={draft.recipient}
          onChange={draft.setRecipient}
          check={draft.recipientCheck}
          hint={to ? `Where your ${to.symbol} arrives, on ${to.chain.name}.` : ""}
          error={fieldError("recipient")}
          inferred={INFERRED[draft.recipientSource ?? "typed"]}
        />
      </div>

      <Button
        block
        variant={action.ready ? "primary" : "secondary"}
        disabled={!action.ready || !!submitting}
        onClick={action.unlock ? unlock.act : onSwap}
        className="mt-4"
      >
        {submitting ?? action.label}
      </Button>
      {restricted || unrefundable ? (
        <p role="status" className="mt-3 text-center text-[13px] text-muted text-pretty motion-safe:animate-rise">
          {restricted ?? unrefundable}
        </p>
      ) : orderError && !orderError.field ? (
        <p
          role="alert"
          className={cn("mt-3 text-center text-[13px] text-pretty motion-safe:animate-rise", orderError.status === 0 ? "text-muted" : "text-danger")}
        >
          {orderError.message}
        </p>
      ) : (
        <p className="mt-3 text-center text-[12px] text-muted">
          By swapping you agree to the{" "}
          <a href={TERMS_URL} className="underline decoration-muted/40 underline-offset-2 transition-colors hover:text-ink">
            Terms
          </a>
          .
        </p>
      )}
    </div>
  );
}
