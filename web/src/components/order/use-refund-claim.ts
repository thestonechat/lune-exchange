import { isAddress } from "@lune-exchange/shared/chains";
import type { ClaimQuoteRequest, ClaimRequest } from "@lune-exchange/shared/contracts/claim";
import type { Order, OrderState, OrderStatus } from "@lune-exchange/shared/contracts/quote";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { FINAL, queries, queryKeys } from "@/lib/queries";
import { walletOn } from "@/lib/refund";
import { checkClaim, keyFor, signIntent } from "@/lib/refund-key";
import { findClaim, rememberClaim } from "@/lib/refund-link";
import type { AddressCheck } from "../swap/use-swap-draft";
import { useWallet } from "../wallet/wallet-store";

/**
 * loading · no-key (this browser has no key for the refund) · error (the balance couldn't be read) · form · sending (a
 * claim is on its way) · sent · returning (the last claim failed; its funds are on their way back) · empty (nothing in
 * the account: claimed already, or the refund is still arriving; the balance is read again on a timer).
 */
export type ClaimPhase = "loading" | "no-key" | "error" | "form" | "sending" | "sent" | "returning" | "empty";

/**
 * A refund waiting in this order's refund key account, claimed from the browser: where it should go (the same token on
 * the chain sent from by default, or any other), a live price for that, then the claim (an order paid from the account:
 * its transfer checked, signed here and handed back) and its progress, which survives a reload.
 *
 * `keys`: the secrets this browser has for the order (null while they are read); the one that controls the refund
 * account is used.
 */
function phaseOf(
  key: string | null | undefined,
  claim: { following: boolean; state: OrderState | undefined; submitted: boolean },
  balance: { failed: boolean; read: boolean; funded: boolean },
): ClaimPhase {
  if (key === undefined) return "loading";
  if (key === null) return "no-key";
  const moving = claim.following && (!claim.state || !FINAL.includes(claim.state));
  // Funds still in the account: a claim that hasn't taken them (its submit lost, or never made) is no claim, but one
  // just submitted or already under way is. Funds arriving after a finished claim can be claimed again.
  if (balance.funded) return moving && (claim.submitted || (!!claim.state && claim.state !== "awaiting_deposit")) ? "sending" : "form";
  if (claim.state === "success") return "sent";
  if (moving) return "sending";
  if (balance.failed) return "error";
  if (!balance.read) return "loading";
  return claim.state ? "returning" : "empty";
}

export function useRefundClaim(status: OrderStatus, keys: readonly string[] | null) {
  const { order } = status;
  const account = order.refundTo;
  const refunded = order.send.token;
  const qc = useQueryClient();
  const solana = useWallet((s) => s.account?.address ?? null);
  const evm = useWallet((s) => s.evm?.address ?? null);

  const [key, setKey] = useState<string | null>();
  const candidates = keys?.join(" ");
  useEffect(() => {
    if (candidates === undefined) return;
    let live = true;
    void keyFor(account, candidates ? candidates.split(" ") : []).then((found) => {
      if (live) setKey(found);
    });
    return () => {
      live = false;
    };
  }, [account, candidates]);

  const [claimId, setClaimId] = useState(() => findClaim(order.deposit.address));
  const followed = useQuery({ ...queries.order(claimId ?? ""), enabled: !!claimId });
  const balance = useQuery(queries.claimBalance(key ? account : null, refunded.assetId));
  const tokens = useQuery(queries.tokens());

  const [assetId, setAssetId] = useState(refunded.assetId);
  const [typed, setTyped] = useState("");
  const to = tokens.data?.find((t) => t.assetId === assetId) ?? (assetId === refunded.assetId ? refunded : null);
  // A connected wallet on the chain the refund goes to stands in while nothing is typed.
  const fromWallet = !typed && to ? walletOn(to.chain.id, { solana, evm }) : null;
  const recipient = typed || fromWallet || "";
  const recipientCheck: AddressCheck = !recipient ? "empty" : to && isAddress(to.chain.id, recipient) ? "valid" : "invalid";

  const held = balance.data?.balance;
  const funded = !!held && BigInt(held.amount) > 0n;
  const amount = held?.amount ?? "0";
  const valid = recipientCheck === "valid" ? recipient : undefined;
  const request = useMemo<ClaimQuoteRequest | null>(
    () => (funded && to ? { account, from: refunded.assetId, to: to.assetId, amount, recipient: valid } : null),
    [funded, to, account, refunded.assetId, amount, valid],
  );
  const preview = useQuery(queries.claimQuote(request));

  const claim = useMutation({
    mutationFn: async (want: ClaimRequest): Promise<Order> => {
      if (!key) throw new ApiError(0, "internal", "Open this swap's original link to claim your refund.");
      const made = await api.claim(want);
      // Nothing is signed unless the transfer is exactly the claim asked for: this amount, this account, this address.
      if (checkClaim(made, { account, asset: want.from, to: want.to, amount: want.amount, recipient: want.recipient }) !== null)
        throw new ApiError(0, "internal", "The refund we got back didn't match your request, so nothing was signed. Try again.");
      const signed = await signIntent(key, made.intent.payload);
      // Kept before submitting: if the answer gets lost, the page still follows the claim.
      rememberClaim(order.deposit.address, made.order.deposit.address);
      await api.claimSubmit({ signed });
      return made.order;
    },
    onSettled: () => {
      setClaimId(findClaim(order.deposit.address));
      void qc.invalidateQueries({ queryKey: queryKeys.claimBalance(account, refunded.assetId) });
    },
  });

  // The claim's own order says how it went; one that can't be found is as good as none.
  const claimState = followed.isError ? undefined : followed.data?.state;
  const phase = phaseOf(
    key,
    { following: !!claimId && !followed.isError, state: claimState, submitted: claim.isSuccess },
    { failed: balance.isError, read: !!held, funded },
  );

  const ready = recipientCheck === "valid" && !!preview.data && !preview.isError && !claim.isPending;
  const edit =
    <T>(set: (value: T) => void) =>
    (value: T) => {
      claim.reset();
      set(value);
    };

  return {
    phase,
    balance: held ?? null,
    /** The claim being followed, once its order has been read. */
    claimStatus: followed.data ?? null,
    to,
    pickToken: edit(setAssetId),
    tokens: tokens.data,
    setRecipient: edit((text: string) => setTyped(text.trim())),
    recipient,
    recipientCheck,
    fromWallet: !!fromWallet,
    preview,
    /** The last claim came back (failed or refunded) and can be tried again. */
    retried: claimState === "refunded" || claimState === "failed",
    ready,
    start: () => {
      if (ready && to && valid) claim.mutate({ account, from: refunded.assetId, to: to.assetId, amount, recipient: valid });
    },
    pending: claim.isPending,
    error: claim.error instanceof ApiError ? claim.error : claim.error ? new ApiError(0, "internal", "Something went wrong. Try again in a moment.") : null,
    reload: () => void balance.refetch(),
  };
}

export type RefundClaimState = ReturnType<typeof useRefundClaim>;
