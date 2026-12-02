/**
 * Refunds that come back on the chain sent from (shared/src/contracts/refund.ts): a Relay order made without a wallet
 * there refunds the deposited native coin to a key the browser made for it. We read the key's balance, give the
 * browser the numbers its transfer needs, and broadcast the transfer it signed once we've checked it is exactly one
 * plain native transfer from the key to the address the user typed. The key's secret never comes here.
 *
 * A native refund pays its own fee: the browser sends the balance less the most the fee can be (per chain: see
 * ./refunds-evm.ts and ./refunds-solana.ts), and what the fee doesn't use stays behind.
 */

import { isAddress as isChainAddress } from "@lune-exchange/shared/chains";
import type { RefundBalance, RefundPrepared, RefundPrepareRequest, RefundSend, RefundSent } from "@lune-exchange/shared/contracts/refund";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { PublicKey } from "@solana/web3.js";
import { type Address, BaseError, getAddress, isAddress } from "viem";
import { getCatalog } from "./catalog";
import { evmChainOf } from "./evm";
import { ApiFailure } from "./http";
import { checkEvmRefund, evmBalance, evmMaxFee, prepareEvmRefund } from "./refunds-evm";
import { checkSolanaRefund, prepareSolanaRefund, solanaBalance } from "./refunds-solana";
import { screen } from "./sanctions";

const networkDown = () => new ApiFailure("unavailable", "The network isn't answering right now. Try again in a moment.");

/** The most of a refund the network fee may take; the browser won't sign for more either. */
export const feeOk = (fee: bigint, balance: bigint) => fee > 0n && fee * 10n <= balance;

type Kind = "evm" | "solana";
/** A transfer out of a refund key (`from`) to the address the user typed (`to`). */
type Transfer = { kind: "evm"; chain: string; from: Address; to: Address } | { kind: "solana"; from: PublicKey; to: PublicKey };

/** Refunds can be sent on the EVM chains we take wallet payments on, and on Solana. */
function kindOf(chain: string): Kind {
  if (evmChainOf(chain)) return "evm";
  if (chain === "sol") return "solana";
  throw new ApiFailure("invalid_request", "Refunds on this chain can't be sent from here.");
}

const badAddress = (what: "from" | "to") =>
  what === "to"
    ? new ApiFailure("invalid_request", "Enter a valid address on this chain.", "recipient")
    : new ApiFailure("invalid_request", "This isn't a refund address.");

function evmAddress(text: string, what: "from" | "to"): Address {
  if (!isAddress(text)) throw badAddress(what);
  return getAddress(text);
}

function solanaAddress(text: string, what: "from" | "to"): PublicKey {
  if (!isChainAddress("sol", text)) throw badAddress(what);
  try {
    return new PublicKey(text);
  } catch {
    throw badAddress(what);
  }
}

function transferOn(chain: string, from: string, to: string): Transfer {
  const transfer: Transfer =
    kindOf(chain) === "evm"
      ? { kind: "evm", chain, from: evmAddress(from, "from"), to: evmAddress(to, "to") }
      : { kind: "solana", from: solanaAddress(from, "from"), to: solanaAddress(to, "to") };
  if (transfer.from.toString() === transfer.to.toString())
    throw new ApiFailure("invalid_request", "Enter another address: this one holds the refund.", "recipient");
  return transfer;
}

/** Read errors become one "try again"; our own refusals pass through. */
async function reading<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw error instanceof ApiFailure ? error : networkDown();
  }
}

/** The refunded coin: the chain's native token in 1Click's list. */
async function nativeToken(chain: string): Promise<Token> {
  for (const token of (await getCatalog()).byId.values()) if (token.chain.id === chain && token.contract === null) return token;
  throw new ApiFailure("invalid_request", "Refunds on this chain can't be sent from here.");
}

export async function refundBalance({ chain, address }: { chain: string; address: string }): Promise<RefundBalance> {
  const read = kindOf(chain) === "evm" ? () => evmBalance(chain, evmAddress(address, "from")) : () => solanaBalance(solanaAddress(address, "from"));
  const [token, amount] = await Promise.all([nativeToken(chain), reading(read)]);
  return { balance: { token, amount: amount.toString() } };
}

export async function prepareRefund({ chain, from, to }: RefundPrepareRequest): Promise<RefundPrepared> {
  const t = transferOn(chain, from, to);
  const balance = await reading(() => (t.kind === "evm" ? evmBalance(t.chain, t.from) : solanaBalance(t.from)));
  if (balance === 0n) throw new ApiFailure("invalid_request", "Nothing to send yet.");
  const prepared = await reading<RefundPrepared>(() =>
    t.kind === "evm" ? prepareEvmRefund(t.chain, t.from, t.to, balance) : prepareSolanaRefund(t.from, t.to, balance),
  );
  const fee = prepared.kind === "evm" ? evmMaxFee(prepared) : BigInt(prepared.fee);
  if (!feeOk(fee, balance)) throw new ApiFailure("invalid_request", "The network fee would take more than a tenth of this right now. Try again later.");
  return prepared;
}

/** A node's refusal of a signed refund, in words a person can act on; null when it's the node failing. */
export function refusalOf(said: string): ApiFailure | null {
  if (/nonce too low|already known|already been processed/i.test(said)) return new ApiFailure("invalid_request", "This refund was already sent.");
  if (/insufficient funds|insufficient lamports/i.test(said)) return new ApiFailure("invalid_request", "The network fee went up. Try again.");
  if (/blockhash not found|block height exceeded/i.test(said)) return new ApiFailure("invalid_request", "This took too long to send. Try again.");
  return null;
}

/** Checks the signed refund, then broadcasts it: its hash, and a link to follow it on the chain's explorer. */
export async function sendRefund({ chain, from, to, signed }: RefundSend): Promise<RefundSent> {
  const t = transferOn(chain, from, to);
  const tx = t.kind === "evm" ? await checkEvmRefund(t.chain, t.from, t.to, signed) : checkSolanaRefund(t.from, t.to, signed);
  screen([tx.recipient], "transact");
  try {
    const hash = await tx.send();
    return { hash, url: tx.url(hash) };
  } catch (error) {
    const said = error instanceof BaseError ? `${error.shortMessage} ${error.details}` : error instanceof Error ? error.message : "";
    throw refusalOf(said) ?? networkDown();
  }
}
