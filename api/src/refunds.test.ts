import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { ApiErrorBody } from "@lune-exchange/shared/contracts/quote";
import type { EvmRefundPrepared, RefundBalance, SolanaRefundPrepared } from "@lune-exchange/shared/contracts/refund";
import { SOL, token } from "@lune-exchange/shared/fixtures";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { ExecutionRevertedError, type Hex, type PublicClient, parseTransaction } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { addressOf, signRefund } from "../../web/src/lib/origin-refund-key";
import { createApp } from "./app";
import * as catalog from "./catalog";
import * as evmSwap from "./providers/evm-swap";
import { feeOk, prepareRefund, refusalOf, sendRefund } from "./refunds";
import { checkEvmRefund } from "./refunds-evm";
import { checkSolanaRefund } from "./refunds-solana";
import * as sanctions from "./sanctions";
import * as solana from "./solana";

afterEach(() => mock.restore());

const EVM_KEY = "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318";
const EVM_SECRET = Buffer.from(EVM_KEY, "hex").toString("base64url");
const EVM_FROM = "0x2c7536E3605D9C16a7a3D7b1898e529396a65c23";
const EVM_TO = "0xa6BF7704D9c37b17Ed8B35ca5A314Dc98a64Acb3";
const SOL_SEED = Buffer.from("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60", "hex");
const SOL_SECRET = SOL_SEED.toString("base64url");
const SOL_KEY = Keypair.fromSeed(SOL_SEED);
const SOL_FROM = SOL_KEY.publicKey.toBase58();
const SOL_TO = "9kVesLigvCLyHsuFsX72SUVFDH5nG8TL2mE3ZwjRBJge";
const SANCTIONED = "0x1CAb8177ACe78b1B6B1c393371F4f2dCAE40CbEB";
const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";

const EVM_PREPARED: EvmRefundPrepared = {
  kind: "evm",
  chainId: 8453,
  nonce: 3,
  gasLimit: "21000",
  maxFeePerGas: "12000000",
  maxPriorityFeePerGas: "1000000",
  l1Fee: "7244",
  balance: "5000000000000000",
};
const SOL_PREPARED: SolanaRefundPrepared = {
  kind: "solana",
  blockhash: BLOCKHASH,
  lastValidBlockHeight: 1,
  computeUnitLimit: 1000,
  computeUnitPrice: "10000",
  fee: "5010",
  balance: "250000000",
};

type FakeClient = Record<string, (...args: never[]) => unknown>;
const stubEvm = (overrides: FakeClient = {}) => {
  const client = {
    getBalance: async () => 5_000_000_000_000_000n,
    estimateGas: async () => 21_000n,
    getTransactionCount: async () => 3,
    getBlock: async () => ({ baseFeePerGas: 5_500_000n }),
    estimateMaxPriorityFeePerGas: async () => 1_000_000n,
    readContract: async ({ functionName }: { functionName: string }) => (functionName === "getOperatorFee" ? 0n : 3_622n),
    sendRawTransaction: mock(async () => `0x${"ab".repeat(32)}`),
    ...overrides,
  };
  spyOn(evmSwap, "evmClient").mockReturnValue(client as unknown as PublicClient);
  return client;
};
const stubSolana = (balance = 250_000_000) => {
  const sendRawTransaction = mock(async () => "5igtFZzS3eD4pVbpZT1rUY47nCoFMaVMRvxRCuF7vVpb6m5j8JsZYxmfGnmNDp2Sy9eVJjE1eXBjRm2s1ivSPcPH");
  spyOn(solana, "rpc").mockReturnValue({
    getBalance: async () => balance,
    getLatestBlockhash: async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 1 }),
    getMinimumBalanceForRentExemption: async () => 890_880,
    sendRawTransaction,
  } as unknown as ReturnType<typeof solana.rpc>);
  spyOn(solana, "priorityPrice").mockResolvedValue(10_000);
  return sendRawTransaction;
};

const post = (path: string, body: unknown) =>
  createApp().request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const errorOf = async (response: Response) => ({ status: response.status, ...((await response.json()) as { error: ApiErrorBody }).error });
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: Error & { code?: string; field?: string }) => ({ code: error.code, message: error.message, field: error.field }),
  );

