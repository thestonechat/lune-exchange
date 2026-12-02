import type { Token } from "@lune-exchange/shared/contracts/tokens";
import { Check, ClipboardPaste, Wallet, X } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "@/lib/format";
import type { AddressCheck } from "./use-swap-draft";

/**
 * An address on one chain: typed or pasted, checked as it's entered. A mistake shows once the field is left (or the
 * provider refused it: `error`), never while the user is still typing.
 */
export function AddressField({
  label,
  token,
  value,
  onChange,
  check,
  hint,
  error,
  inferred,
}: {
  label: string;
  token: Token | null;
  value: string;
  onChange: (address: string) => void;
  check: AddressCheck;
  /** One quiet line under the field when all is well. */
  hint: string;
  /** The provider's word on it, when it refused the address. */
  error?: string | null;
  /** Filled in for the user (their connected wallet, or the same address as above). */
  inferred?: string | null;
}) {
  const id = useId();
  const [left, setLeft] = useState(false);
  const chain = token?.chain.name ?? "";
  const shownError = error ?? (check === "invalid" && left ? `This doesn't look like a ${chain} address.` : null);
  const paste = async () => {
    try {
      onChange((await navigator.clipboard.readText()).trim());
      setLeft(true);
    } catch {
      document.getElementById(id)?.focus();
    }
  };

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block px-1 text-[13px] text-muted">
        {label}
      </label>
      <div
        className={cn(
          "flex h-12 items-center gap-1 rounded-2xl border bg-surface pr-1.5 pl-3.5 transition-colors",
          shownError ? "border-danger/55" : "border-line focus-within:border-accent-deep",
        )}
      >
        <input
          id={id}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setLeft(false);
          }}
          onBlur={() => setLeft(true)}
          placeholder={chain ? `Your ${chain} address` : "Address"}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={!!shownError || undefined}
          aria-describedby={`${id}-note`}
          className="h-full min-w-0 flex-1 bg-transparent font-mono text-[14px] text-ink outline-none placeholder:font-sans placeholder:text-[15px] placeholder:text-muted/70"
        />
        {check === "valid" && !error && <Check aria-label="Looks right" className="size-4 shrink-0 text-ok" />}
        {value && !inferred ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={`Clear ${label.toLowerCase()}`}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-ink"
          >
            <X className="size-4" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            onClick={paste}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-[13px] font-medium text-accent hover:bg-accent-soft"
          >
            <ClipboardPaste className="size-4" aria-hidden />
            Paste
          </button>
        )}
      </div>
      <p id={`${id}-note`} className={cn("mt-1.5 flex min-h-5 items-center gap-1.5 px-1 text-[12px]", shownError ? "text-danger" : "text-muted")}>
        {shownError ?? (
          <>
            {inferred && <Wallet aria-hidden className="size-3.5 shrink-0" />}
            {inferred ?? hint}
          </>
        )}
      </p>
    </div>
  );
}
