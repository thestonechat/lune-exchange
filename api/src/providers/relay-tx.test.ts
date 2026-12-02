import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { ComputeBudgetProgram, PublicKey, SystemProgram } from "@solana/web3.js";
import * as evmSwapModule from "./evm-swap";
import { ARB_USDC, BASE_USDC, ETH, ETH_USDC, EVM, SOL, SOLANA, stubEnv, USDC, v2 } from "./fixtures/relay";
import type { RelayQuote } from "./relay-client";
import { DEPOSITORY } from "./relay-map";
import { checkQuote } from "./relay-protocol";
import { evmSwap, solanaSwap } from "./relay-tx";
import * as solanaSwapModule from "./solana-swap";

/** Someone else's Solana account. */
const STRANGER = PublicKey.unique().toBase58();

afterEach(() => mock.restore());

const PROXY = "0x5567954cd026cebfe486062cb75848e0f1c12e58";

/** The quote, its checked order and the request for one fixture. */
async function load(name: string, from: Token, to: Token, amount: bigint, owner: string, recipient: string) {
  const quote = await v2(name);
  const input = { from, to, amount, owner, recipient };
  return { quote, input, order: checkQuote(quote, { ...input, refundTo: owner }) };
}

/** The main step's transaction data, to alter. */
const mainTx = (quote: RelayQuote) => quote.steps.at(-1)?.data as { to: string; data: string; value: string };

const stubApproval = () =>
  spyOn(evmSwapModule, "approvalFor").mockImplementation(async (_chain, token, owner, spender, amount) => ({
    token,
    spender,
    amount: amount.toString(),
    transaction: { from: owner, to: token, value: "0x0", data: "0x095ea7b3", chainId: "0x1" },
  }));

