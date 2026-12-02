/**
 * Relay Protocol orders (`protocol.v2` in a quote): what settlement will actually do. The order id is the EIP-712 hash
 * of the order with every address encoded for its VM, and the deposit a wallet signs commits to that id. Recomputing
 * it here (as https://docs.relay.link/references/api/api_core_concepts/input-validation does with Relay's settlement
 * SDK) ties the transaction to the recipient, output and refunds we checked, not to what the quote merely says.
 */
import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { type Hex, hashStruct } from "viem";
import { z } from "zod";
import { ApiFailure } from "../http";
import type { RelayQuote } from "./relay-client";
import { currencyOf, isToken, RELAY_CHAINS, type RelayVm, sameAddress } from "./relay-map";

const units = z.string().regex(/^\d+$/);
const hex = z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/);

export const orderDataSchema = z.object({
  version: z.string(),
  solverChainId: z.string(),
  solver: z.string(),
  salt: z.string(),
  inputs: z.array(
    z.object({
      payment: z.object({ chainId: z.string(), currency: z.string(), amount: units, weight: units }),
      refunds: z.array(
        z.object({ chainId: z.string(), recipient: z.string(), currency: z.string(), minimumAmount: units, deadline: z.number().int(), extraData: hex }),
      ),
    }),
  ),
  output: z.object({
    chainId: z.string(),
    payments: z.array(z.object({ recipient: z.string(), currency: z.string(), minimumAmount: units, expectedAmount: units })),
    calls: z.array(hex),
    deadline: z.number().int(),
    extraData: hex,
  }),
  fees: z.array(z.object({ recipientChainId: z.string(), recipient: z.string(), currencyChainId: z.string(), currency: z.string(), amount: units })),
});
export type OrderData = z.infer<typeof orderDataSchema>;

/** The settlement SDK's ORDER_EIP712_TYPES (@relay-protocol/settlement-sdk 0.0.163, dist/order/index.js), as Solidity-like lists. */
const struct = (fields: string) =>
  fields.split(", ").map((field) => {
    const [type = "", name = ""] = field.split(" ");
    return { name, type };
  });
const TYPES = {
  Order: struct("string version, string solverChainId, address solver, uint256 salt, Input[] inputs, Output output, Fee[] fees"),
  Input: struct("InputPayment payment, InputRefund[] refunds"),
  InputPayment: struct("string chainId, bytes currency, uint256 amount, uint256 weight"),
  InputRefund: struct("string chainId, bytes recipient, bytes currency, uint256 minimumAmount, uint32 deadline, bytes extraData"),
  Output: struct("string chainId, OutputPayment[] payments, uint32 deadline, bytes[] calls, bytes extraData"),
  OutputPayment: struct("bytes recipient, bytes currency, uint256 minimumAmount, uint256 expectedAmount"),
  Fee: struct("string recipientChainId, bytes recipient, string currencyChainId, bytes currency, uint256 amount"),
};

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function base58(text: string): number[] {
  let n = 0n;
  for (const c of text) {
    const digit = B58.indexOf(c);
    if (digit < 0) throw new Error("Not base58");
    n = n * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  for (; n > 0n; n >>= 8n) bytes.unshift(Number(n & 0xffn));
  const zeros = /^1*/.exec(text)?.[0].length ?? 0;
  return [...new Array<number>(zeros).fill(0), ...bytes];
}

/** A segwit address as `[version, ...program]` (the checksum isn't checked: a wrong address only fails to match). */
function segwit(address: string): number[] {
  const words = [...address.toLowerCase().slice(address.lastIndexOf("1") + 1, -6)].map((c) => BECH32.indexOf(c));
  if (words.length < 2 || words.some((w) => w < 0)) throw new Error("Not bech32");
  const [version, ...rest] = words as [number, ...number[]];
  const program: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const word of rest) {
    acc = (acc << 5) | word;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      program.push((acc >> bits) & 0xff);
    }
  }
  return [version, ...program];
}

/** An address or currency as the settlement SDK's `encodeAddress` does it for each VM. */
function encode(address: string, vm: RelayVm): Hex {
  let bytes: number[];
  if (vm === "evm") bytes = /^0x[0-9a-fA-F]{40}$/.test(address) ? [...Buffer.from(address.slice(2), "hex")] : [];
  else if (vm === "svm") bytes = base58(address);
  else if (vm === "tvm") bytes = base58(address).slice(0, 21);
  else bytes = address.startsWith("bc1") ? segwit(address) : [0xff, ...base58(address).slice(0, 21)];
  if ((vm === "evm" && bytes.length !== 20) || (vm === "svm" && bytes.length !== 32)) throw new Error(`Not a ${vm} address`);
  return `0x${Buffer.from(bytes).toString("hex")}`;
}