describe("prepareRefund", () => {
  test("EVM: 21,000 gas, twice the base fee plus priority, the L1 data fee doubled (OP Stack)", async () => {
    stubEvm();
    expect(await prepareRefund({ chain: "base", from: EVM_FROM, to: EVM_TO })).toEqual(EVM_PREPARED);
  });

  test("EVM: an estimate above 21,000 (Arbitrum's L1 cost, a contract) gets 25% more; no L1 fee off rollups that fold it in", async () => {
    stubEvm({ estimateGas: async () => 21_701n });
    expect(await prepareRefund({ chain: "arb", from: EVM_FROM, to: EVM_TO })).toMatchObject({ chainId: 42161, gasLimit: "27126", l1Fee: "0" });
  });

  test("an empty key: nothing to send yet", async () => {
    stubEvm({ getBalance: async () => 0n });
    expect(await refusal(prepareRefund({ chain: "base", from: EVM_FROM, to: EVM_TO }))).toMatchObject({
      code: "invalid_request",
      message: "Nothing to send yet.",
    });
    stubSolana(0);
    expect(await refusal(prepareRefund({ chain: "sol", from: SOL_FROM, to: SOL_TO }))).toMatchObject({ message: "Nothing to send yet." });
  });

  test("a fee over a tenth of the balance, a recipient that reverts, a node that fails", async () => {
    stubEvm({ getBalance: async () => 2_000_000_000_000n });
    expect(await refusal(prepareRefund({ chain: "base", from: EVM_FROM, to: EVM_TO }))).toMatchObject({
      message: expect.stringContaining("more than a tenth"),
    });
    mock.restore();
    stubEvm({ estimateGas: async () => Promise.reject(new ExecutionRevertedError({ message: "execution reverted" })) });
    expect(await refusal(prepareRefund({ chain: "base", from: EVM_FROM, to: EVM_TO }))).toMatchObject({ field: "recipient" });
    mock.restore();
    stubEvm({ getBlock: async () => Promise.reject(new Error("timeout")) });
    expect(await refusal(prepareRefund({ chain: "base", from: EVM_FROM, to: EVM_TO }))).toMatchObject({ code: "unavailable" });
  });

  test("Solana: 5000 lamports plus the priority fee, rounded up; too little to stay above rent is refused", async () => {
    stubSolana();
    expect(await prepareRefund({ chain: "sol", from: SOL_FROM, to: SOL_TO })).toEqual(SOL_PREPARED);
    mock.restore();
    stubSolana(895_000);
    expect(await refusal(prepareRefund({ chain: "sol", from: SOL_FROM, to: SOL_TO }))).toMatchObject({ message: expect.stringContaining("too little") });
  });

  test("bad addresses, the key's own address, chains without refunds here", async () => {
    expect(await refusal(prepareRefund({ chain: "base", from: EVM_FROM, to: "0x1234" }))).toMatchObject({ field: "recipient" });
    expect(await refusal(prepareRefund({ chain: "base", from: EVM_FROM, to: EVM_FROM.toLowerCase() }))).toMatchObject({ field: "recipient" });
    expect(await refusal(prepareRefund({ chain: "base", from: SOL_FROM, to: EVM_TO }))).toMatchObject({ message: "This isn't a refund address." });
    expect(await refusal(prepareRefund({ chain: "sol", from: SOL_FROM, to: EVM_TO }))).toMatchObject({ field: "recipient" });
    expect(await refusal(prepareRefund({ chain: "btc", from: EVM_FROM, to: EVM_TO }))).toMatchObject({ message: expect.stringContaining("can't be sent") });
    expect(await refusal(prepareRefund({ chain: "hypercore", from: EVM_FROM, to: EVM_TO }))).toMatchObject({
      message: expect.stringContaining("can't be sent"),
    });
  });
});

