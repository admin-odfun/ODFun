/* eslint-disable @next/next/no-img-element */
import { cn } from "@/lib/utils";

export function BrandLoader({
  label = "Loading OD Fun / लोड हो रहा है...",
  compact = false,
  className,
}: {
  label?: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="odfun-brand-loader"
      className={cn(
        "flex flex-col items-center justify-center gap-3 text-center",
        compact ? "py-6" : "min-h-[55vh] py-12",
        className
      )}
    >
      <div className={cn("relative flex items-center justify-center", compact ? "h-24 w-24" : "h-32 w-32")}>
        <div className="absolute inset-0 rounded-full border-4 border-amber-400/25 border-t-amber-400 border-r-red-600 animate-spin" />
        <div className="absolute inset-2 rounded-full border-2 border-indigo-600/20 border-b-indigo-600 animate-spin [animation-direction:reverse] [animation-duration:1.8s]" />
        <img
          src="/images/odfun-logo.png"
          alt="OD Fun Loading"
          className={cn("relative z-10 object-contain animate-pulse", compact ? "w-16" : "w-24")}
        />
      </div>
      <p className="text-xs font-bold tracking-wide text-slate-600 sm:text-sm">{label}</p>
    </div>
  );
}
