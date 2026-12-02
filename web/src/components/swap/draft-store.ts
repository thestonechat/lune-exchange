import { create } from "zustand";
import type { AmountUnit } from "@/lib/amount";

export type Side = "from" | "to";

/**
 * The swap form, kept outside the screen so it survives a trip to an order and back. Raw user input only; what it
 * means (tokens, base units, validity) is derived in `useSwapDraft` against the live token list.
 */
type DraftState = {
  /** Asset ids; null = the default pair until the user picks. */
  from: string | null;
  to: string | null;
  entry: string;
  unit: AmountUnit;
  recipient: string;
  /** Counts flips, so the cards can replay their entrance. */
  flips: number;
};

type DraftActions = {
  setEntry: (entry: string) => void;
  setUnit: (unit: AmountUnit, entry: string) => void;
  setRecipient: (address: string) => void;
  setPair: (from: string, to: string) => void;
  /** Trade places: what was quoted becomes what is sent. The receive address was for the other chain: it starts empty. */
  flip: (from: string, to: string, entry: string) => void;
  clearAmount: () => void;
};

export const useDraftStore = create<DraftState & DraftActions>()((set) => ({
  from: null,
  to: null,
  entry: "",
  unit: "token",
  recipient: "",
  flips: 0,
  setEntry: (entry) => set({ entry }),
  setUnit: (unit, entry) => set({ unit, entry }),
  setRecipient: (recipient) => set({ recipient: recipient.trim() }),
  setPair: (from, to) => set({ from, to }),
  flip: (from, to, entry) => set((s) => ({ from: to, to: from, entry, unit: "token", recipient: "", flips: s.flips + 1 })),
  clearAmount: () => set({ entry: "" }),
}));
