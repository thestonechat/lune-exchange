import { CHAINS } from "@lune-exchange/shared/chains";
import type { Order } from "@lune-exchange/shared/contracts/quote";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, isApiError } from "@/lib/api";
import { queryKeys } from "@/lib/queries";
import { Button } from "../ui/button";
import { Logo } from "../ui/token-avatar";
import { type Family, sendFromEvmWallet, signAndSend, useWallet, walletErrorMessage } from "../wallet/wallet-store";

/** Which wallet can make an order's deposit in one tap: a Solana one on Solana, an EVM one on chains it can switch to. */
export function payingFamily(order: Order): Family | null {
  const chain = order.send.token.chain.id;
  return chain === "sol" ? "solana" : CHAINS[chain]?.evmChainId ? "evm" : null;
}

export const canPayWithWallet = (order: Order) => payingFamily(order) !== null;

/** The server builds the exact transfer from the order (so it can't differ from it); the wallet signs and sends it. */
const SEND: Record<Family, (id: string, owner: string) => Promise<string>> = {
  solana: async (id, owner) => signAndSend((await api.solanaDeposit({ id, owner })).transaction),
  evm: async (id, owner) => {
    const { chain, transaction } = await api.evmDeposit({ id, owner });
    return sendFromEvmWallet(chain, transaction);
  },
};

const messageOf = (error: unknown) =>
  isApiError(error) ? error.message : walletErrorMessage(error, "Your wallet couldn't send it. Try again, or send it manually.");

/**
 * "Pay with Phantom" or "Pay with MetaMask": the deposit in one tap, from the connected wallet that can make it.
 * `queryId`: the id the page follows the order by (a bare deposit address on older NEAR Intents links).
 */
export function PayWithWallet({ order, queryId }: { order: Order; queryId: string }) {
  const qc = useQueryClient();
  const { wallet, account, evm, setSheet, setFocus } = useWallet();
  const family = payingFamily(order) ?? "solana";
  // The header shows first the wallet that pays this deposit.
  useEffect(() => setFocus(family), [family, setFocus]);
  const payer =
    family === "evm"
      ? evm && { name: evm.wallet.name, icon: evm.wallet.icon, address: evm.address }
      : wallet && account && { name: wallet.name, icon: wallet.icon, address: account.address };
  const id = order.id;

  const pay = useMutation({
    mutationFn: async (owner: string) => {
      const txHash = await SEND[family](id, owner);
      // Telling the provider the hash only speeds it up: its own watcher would see the deposit anyway.
      return api.noteDeposit({ id, txHash }).catch(() => null);
    },
    onSuccess: (status) => {
      if (status) qc.setQueryData(queryKeys.order(queryId), status);
      void qc.invalidateQueries({ queryKey: queryKeys.order(queryId) });
    },
  });

  if (!payer)
    return (
      <Button block variant="primary" onClick={() => setSheet(true)}>
        Pay with your wallet
      </Button>
    );
  return (
    <div className="flex flex-col gap-2">
      {/* Once sent, no second press: the deposit can take a while to show up. */}
      <Button block variant="primary" disabled={pay.isPending || pay.isSuccess} onClick={() => pay.mutate(payer.address)}>
        <Logo src={payer.icon} label={payer.name} className="size-6! rounded-md" />
        {pay.isPending ? "Confirm in your wallet…" : pay.isSuccess ? "Sent. Waiting for it to arrive…" : `Pay with ${payer.name}`}
      </Button>
      {pay.error && (
        <p role="alert" className="text-center text-[13px] text-muted text-pretty motion-safe:animate-rise">
          {messageOf(pay.error)}
        </p>
      )}
    </div>
  );
}
