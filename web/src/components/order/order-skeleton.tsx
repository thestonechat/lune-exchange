import { cn } from "@/lib/format";
import { Shimmer } from "../ui/button";

/**
 * An order's page before its first status (or its code) arrives: the amount, then the deposit card. `wide` takes the
 * deposit's two-column shape from `lg`, so the page doesn't change width when the deposit lands.
 */
export function OrderSkeleton({ wide = false }: { wide?: boolean }) {
  return (
    <div aria-busy data-wide={wide || undefined} className={cn("flex flex-col gap-4 pt-4", wide && "lg:grid lg:grid-cols-2 lg:gap-x-8 lg:pt-2")}>
      <div className={cn("flex flex-col items-center gap-4", wide && "lg:col-start-2 lg:items-start")}>
        <Shimmer className="h-4 w-24" />
        <Shimmer className="h-11 w-56 rounded-xl" />
        <Shimmer className="h-4 w-32" />
      </div>
      <Shimmer className={cn("mt-4 h-72 w-full rounded-card", wide && "lg:col-start-1 lg:row-start-1 lg:mt-0 lg:h-[440px]")} />
    </div>
  );
}
