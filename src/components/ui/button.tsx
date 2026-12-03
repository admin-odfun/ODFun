import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 min-h-[44px] px-4 py-2 cursor-pointer",
  {
    variants: {
      variant: {
        default: "bg-[#0D47A1] text-white hover:bg-[#0A3680] shadow-sm",
        gold: "bg-gradient-to-r from-[#FFD12E] to-[#F59E0B] text-[#06122E] hover:brightness-95 shadow-sm",
        outline: "border border-slate-300 bg-white/95 text-[#06122E] hover:bg-slate-50",
        secondary: "bg-slate-100 text-[#06122E] hover:bg-slate-200",
        destructive: "bg-[#DC2626] text-white hover:bg-red-700",
        ghost: "text-slate-700 hover:bg-slate-100",
      },
      size: {
        default: "min-h-[44px] px-4 py-2",
        sm: "min-h-[40px] px-3 text-xs",
        lg: "min-h-[48px] px-6 text-base",
        icon: "h-11 w-11 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
  )
);
Button.displayName = "Button";
