/**
 * Mayan from Solana: the SDK's Swift instructions, checked program by program and the order decoded, then compiled into
 * one transaction for the owner. Most come wrapped in Mayan's CPI proxy, which calls the program named by its first
 * account. The order takes its input from its vault (its state's token account for the asset locked): the SDK moves the
 * input there first, by transfer, or by a Jupiter swap when the order locks another asset (SOL into WETH).
 */
import { createHash } from "node:crypto";
import type { WalletSwap } from "@lune-exchange/shared/contracts/wallet";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { ComputeBudgetProgram, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { toHex } from "viem";
import { env } from "../env";
import { ApiFailure } from "../http";
import { rpc } from "../solana";
import { WSOL } from "../wallet-swap-status";
import { checkOrder, expectedOrder, refused, type SwiftOrder } from "./mayan-order";
import { type MayanQuote, ZERO_ADDRESS } from "./mayan-quote";
import { COMMON_PROGRAMS, checkPrograms, solanaTransaction } from "./solana-swap";
import type { WalletSwapInput } from "./types";

/** Swift V2 (docs, Chains & Contracts, Nov 30 2026). */
const SWIFT_V2 = "mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny";
/** Mayan's CPI proxy: in the SDK's `addresses` (16.1.0), not yet in the docs' table. */
const CPI_PROXY = "D8C8iW6zmoKg5TRr8nQ7h14TMWqQX8FiBdj2ju5MF3wa";
/**
 * Jupiter v6, for the source swap. The SDK may route it through Titan or DFlow instead; their amounts we can't read, so
 * such a build is refused.
 */
const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const TOKEN_PROGRAMS = [TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58()];
const PROGRAMS = [...COMMON_PROGRAMS, SWIFT_V2, JUPITER];
/** At most 2 lamports per compute unit: under 0.003 SOL at the 1.4M unit cap. */
const MAX_PRIORITY_PRICE = 2_000_000n;

const anchor = (name: string) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
const INIT_ORDER = anchor("init_order");
/**
 * Each Jupiter route's accounts: the owner signing, the account it spends, the one it fills (as the SDK validates them,
 * 16.1.0); and where it reads `in_amount`, after the discriminator (and the shared accounts' id byte).
 */
const JUPITER_ROUTES = new Map([
  [anchor("route_v2").toString("hex"), { authority: 0, source: 1, destination: 7, inAmount: 8 }],
  [anchor("shared_accounts_route_v2").toString("hex"), { authority: 1, source: 2, destination: 5, inAmount: 9 }],
]);
/** SPL token instructions a swap may use: transfer, transfer checked, close account, sync native. */
const TOKEN = { transfer: 3, close: 9, transferChecked: 12, syncNative: 17 } as const;

/** `owner`'s associated account for `mint` under `program`. */
const ata = (mint: string, owner: PublicKey, program = TOKEN_PROGRAM_ID) => getAssociatedTokenAddressSync(new PublicKey(mint), owner, true, program);
const is = (key: PublicKey | undefined, ...expected: PublicKey[]) => !!key && expected.some((e) => e.equals(key));

/** An instruction as its program sees it: the proxy forwards the rest to the program in its first account. */
function unwrap(ix: TransactionInstruction): TransactionInstruction {
  if (ix.programId.toBase58() !== CPI_PROXY) return ix;
  const [target, ...keys] = ix.keys;
  if (!target) throw refused();
  return new TransactionInstruction({ programId: target.pubkey, keys, data: ix.data });
}

/**
 * Swift V2 `init_order`: its accounts are the trader (refunds go there), the relayer (pays: the owner, not gasless),
 * the order state, the state's token account for the mint locked (the vault the order takes its input from), the
 * relayer's, the payload account (the program itself: none), the mint locked, the fee manager, the token program.
 * Returns the order, its state and its vault.
 */
function initOrder(ix: TransactionInstruction, owner: PublicKey, mint: string, program: PublicKey) {
  const data = ix.data;
  const [trader, relayer, state, stateAccount, relayerAccount, payload, locked, , tokenProgram] = ix.keys;
  const vault = state && ata(mint, state.pubkey, program);
  if (
    data.length !== 198 ||
    !data.subarray(0, 8).equals(INIT_ORDER) ||
    !trader?.pubkey.equals(owner) ||
    !relayer?.pubkey.equals(owner) ||
    !state ||
    !vault ||
    !is(stateAccount?.pubkey, vault) ||
    !is(relayerAccount?.pubkey, ata(mint, owner, program)) ||
    payload?.pubkey.toBase58() !== SWIFT_V2 ||
    locked?.pubkey.toBase58() !== mint ||
    !is(tokenProgram?.pubkey, program)
  )
    throw refused();
  const hex = (start: number) => toHex(data.subarray(start, start + 32));
  // InitSwiftLayout (SDK 16.1.0): amountInMin@8, nativeInput@16, feeSubmit@17, destAddress@25, destinationChain@57,
  // tokenOut@59, amountOutMin@91, gasDrop@99, feeCancel@107, feeRefund@115, deadline@123, refAddress@131,
  // feeRateRef@163, feeRateMayan@164, auctionMode@165, randomKey@166.
  const order: SwiftOrder = {
    trader: toHex(trader.pubkey.toBytes()),
    destAddr: hex(25),
    destChainId: data.readUInt16LE(57),
    tokenOut: hex(59),
    minAmountOut: data.readBigUInt64LE(91),
    gasDrop: data.readBigUInt64LE(99),
    referrerAddr: hex(131),
    referrerBps: data.readUInt8(163),
  };
  return { order, state: state.pubkey, vault };
}

/**
 * Throws unless the instructions call only the programs allowed, open exactly the order expected (with the protocol
 * fee the quote states), and move exactly the swap's amount from the owner's account for the input into the order's
 * vault, and nothing anywhere else: SOL in is wrapped whole (into the vault, or the owner's wrapped-SOL account the
 * source swap spends); a token goes in by transfer when the order locks it, else through the Jupiter swap alone.
 * Returns the least that can arrive.
 */
export function checkSolanaSwift(instructions: readonly TransactionInstruction[], input: WalletSwapInput, quote: MayanQuote, referrer: string | null): bigint {
  const calls = instructions.map(unwrap);
  checkPrograms(calls, PROGRAMS);
  const owner = new PublicKey(input.owner);
  const locked = !quote.swiftInputContract || quote.swiftInputContract === ZERO_ADDRESS ? WSOL : quote.swiftInputContract;
  const inits = calls.filter((ix) => ix.programId.toBase58() === SWIFT_V2);
  const [init] = inits;
  if (inits.length !== 1 || !init) throw refused();
  const program = quote.swiftInputContractStandard === "spl2022" ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const { order, state, vault } = initOrder(init, owner, locked, program);
  if (init.data.readUInt8(164) !== (quote.protocolBps ?? 0)) throw refused();
  const native = input.from.contract === null;
  const fromMint = input.from.contract ?? WSOL;
  const direct = fromMint === locked;
  const wrapInto = direct ? vault : ata(WSOL, owner);
  // The owner's account for the input, under either token program (the swap's input may be a Token-2022 mint).
  const sources = [ata(fromMint, owner), ata(fromMint, owner, TOKEN_2022_PROGRAM_ID)];
  let [lamports, tokens, swapped] = [0n, 0n, 0n];
  for (const { programId, keys, data } of calls) {
    const id = programId.toBase58();
    const key = (i: number) => keys[i]?.pubkey;
    if (id === SystemProgram.programId.toBase58()) {
      if (data.length !== 12 || data.readUInt32LE(0) !== 2 || !is(key(0), owner) || !is(key(1), wrapInto)) throw refused();
      lamports += data.readBigUInt64LE(4);
    } else if (TOKEN_PROGRAMS.includes(id)) {
      const tag = data.readUInt8(0);
      if (tag === TOKEN.transfer || tag === TOKEN.transferChecked) {
        // Transfer: source, destination, authority; transfer checked names the mint second.
        const [to, authority] = tag === TOKEN.transfer ? [1, 2] : [2, 3];
        if (!is(key(0), ...sources) || !is(key(to), vault) || !is(key(authority), owner)) throw refused();
        tokens += data.readBigUInt64LE(1);
      }
      // Closing a wrapped-SOL account gives its lamports back: to the owner only.
      else if (tag === TOKEN.close) {
        if (!is(key(1), owner)) throw refused();
      } else if (tag !== TOKEN.syncNative) throw refused();
    } else if (id === ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()) {
      // Create (or create if missing), paying rent only for the owner's accounts and the order's.
      if (data.length > 1 || (data[0] ?? 0) > 1 || !is(key(2), owner, state)) throw refused();
    } else if (id === JUPITER) {
      const route = JUPITER_ROUTES.get(data.subarray(0, 8).toString("hex"));
      if (!route || !is(key(route.authority), owner) || !is(key(route.source), ...sources) || !is(key(route.destination), vault)) throw refused();
      swapped += data.readBigUInt64LE(route.inAmount);
    } else if (id === ComputeBudgetProgram.programId.toBase58() && data.readUInt8(0) === 3 && data.readBigUInt64LE(1) > MAX_PRIORITY_PRICE) {
      throw refused();
    }
  }
  const { amount } = input;
  if (lamports !== (native ? amount : 0n) || tokens !== (direct && !native ? amount : 0n) || swapped !== (direct ? 0n : amount)) throw refused();
  return checkOrder(order, expectedOrder(input, quote, referrer), input.to);
}

type Built = Pick<Extract<WalletSwap, { kind: "solana" }>, "transaction" | "lastValidBlockHeight"> & { minReceive: bigint };

/**
 * The Swift order from Solana, built by the SDK (loaded only now: quotes never need it) with our RPC, checked, and
 * compiled for the owner with the lookup tables the SDK read through that RPC.
 */
export async function solanaSwift(quote: MayanQuote, input: WalletSwapInput, referrer: string | null): Promise<Built> {
  let built: Awaited<ReturnType<typeof import("@mayanfinance/swap-sdk").createSwiftFromSolanaInstructions>>;
  try {
    const { createSwiftFromSolanaInstructions } = await import("@mayanfinance/swap-sdk");
    const sdkQuote = quote as unknown as Parameters<typeof createSwiftFromSolanaInstructions>[0];
    built = await createSwiftFromSolanaInstructions(sdkQuote, input.owner, input.recipient, referrer, rpc(), { apiKey: env().MAYAN_API_KEY });
  } catch (error) {
    console.error("Mayan Solana build failed", error instanceof Error ? error.message : error);
    throw new ApiFailure("unavailable", "Swaps are unavailable right now. Try again in a moment.");
  }
  // Another signer, or a second transaction for the source swap, can't be sent from a wallet alone.
  if (built.signers.length > 0 || built.swapMessageV0Params) throw refused();
  let minReceive: bigint;
  try {
    minReceive = checkSolanaSwift(built.instructions, input, quote, referrer);
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    throw refused();
  }
  return { ...(await solanaTransaction(input.owner, built.instructions, built.lookupTables)), minReceive };
}
