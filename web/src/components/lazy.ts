/**
 * What the first view doesn't need, split off and loaded on demand: the order screens (deposit and its QR code,
 * progress, outcomes, the wallet swap) and the wallet sheet.
 */
import { lazy } from "react";

const orderScreen = () => import("./order/order-screen");
const walletSwapScreen = () => import("./order/wallet-swap-screen");

export const OrderScreen = lazy(() => orderScreen().then((m) => ({ default: m.OrderScreen })));
export const WalletSwapScreen = lazy(() => walletSwapScreen().then((m) => ({ default: m.WalletSwapScreen })));
export const WalletSheet = lazy(() => import("./wallet/wallet-sheet").then((m) => ({ default: m.WalletSheet })));

/** Starts fetching the order screens while a swap is being made, so its page opens at once. */
export function preloadOrderScreens() {
  void orderScreen().catch(() => undefined);
  void walletSwapScreen().catch(() => undefined);
}