describe("evmSwap", () => {
  test("an ERC-20 deposit to the depository: the approval rebuilt for the exact amount", async () => {
    stubEnv();
    const approval = stubApproval();
    const { quote, input, order } = await load("wallet-arb-usdc-to-eth-usdc", ARB_USDC, ETH_USDC, 100_000_000n, EVM, EVM);
    const built = await evmSwap(input, quote, order);
    expect(approval).toHaveBeenCalledWith("arb", ARB_USDC.contract ?? "", EVM, "0x4cd00e387622c35bddb9b4c962c136462338bc31", 100_000_000n);
    expect(built.transaction).toMatchObject({ from: EVM, to: DEPOSITORY, value: "0x0", chainId: "0xa4b1" });
    expect(built.transaction.data?.startsWith("0xe8017952")).toBe(true);
  });

  test("a native deposit sends exactly the amount, and needs no approval", async () => {
    stubEnv();
    const approval = stubApproval();
    const { quote, input, order } = await load("wallet-eth-to-sol", ETH, SOL, 10n ** 17n, EVM, SOLANA);
    const built = await evmSwap(input, quote, order);
    expect(built.approval).toBeNull();
    expect(built.transaction).toMatchObject({ to: DEPOSITORY, value: "0x16345785d8a0000", chainId: "0x1" });
    expect(approval).not.toHaveBeenCalled();
  });

  test("refuses a router call (a same-chain swap, a swap before the deposit): its calls can't be checked", async () => {
    stubEnv();
    stubApproval();
    const { quote, input, order } = await load("wallet-eth-usdc-to-eth", ETH_USDC, ETH, 100_000_000n, EVM, EVM);
    expect(mainTx(quote).to.toLowerCase()).toBe(PROXY);
    await expect(evmSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
  });

  test("refuses a contract that isn't Relay's", async () => {
    stubEnv();
    stubApproval();
    const { quote, input, order } = await load("wallet-eth-usdc-to-eth", ETH_USDC, ETH, 100_000_000n, EVM, EVM);
    mainTx(quote).to = "0x1111111111111111111111111111111111111111";
    await expect(evmSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
  });

  test("refuses a deposit for another amount, order, depositor or value", async () => {
    stubEnv();
    stubApproval();
    const fresh = () => load("wallet-arb-usdc-to-eth-usdc", ARB_USDC, ETH_USDC, 100_000_000n, EVM, EVM);
    let { quote, input, order } = await fresh();
    await expect(evmSwap({ ...input, amount: 99_000_000n }, quote, order)).rejects.toThrow("didn't pass Lune's checks");
    const tx = mainTx(quote);
    tx.data = tx.data.replace(/.{8}$/, "00000000");
    await expect(evmSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
    ({ quote, input, order } = await fresh());
    mainTx(quote).data = mainTx(quote).data.replace(EVM.slice(2).toLowerCase(), "1111111111111111111111111111111111111111");
    await expect(evmSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
    ({ quote, input, order } = await fresh());
    mainTx(quote).value = "1";
    await expect(evmSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
  });

  test("refuses an approval for another spender, and any signature step", async () => {
    stubEnv();
    stubApproval();
    let { quote, input, order } = await load("wallet-arb-usdc-to-eth-usdc", ARB_USDC, ETH_USDC, 100_000_000n, EVM, EVM);
    const approve = quote.steps[0]?.data as { data: string };
    approve.data = approve.data.replace(DEPOSITORY.slice(2), "1111111111111111111111111111111111111111");
    await expect(evmSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
    ({ quote, input, order } = await load("wallet-arb-usdc-to-eth-usdc", ARB_USDC, ETH_USDC, 100_000_000n, EVM, EVM));
    const [first] = quote.steps;
    if (first) first.kind = "signature";
    await expect(evmSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
  });
});

describe("solanaSwap", () => {
  const stubBuild = () => {
    spyOn(solanaSwapModule, "lookupTables").mockResolvedValue([]);
    return spyOn(solanaSwapModule, "solanaTransaction").mockResolvedValue({ transaction: "AA==", lastValidBlockHeight: 1 });
  };
  const fresh = () => load("wallet-sol-usdc-to-base-usdc", USDC, BASE_USDC, 100_000_000n, SOLANA, EVM);

  test("builds the one depository deposit for the owner", async () => {
    const build = stubBuild();
    const { quote, input, order } = await fresh();
    expect(await solanaSwap(input, quote, order)).toEqual({ transaction: "AA==", lastValidBlockHeight: 1 });
    const [owner, instructions] = build.mock.calls[0] ?? [];
    expect(owner).toBe(SOLANA);
    expect(instructions?.map((ix) => ix.programId.toBase58())).toEqual(["99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2"]);
  });

  test("refuses an unknown program, another amount or another order", async () => {
    stubBuild();
    let { quote, input, order } = await fresh();
    const firstIx = (q: RelayQuote) => ((q.steps[0]?.data ?? {}) as { instructions: { programId: string; data: string }[] }).instructions[0];
    const ix = firstIx(quote);
    if (!ix) throw new Error("no instruction");
    ix.programId = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
    await expect(solanaSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
    ({ quote, input, order } = await fresh());
    await expect(solanaSwap({ ...input, amount: 1n }, quote, order)).rejects.toThrow("didn't pass Lune's checks");
    const other = firstIx(quote);
    if (other) other.data = other.data.replace(/.{8}$/, "00000000");
    await expect(solanaSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
  });

  type Ix = { programId: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string };
  const instructionsOf = (q: RelayQuote) => ((q.steps[0]?.data ?? {}) as { instructions: Ix[] }).instructions;

  test("refuses any instruction besides the deposit, and a deposit credited to someone else", async () => {
    stubBuild();
    let { quote, input, order } = await fresh();
    const transfer = SystemProgram.transfer({ fromPubkey: new PublicKey(SOLANA), toPubkey: new PublicKey(STRANGER), lamports: 1 });
    instructionsOf(quote).push({
      programId: transfer.programId.toBase58(),
      keys: transfer.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })),
      data: transfer.data.toString("hex"),
    });
    await expect(solanaSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
    ({ quote, input, order } = await fresh());
    const depositor = instructionsOf(quote)[0]?.keys[2];
    if (!depositor) throw new Error("no depositor");
    depositor.pubkey = STRANGER;
    await expect(solanaSwap(input, quote, order)).rejects.toThrow("didn't pass Lune's checks");
  });

  test("drops Relay's compute-budget settings", async () => {
    const build = stubBuild();
    const { quote, input, order } = await fresh();
    const price = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000_000 });
    instructionsOf(quote).unshift({ programId: price.programId.toBase58(), keys: [], data: price.data.toString("hex") });
    await solanaSwap(input, quote, order);
    const [, instructions] = build.mock.calls[0] ?? [];
    expect(instructions?.map((ix) => ix.programId.toBase58())).toEqual(["99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2"]);
  });
});
