import { describe, expect, test } from "bun:test";
import { SOL, token, USDC } from "@lune-exchange/shared/fixtures";
import {
  AuthorityType,
  createApproveInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createSetAuthorityInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { type Hex, pad, toFunctionSelector, toHex, zeroAddress } from "viem";
import { ApiFailure } from "../http";
import evmEthSol from "./fixtures/mayan/evm-eth-sol.json";
import evmUsdcBaseSol from "./fixtures/mayan/evm-usdc-base-sol.json";
import solSolEth from "./fixtures/mayan/sol-sol-eth.json";
import solUsdcArb from "./fixtures/mayan/sol-usdc-arb.json";
import { type BuiltEvm, checkEvmSwift } from "./mayan-evm";
import type { MayanQuote } from "./mayan-quote";
import { checkSolanaSwift } from "./mayan-solana";
import type { WalletSwapInput } from "./types";

// The research addresses the fixtures were built for (no funds), the stand-in fee wallets, and someone else.
const OWNER_EVM = "0xAc996311c41FFCdA956c6D0A6aF0947Fd46D97CD";
const OWNER_SOL = "9kVesLigvCLyHsuFsX72SUVFDH5nG8TL2mE3ZwjRBJge";
const FEE_EVM = "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3";
const FEE_SOL = "4N5X36bCZM2T6VNAR8MYLDuZcLc5gyicnMPNuchBST1E";
const OTHER_SOL = "So11111111111111111111111111111111111111112";
const STRANGER = new PublicKey(Buffer.alloc(32, 7));

const ETH = token("ETH", "eth", 18, { assetId: "nep141:eth.omft.near", priceUsd: 3000 });
const USDC_BASE = token("USDC", "base", 6, { contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", priceUsd: 1 });
const USDC_ARB = token("USDC", "arb", 6, { contract: "0xaf88d065e77c8cc2239327c5edb3a432268e5831", priceUsd: 1 });
const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";

const quoteOf = (fixture: { quote: unknown }) => fixture.quote as MayanQuote;
const builtOf = ({ tx }: typeof evmEthSol): BuiltEvm => ({ to: tx.to, data: tx.data, value: BigInt(tx.value), chainId: tx.chainId });
const instructionsOf = ({ instructions }: typeof solSolEth) =>
  instructions.map(
    (ix) =>
      new TransactionInstruction({
        programId: new PublicKey(ix.programId),
        keys: ix.keys.map((k) => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })),
        data: Buffer.from(ix.data, "base64"),
      }),
  );

const ethToSol: WalletSwapInput = { from: ETH, to: SOL, amount: 330_000_000_000_000_000n, owner: OWNER_EVM, recipient: OWNER_SOL };
const usdcBaseToSol: WalletSwapInput = { from: USDC_BASE, to: USDC, amount: 1_000_000_000n, owner: OWNER_EVM, recipient: OWNER_SOL };
const solToEth: WalletSwapInput = { from: SOL, to: ETH, amount: 7_000_000_000n, owner: OWNER_SOL, recipient: OWNER_EVM };
const usdcSolToArb: WalletSwapInput = { from: USDC, to: USDC_ARB, amount: 1_000_000_000n, owner: OWNER_SOL, recipient: OWNER_EVM };

const refusedSwap = { code: "unavailable", message: "This swap didn't pass Lune's checks, so it was stopped before anything was sent. Try again." };

const CREATE_ORDER = toFunctionSelector(
  "createOrderWithToken(address,uint256,(uint8,bytes32,bytes32,uint16,bytes32,bytes32,uint64,uint64,uint64,uint64,uint64,uint8,uint8,bytes32),bytes)",
).slice(2);

/** The transaction with the token and amount the Swift order itself takes (inside the Forwarder call) replaced. */
function withOrderInput(built: BuiltEvm, tokenIn: Hex, amountIn: bigint): BuiltEvm {
  const at = built.data.indexOf(CREATE_ORDER, 10) + CREATE_ORDER.length;
  return { ...built, data: built.data.slice(0, at) + pad(tokenIn).slice(2) + toHex(amountIn, { size: 32 }).slice(2) + built.data.slice(at + 128) };
}

describe("checkEvmSwift", () => {
  test("ETH: swap-and-forward into a Swift order for our recipient, value = amount", () => {
    const { transaction, minReceive } = checkEvmSwift(builtOf(evmEthSol), ethToSol, quoteOf(evmEthSol), FEE_EVM);
    expect(transaction).toMatchObject({ from: OWNER_EVM, to: "0x337685fdaB40D39bd02028545a4FfA7D287cC3E2", value: "0x494654067e10000", chainId: "0x1" });
    expect(minReceive).toBe(7_605_248_730n);
  });

  test("USDC: forwardERC20 of exactly the amount, no value", () => {
    const { transaction, minReceive } = checkEvmSwift(builtOf(evmUsdcBaseSol), usdcBaseToSol, quoteOf(evmUsdcBaseSol), FEE_EVM);
    expect(transaction).toMatchObject({ value: "0x0", chainId: "0x2105" });
    expect(minReceive).toBe(998_965_488n);
  });

  test("refuses another recipient, token, amount, referrer, contract, chain or value", () => {
    const built = builtOf(evmEthSol);
    const quote = quoteOf(evmEthSol);
    const check =
      (input: WalletSwapInput, tx = built, referrer: string | null = FEE_EVM) =>
      () =>
        checkEvmSwift(tx, input, quote, referrer);
    expect(check({ ...ethToSol, recipient: OTHER_SOL })).toThrow(ApiFailure);
    expect(check({ ...ethToSol, to: USDC })).toThrow(refusedSwap.message);
    expect(check({ ...ethToSol, owner: FEE_EVM })).toThrow(refusedSwap.message);
    expect(check({ ...ethToSol, amount: 1n })).toThrow(refusedSwap.message);
    expect(check(ethToSol, built, null)).toThrow(refusedSwap.message);
    expect(check(ethToSol, { ...built, to: FEE_EVM })).toThrow(refusedSwap.message);
    expect(check(ethToSol, { ...built, chainId: 8453 })).toThrow(refusedSwap.message);
    expect(check(ethToSol, { ...built, value: built.value + 1n })).toThrow(refusedSwap.message);
    expect(check(ethToSol, { ...built, value: 0n })).toThrow(refusedSwap.message);
    expect(check({ ...ethToSol, from: token("ETH", "base", 18) })).toThrow(refusedSwap.message);
  });

  test("the order inside takes exactly the token and amount asked: refuses any other", () => {
    const usdc = builtOf(evmUsdcBaseSol);
    const eth = builtOf(evmEthSol);
    // The edit finds the order's own arguments: unchanged values give back the very same calldata.
    expect(withOrderInput(usdc, USDC_BASE.contract as Hex, usdcBaseToSol.amount)).toEqual(usdc);
    expect(withOrderInput(eth, zeroAddress, ethToSol.amount)).toEqual(eth);
    const checkUsdc = (tx: BuiltEvm) => () => checkEvmSwift(tx, usdcBaseToSol, quoteOf(evmUsdcBaseSol), FEE_EVM);
    expect(checkUsdc(withOrderInput(usdc, WETH, usdcBaseToSol.amount))).toThrow(refusedSwap.message);
    expect(checkUsdc(withOrderInput(usdc, USDC_BASE.contract as Hex, usdcBaseToSol.amount + 1n))).toThrow(refusedSwap.message);
    expect(checkUsdc(withOrderInput(usdc, USDC_BASE.contract as Hex, usdcBaseToSol.amount - 1n))).toThrow(refusedSwap.message);
    // ETH: wrapped and locked by Swift itself, so the order names ETH (the zero address), not the WETH the swap makes.
    const checkEth =
      (tx: BuiltEvm, quote = quoteOf(evmEthSol)) =>
      () =>
        checkEvmSwift(tx, ethToSol, quote, FEE_EVM);
    expect(checkEth(withOrderInput(eth, WETH, ethToSol.amount))).toThrow(refusedSwap.message);
    expect(checkEth(withOrderInput(eth, zeroAddress, ethToSol.amount * 2n))).toThrow(refusedSwap.message);
    expect(checkEth(eth, { ...quoteOf(evmEthSol), swiftWrapAndLock: false })).toThrow(refusedSwap.message);
  });
});

describe("checkSolanaSwift", () => {
  const owner = new PublicKey(OWNER_SOL);
  const usdcMint = new PublicKey(USDC.contract as string);
  const usdtMint = new PublicKey("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
  const ownerUsdc = getAssociatedTokenAddressSync(usdcMint, owner);
  const ownerUsdt = getAssociatedTokenAddressSync(usdtMint, owner);
  const strangerUsdc = getAssociatedTokenAddressSync(usdcMint, STRANGER, true);
  const usdcIxs = instructionsOf(solUsdcArb);
  const solIxs = instructionsOf(solSolEth);
  const checkUsdc =
    (ixs: TransactionInstruction[], quote = quoteOf(solUsdcArb)) =>
    () =>
      checkSolanaSwift(ixs, usdcSolToArb, quote, FEE_SOL);
  const checkSol = (ixs: TransactionInstruction[]) => () => checkSolanaSwift(ixs, solToEth, quoteOf(solSolEth), FEE_SOL);
  /** `ixs` with account `index` of instruction `at` (as listed: through the proxy, its target comes first) set to `pubkey`. */
  const withKey = (ixs: TransactionInstruction[], at: number, index: number, pubkey: PublicKey) =>
    ixs.map((ix, i) =>
      i === at ? new TransactionInstruction({ programId: ix.programId, data: ix.data, keys: ix.keys.map((k, j) => (j === index ? { ...k, pubkey } : k)) }) : ix,
    );

  test("SOL: wrapped, swapped through Jupiter into WETH and locked for our recipient", () => {
    expect(checkSolanaSwift(solIxs, solToEth, quoteOf(solSolEth), FEE_SOL)).toBe(296_782_440_000_000_000n);
  });

  test("USDC: one transfer of exactly the amount, from the owner's account into the order's vault", () => {
    expect(usdcIxs[2]?.keys[1]?.pubkey.equals(ownerUsdc)).toBe(true);
    expect(checkSolanaSwift(usdcIxs, usdcSolToArb, quoteOf(solUsdcArb), FEE_SOL)).toBe(999_079_558n);
  });

  test("refuses another recipient, token, owner, amount, referrer or program", () => {
    const check =
      (input: WalletSwapInput, instructions = usdcIxs, referrer: string | null = FEE_SOL) =>
      () =>
        checkSolanaSwift(instructions, input, quoteOf(solUsdcArb), referrer);
    expect(check({ ...usdcSolToArb, recipient: FEE_EVM })).toThrow(refusedSwap.message);
    expect(check({ ...usdcSolToArb, to: USDC_BASE })).toThrow(refusedSwap.message);
    expect(check({ ...usdcSolToArb, owner: FEE_SOL })).toThrow(refusedSwap.message);
    expect(check({ ...usdcSolToArb, amount: 999_999_999n })).toThrow(refusedSwap.message);
    expect(check(usdcSolToArb, usdcIxs, null)).toThrow(refusedSwap.message);
    const stranger = new TransactionInstruction({ programId: new PublicKey(OTHER_SOL), keys: [], data: Buffer.alloc(0) });
    expect(check(usdcSolToArb, [...usdcIxs, stranger])).toThrow(refusedSwap.message);
  });

  test("a transfer of another token the owner holds, or to anyone but the order, is refused", () => {
    expect(checkUsdc(withKey(usdcIxs, 2, 1, ownerUsdt))).toThrow(refusedSwap.message);
    expect(checkUsdc(withKey(usdcIxs, 2, 2, strangerUsdc))).toThrow(refusedSwap.message);
    const elsewhere = createTransferInstruction(ownerUsdt, STRANGER, owner, usdcSolToArb.amount);
    expect(checkUsdc(usdcIxs.map((ix, i) => (i === 2 ? elsewhere : ix)))).toThrow(refusedSwap.message);
    expect(checkSol([...solIxs, createTransferInstruction(ownerUsdt, STRANGER, owner, solToEth.amount)])).toThrow(refusedSwap.message);
  });

  test("an approval, a new authority, a close or SOL to anyone else, or rent for their account, is refused", () => {
    for (const extra of [
      createApproveInstruction(ownerUsdc, STRANGER, owner, 1n),
      createSetAuthorityInstruction(ownerUsdc, owner, AuthorityType.AccountOwner, STRANGER),
      createCloseAccountInstruction(ownerUsdc, STRANGER, owner),
      SystemProgram.transfer({ fromPubkey: owner, toPubkey: STRANGER, lamports: 1n }),
      createAssociatedTokenAccountIdempotentInstruction(owner, strangerUsdc, STRANGER, usdcMint),
    ])
      expect(checkUsdc([...usdcIxs, extra])).toThrow(refusedSwap.message);
  });

  test("SOL is wrapped only for the swap, which spends only it and fills only the order's vault", () => {
    expect(checkSol(withKey(solIxs, 4, 2, STRANGER))).toThrow(refusedSwap.message);
    expect(checkSol(withKey(solIxs, 7, 2, ownerUsdc))).toThrow(refusedSwap.message);
    expect(checkSol(withKey(solIxs, 7, 5, STRANGER))).toThrow(refusedSwap.message);
    expect(checkSol(withKey(solIxs, 8, 2, STRANGER))).toThrow(refusedSwap.message);
  });

  test("the order's vault, the relayer's account and token program are the ones derived; one order only", () => {
    expect(checkUsdc(withKey(usdcIxs, 3, 4, strangerUsdc))).toThrow(refusedSwap.message);
    expect(checkUsdc(withKey(usdcIxs, 3, 5, strangerUsdc))).toThrow(refusedSwap.message);
    expect(checkUsdc(usdcIxs, { ...quoteOf(solUsdcArb), swiftInputContractStandard: "spl2022" })).toThrow(refusedSwap.message);
    expect(checkUsdc([...usdcIxs, ...usdcIxs.slice(3)])).toThrow(refusedSwap.message);
  });
});
