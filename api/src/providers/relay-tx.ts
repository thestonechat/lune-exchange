/**
 * Relay's wallet transactions, checked before the browser gets them (the quote itself already passed `checkQuote`).
 *
 * EVM: an optional `approve` and then one deposit to the depository, decoded (`depositNative` / `depositErc20`): it
 * credits the owner, commits to the checked order and pays exactly the amount. The approval is rebuilt by us for the
 * exact amount, to the depository. A router call (a swap before the deposit) runs calls we can't check: refused.
 * Solana: exactly one deposit to Relay's depository program, for the owner, decoded the same way (compute-budget
 * settings aside, which we don't pass on). Signature steps (permits) and anything else are refused.
 */
import type { WalletSwap } from "@lune-exchange/shared/contracts/wallet";
import { ComputeBudgetProgram, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { decodeFunctionData, erc20Abi, type Hex, parseAbi } from "viem";
import { z } from "zod";
import { approvalFor, checkedTransaction } from "./evm-swap";
import type { RelayQuote, RelayStep } from "./relay-client";
import { DEPOSITORY, SOLANA_DEPOSITORY, sameAddress } from "./relay-map";
import { paysExactly, refused } from "./relay-protocol";
import { lookupTables, solanaTransaction } from "./solana-swap";
import type { WalletSwapInput } from "./types";

type Order = RelayQuote["order"];
const units = z.string().regex(/^\d+$/);
const hex = z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/);
const evmTxSchema = z.object({ to: z.string(), data: hex.default("0x"), value: units.default("0"), chainId: z.number() });
const DEPOSITS = parseAbi([
  "function depositNative(address depositor, bytes32 id)",
  "function depositErc20(address depositor, address token, uint256 amount, bytes32 id)",
]);

const decode = <T>(run: () => T): T => {
  try {
    return run();
  } catch {
    throw refused();
  }
};

/** The steps as `[approve?, main]`: one transaction step, after at most one approval. */
function splitSteps(steps: RelayStep[]): [RelayStep | null, RelayStep] {
  const main = steps.at(-1);
  const approve = steps.length === 2 ? (steps[0] ?? null) : null;
  if (!main || steps.length > 2 || (steps.length === 2 && approve?.id !== "approve")) throw refused();
  if (main.kind !== "transaction" || main.id !== "deposit" || (approve && approve.kind !== "transaction")) throw refused();
  return [approve, main];
}

/** A depository deposit must credit the owner, commit to the order and pay exactly the amount, in the right coin. */
function checkDeposit(input: WalletSwapInput, data: Hex, value: bigint, order: Order) {
  const { functionName, args } = decode(() => decodeFunctionData({ abi: DEPOSITS, data }));
  const native = input.from.contract === null;
  const [depositor] = args;
  const id = args.at(-1) as Hex;
  const paid =
    functionName === "depositNative"
      ? native && value === input.amount
      : !native && sameAddress(input.from.chain.id, args[1], input.from.contract ?? "") && args[2] === input.amount;
  if (
    !order ||
    !paid ||
    !paysExactly(order, input.from, input.amount) ||
    !sameAddress("eth", depositor, input.owner) ||
    id.toLowerCase() !== order.id.toLowerCase()
  )
    throw refused();
}

