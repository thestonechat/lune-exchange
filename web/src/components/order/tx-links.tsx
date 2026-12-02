import type { TxLink } from "@lune-exchange/shared/contracts/quote";
import { ArrowUpRight } from "lucide-react";
import { shortAddress } from "@/lib/format";

/** Transactions as quiet links to their explorers ("Deposit 5KJp…3xQa ↗"); a hash without a link reads as text. */
export function TxLinks({ links, label }: { links: TxLink[]; label: string }) {
  return (
    <span className="mt-0.5 flex flex-wrap gap-x-3">
      {links.map(({ hash, url }) =>
        url ? (
          <a
            key={hash}
            href={url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex min-h-8 items-center gap-1 text-[13px] text-accent hover:text-accent-strong"
          >
            {label} <span className="font-mono text-[12px] text-muted">{shortAddress(hash, 5)}</span>
            <ArrowUpRight aria-hidden className="size-3.5" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ) : (
          <span key={hash} className="font-mono text-[12px] text-muted">
            {shortAddress(hash, 5)}
          </span>
        ),
      )}
    </span>
  );
}