describe("the browser's signed refund, as the API decodes it", () => {
  test("EVM: the web module's transfer is a type-2 plain transfer viem reads back, accepted", async () => {
    expect(await addressOf("base", EVM_SECRET)).toBe(EVM_FROM);
    const signed = await signRefund("base", EVM_SECRET, EVM_PREPARED, EVM_TO);
    expect(parseTransaction(signed as Hex)).toMatchObject({
      type: "eip1559",
      chainId: 8453,
      nonce: 3,
      gas: 21_000n,
      maxFeePerGas: 12_000_000n,
      maxPriorityFeePerGas: 1_000_000n,
      to: EVM_TO.toLowerCase(),
      value: 5_000_000_000_000_000n - 21_000n * 12_000_000n - 7244n,
    });
    expect((await checkEvmRefund("base", EVM_FROM, EVM_TO, signed)).recipient.toLowerCase()).toBe(EVM_TO.toLowerCase());
  });

  test("EVM: another recipient, signer or chain, calldata, an access list, a legacy transaction are refused", async () => {
    const signed = await signRefund("base", EVM_SECRET, EVM_PREPARED, EVM_TO);
    const notTransfer = { message: "This isn't a refund transfer." };
    expect(await refusal(checkEvmRefund("base", EVM_FROM, SANCTIONED, signed))).toMatchObject(notTransfer);
    expect(await refusal(checkEvmRefund("base", EVM_TO, EVM_TO, signed))).toMatchObject(notTransfer);
    expect(await refusal(checkEvmRefund("op", EVM_FROM, EVM_TO, signed))).toMatchObject(notTransfer);
    expect(await refusal(checkEvmRefund("base", EVM_FROM, EVM_TO, `${signed.slice(0, -2)}00`))).toMatchObject(notTransfer);
    const account = privateKeyToAccount(`0x${EVM_KEY}`);
    const base = { chainId: 8453, nonce: 3, gas: 50_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, to: EVM_TO, value: 1n } as const;
    const withData = await account.signTransaction({ ...base, type: "eip1559", data: "0xa9059cbb" });
    const withList = await account.signTransaction({ ...base, type: "eip1559", accessList: [{ address: EVM_TO, storageKeys: [] }] });
    const legacy = await account.signTransaction({ chainId: 8453, nonce: 3, gas: 21_000n, gasPrice: 1n, to: EVM_TO, value: 1n, type: "legacy" });
    const plain = await account.signTransaction({ ...base, type: "eip1559" });
    for (const tx of [withData, withList, legacy]) expect(await refusal(checkEvmRefund("base", EVM_FROM, EVM_TO, tx))).toMatchObject(notTransfer);
    expect(await refusal(checkEvmRefund("base", EVM_FROM, EVM_TO, plain))).toBeNull();
  });

  test("Solana: the web module's transfer is accepted; extra instructions, another recipient or signer are refused", async () => {
    const signed = await signRefund("sol", SOL_SECRET, SOL_PREPARED, SOL_TO);
    const decoded = Transaction.from(Buffer.from(signed, "base64"));
    expect(decoded.verifySignatures()).toBe(true);
    expect(decoded.instructions.map((ix) => ix.programId.toBase58())).toEqual([
      ComputeBudgetProgram.programId.toBase58(),
      ComputeBudgetProgram.programId.toBase58(),
      SystemProgram.programId.toBase58(),
    ]);
    const from = new PublicKey(SOL_FROM);
    const to = new PublicKey(SOL_TO);
    expect(checkSolanaRefund(from, to, signed).recipient).toBe(SOL_TO);

    const notTransfer = /refund transfer/;
    expect(() => checkSolanaRefund(from, from, signed)).toThrow(notTransfer);
    expect(() => checkSolanaRefund(to, to, signed)).toThrow(notTransfer);
    const transfer = (lamports: number, recipient = to) => SystemProgram.transfer({ fromPubkey: from, toPubkey: recipient, lamports });
    const sign = (...ixs: Parameters<Transaction["add"]>) => {
      const tx = new Transaction({ feePayer: from, recentBlockhash: BLOCKHASH }).add(...ixs);
      tx.sign(SOL_KEY);
      return tx.serialize().toString("base64");
    };
    expect(checkSolanaRefund(from, to, sign(transfer(5))).recipient).toBe(SOL_TO);
    expect(() => checkSolanaRefund(from, to, sign(transfer(5), transfer(5)))).toThrow(notTransfer);
    expect(() => checkSolanaRefund(from, to, sign(transfer(0)))).toThrow(notTransfer);
    expect(() => checkSolanaRefund(from, to, sign(SystemProgram.assign({ accountPubkey: from, programId: to })))).toThrow(notTransfer);
    expect(() => checkSolanaRefund(from, to, sign(ComputeBudgetProgram.requestHeapFrame({ bytes: 32 * 1024 }), transfer(5)))).toThrow(notTransfer);
    expect(() => checkSolanaRefund(from, to, `${signed.slice(0, 10)}A${signed.slice(11)}`)).toThrow(notTransfer);
    const message = new TransactionMessage({ payerKey: from, recentBlockhash: BLOCKHASH, instructions: [transfer(5)] }).compileToV0Message();
    const versioned = new VersionedTransaction(message);
    versioned.sign([SOL_KEY]);
    expect(() => checkSolanaRefund(from, to, Buffer.from(versioned.serialize()).toString("base64"))).toThrow(notTransfer);
  });
});