/** Relay's protocol chain name ("base", "solana") to its VM. */
function vmOf(protocolChain: string): RelayVm {
  const chain = Object.values(RELAY_CHAINS).find((c) => c.protocol === protocolChain);
  if (!chain) throw new Error(`Unknown protocol chain ${protocolChain}`);
  return chain.vm;
}

/** The order's id, as settlement computes it; throws for an order on a chain we don't know. */
export function protocolOrderId(order: OrderData): Hex {
  const at = (chainId: string, address: string) => encode(address, vmOf(chainId));
  return hashStruct({
    types: TYPES,
    primaryType: "Order",
    data: {
      version: order.version,
      solverChainId: order.solverChainId,
      solver: order.solver as Hex,
      salt: BigInt(order.salt),
      inputs: order.inputs.map(({ payment, refunds }) => ({
        payment: { chainId: payment.chainId, currency: at(payment.chainId, payment.currency), amount: BigInt(payment.amount), weight: BigInt(payment.weight) },
        refunds: refunds.map((r) => ({
          chainId: r.chainId,
          recipient: at(r.chainId, r.recipient),
          currency: at(r.chainId, r.currency),
          minimumAmount: BigInt(r.minimumAmount),
          deadline: r.deadline,
          extraData: r.extraData as Hex,
        })),
      })),
      output: {
        chainId: order.output.chainId,
        payments: order.output.payments.map((p) => ({
          recipient: at(order.output.chainId, p.recipient),
          currency: at(order.output.chainId, p.currency),
          minimumAmount: BigInt(p.minimumAmount),
          expectedAmount: BigInt(p.expectedAmount),
        })),
        deadline: order.output.deadline,
        calls: order.output.calls as Hex[],
        extraData: order.output.extraData as Hex,
      },
      fees: order.fees.map((f) => ({
        recipientChainId: f.recipientChainId,
        recipient: at(f.recipientChainId, f.recipient),
        currencyChainId: f.currencyChainId,
        currency: at(f.currencyChainId, f.currency),
        amount: BigInt(f.amount),
      })),
    },
  });
}

export const refused = () => new ApiFailure("unavailable", "This swap didn't pass Lune's checks, so it was stopped before anything was sent. Try again.");

/** `orderOptional`: a deposit address's quote, which nothing binds to its order, may come without one. */
export type Expected = { from: Token; to: Token; amount: bigint; recipient: string; refundTo: string; orderOptional?: boolean };

/**
 * Throws unless the quote is the swap we asked for: our tokens and amount, our recipient, and, for a cross-chain route,
 * a protocol order whose id is what settlement will compute, that pays only our recipient at least the minimum shown,
 * and refunds only to `refundTo` (origin) or the recipient (destination). Returns the order, checked, or null for a
 * same-chain swap.
 */
export function checkQuote(quote: RelayQuote, expected: Expected): RelayQuote["order"] {
  const { from, to, amount, recipient, refundTo } = expected;
  const { details, order } = quote;
  if (
    !isToken(from, details.currencyIn.currency) ||
    details.currencyIn.amount !== amount.toString() ||
    !isToken(to, details.currencyOut.currency) ||
    !sameAddress(to.chain.id, details.recipient, recipient)
  )
    throw refused();
  if (from.chain.id === to.chain.id || (!order && expected.orderOptional)) return null;
  const origin = RELAY_CHAINS[from.chain.id];
  const destination = RELAY_CHAINS[to.chain.id];
  const wanted = currencyOf(to);
  if (!order || !origin || !destination || !wanted) throw refused();
  let id: string;
  try {
    id = protocolOrderId(order.data);
  } catch {
    throw refused();
  }
  const { inputs, output } = order.data;
  const [payment, ...more] = output.payments;
  const refundsOk = inputs.every((input) =>
    input.refunds.every(
      (r) =>
        (r.chainId === origin.protocol && sameAddress(from.chain.id, r.recipient, refundTo)) ||
        (r.chainId === destination.protocol && sameAddress(to.chain.id, r.recipient, recipient)),
    ),
  );
  if (
    id.toLowerCase() !== order.id.toLowerCase() ||
    inputs.length !== 1 ||
    inputs[0]?.payment.chainId !== origin.protocol ||
    !refundsOk ||
    output.chainId !== destination.protocol ||
    output.calls.length > 0 ||
    !payment ||
    more.length > 0 ||
    !sameAddress(to.chain.id, payment.recipient, recipient) ||
    !sameAddress(to.chain.id, payment.currency, wanted.currency) ||
    BigInt(payment.minimumAmount) < BigInt(details.currencyOut.minimumAmount)
  )
    throw refused();
  return order;
}

/** Whether the order is paid with exactly `amount` of `from`: what a direct deposit to the depository must transfer. */
export function paysExactly(order: NonNullable<RelayQuote["order"]>, from: Token, amount: bigint) {
  const payment = order.data.inputs[0]?.payment;
  const ours = currencyOf(from);
  return !!payment && !!ours && sameAddress(from.chain.id, payment.currency, ours.currency) && payment.amount === amount.toString();
}