export async function evmSwap(
  input: WalletSwapInput,
  quote: RelayQuote,
  order: Order,
): Promise<Pick<Extract<WalletSwap, { kind: "evm" }>, "approval" | "transaction">> {
  const chain = input.from.chain.id;
  const [approve, main] = splitSteps(quote.steps);
  const parsed = evmTxSchema.safeParse(main.data);
  if (!parsed.success) throw refused();
  const { to, data, chainId } = parsed.data;
  const value = BigInt(parsed.data.value);
  const token = input.from.contract;
  if (value !== (token ? 0n : input.amount)) throw refused();
  if (!sameAddress(chain, to, DEPOSITORY)) throw refused();
  checkDeposit(input, data as Hex, value, order);
  const transaction = checkedTransaction(chain, input.owner, { to, data, value, chainId }, [DEPOSITORY], value);
  if (!token) {
    if (approve) throw refused();
    return { approval: null, transaction };
  }
  if (approve) {
    const step = evmTxSchema.safeParse(approve.data);
    const call =
      step.success && sameAddress(chain, step.data.to, token) ? decode(() => decodeFunctionData({ abi: erc20Abi, data: step.data.data as Hex })) : null;
    if (call?.functionName !== "approve" || !sameAddress(chain, call.args[0], to)) throw refused();
  }
  return { approval: await approvalFor(chain, token, input.owner, to, input.amount), transaction };
}

const solanaDataSchema = z.object({
  instructions: z.array(
    z.object({
      programId: z.string(),
      keys: z.array(z.object({ pubkey: z.string(), isSigner: z.boolean(), isWritable: z.boolean() })),
      data: z.string().regex(/^(?:[0-9a-fA-F]{2})*$/),
    }),
  ),
  addressLookupTableAddresses: z.array(z.string()).default([]),
});

/** Anchor discriminators of the depository's `deposit_native` and `deposit_token` (sha256("global:<name>")[0..8]). */
const DEPOSIT_NATIVE = "0d9e0ddf5fd51c06";
const DEPOSIT_TOKEN = "0b9c60da27a3b413";

/**
 * The transaction's one instruction, the depository's: `<discriminator><amount u64 LE><order id>`, paid (account 1,
 * the one signer) and credited (account 2, the depositor) by the owner. Live, Relay sends nothing else; compute-budget
 * settings are dropped (we don't pass on another's fee settings), anything more is refused.
 */
function checkSolanaDeposit(input: WalletSwapInput, instructions: TransactionInstruction[], order: Order): TransactionInstruction {
  const budget = ComputeBudgetProgram.programId.toBase58();
  const [deposit, ...more] = instructions.filter((ix) => ix.programId.toBase58() !== budget);
  if (!deposit || more.length > 0 || deposit.programId.toBase58() !== SOLANA_DEPOSITORY || deposit.data.length !== 48 || !order) throw refused();
  const kind = deposit.data.subarray(0, 8).toString("hex");
  const amount = deposit.data.readBigUInt64LE(8);
  const id = `0x${deposit.data.subarray(16).toString("hex")}`;
  const signers = deposit.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58());
  const signed = signers.length === 1 && signers[0] === input.owner && deposit.keys[1]?.pubkey.toBase58() === input.owner;
  if (
    kind !== (input.from.contract ? DEPOSIT_TOKEN : DEPOSIT_NATIVE) ||
    amount !== input.amount ||
    id !== order.id.toLowerCase() ||
    !signed ||
    deposit.keys[2]?.pubkey.toBase58() !== input.owner ||
    !paysExactly(order, input.from, input.amount)
  )
    throw refused();
  return deposit;
}

export async function solanaSwap(
  input: WalletSwapInput,
  quote: RelayQuote,
  order: Order,
): Promise<Pick<Extract<WalletSwap, { kind: "solana" }>, "transaction" | "lastValidBlockHeight">> {
  const [step, ...more] = quote.steps;
  const parsed = solanaDataSchema.safeParse(step?.data);
  if (!step || more.length > 0 || step.kind !== "transaction" || step.id !== "deposit" || !parsed.success) throw refused();
  const instructions = decode(() =>
    parsed.data.instructions.map(
      (ix) =>
        new TransactionInstruction({
          programId: new PublicKey(ix.programId),
          keys: ix.keys.map((k) => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })),
          data: Buffer.from(ix.data, "hex"),
        }),
    ),
  );
  const deposit = checkSolanaDeposit(input, instructions, order);
  return solanaTransaction(input.owner, [deposit], await lookupTables(parsed.data.addressLookupTableAddresses));
}