describe("sendRefund", () => {
  test("broadcasts a checked transfer and links it on the chain's explorer (stubbed: nothing leaves)", async () => {
    sanctions.setSanctioned([SANCTIONED]);
    const evm = stubEvm();
    const signed = await signRefund("base", EVM_SECRET, EVM_PREPARED, EVM_TO);
    expect(await sendRefund({ chain: "base", from: EVM_FROM, to: EVM_TO, signed })).toEqual({
      hash: `0x${"ab".repeat(32)}`,
      url: `https://basescan.org/tx/0x${"ab".repeat(32)}`,
    });
    expect(evm.sendRawTransaction).toHaveBeenCalledWith({ serializedTransaction: signed });
    const solanaSend = stubSolana();
    const solSigned = await signRefund("sol", SOL_SECRET, SOL_PREPARED, SOL_TO);
    expect((await sendRefund({ chain: "sol", from: SOL_FROM, to: SOL_TO, signed: solSigned })).url).toStartWith("https://solscan.io/tx/");
    expect(solanaSend).toHaveBeenCalledTimes(1);
  });

  test("a node's refusal becomes something to act on", () => {
    expect(refusalOf("nonce too low: next nonce 4")?.message).toBe("This refund was already sent.");
    expect(refusalOf("Transaction simulation failed: This transaction has already been processed")?.message).toBe("This refund was already sent.");
    expect(refusalOf("insufficient funds for gas * price + value")?.message).toContain("fee went up");
    expect(refusalOf("Blockhash not found")?.message).toContain("too long");
    expect(refusalOf("connection reset")).toBeNull();
  });

  test("the routes screen the address typed", async () => {
    sanctions.setSanctioned([SANCTIONED]);
    const evm = stubEvm();
    const signed = await signRefund("base", EVM_SECRET, EVM_PREPARED, EVM_TO);
    expect(await errorOf(await post("/refund/prepare", { chain: "base", from: EVM_FROM, to: SANCTIONED }))).toMatchObject({ status: 403, code: "restricted" });
    expect(await errorOf(await post("/refund/send", { chain: "base", from: EVM_FROM, to: SANCTIONED, signed }))).toMatchObject({ status: 403 });
    expect(evm.sendRawTransaction).not.toHaveBeenCalled();
  });

  test("feeOk: at most a tenth, and never a zero fee", () => {
    expect(feeOk(10n, 100n)).toBe(true);
    expect(feeOk(11n, 100n)).toBe(false);
    expect(feeOk(0n, 100n)).toBe(false);
  });
});

describe("GET /refund/balance", () => {
  test("the key's native balance, as the chain's native token", async () => {
    const ETH_BASE = token("ETH", "base", 18);
    spyOn(catalog, "getCatalog").mockResolvedValue({
      list: [],
      byId: new Map([ETH_BASE, SOL, token("USDC", "base", 6, { contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" })].map((t) => [t.assetId, t])),
    });
    stubEvm({ getBalance: async () => 42n });
    const body = (await (await createApp().request(`/refund/balance?chain=base&address=${EVM_FROM}`)).json()) as RefundBalance;
    expect(body.balance).toEqual({ token: ETH_BASE, amount: "42" });
    expect(await errorOf(await createApp().request(`/refund/balance?chain=btc&address=${EVM_FROM}`))).toMatchObject({ status: 400 });
  });
});
