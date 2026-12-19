// App-owned UI. Retained-source notices: ./LICENSE.
import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { Plus } from "lucide-react"

import { cn } from "./utils"


const buttonVariants = cva(
  "group/btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-control text-ui font-[550] tracking-[-0.003em] transition-[color,background-color,box-shadow,transform] duration-150 disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 active:translate-y-px active:shadow-none cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11",
  {
    variants: {
      variant: {
        default: "hover:bg-primary/86",
        destructive: "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "hover:bg-hover",
        secondary: "border-transparent bg-inset hover:bg-hover",
        ghost: "border-transparent bg-transparent text-ink-2 hover:bg-hover hover:text-ink",
        // A row action that fills an empty slot (연결, 계정 추가): no container at rest;
        // the dashed slot fills in on hover. A connected row shows a check instead.
        add: "border-transparent bg-transparent text-ink-2 hover:bg-hover hover:text-ink",
        link: "border-transparent bg-transparent text-signal-ink underline-offset-4 hover:underline",
      },
      size: {
        default: "min-h-(--a7-md) px-3.5 has-[>svg]:px-3",
        sm: "min-h-(--a7-sm) gap-1 px-2.5 rounded-chip text-caption has-[>svg]:px-2",
        lg: "min-h-(--a7-lg) px-5 rounded-control text-body has-[>svg]:px-4",
        icon: "size-(--a7-md) min-h-0 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function SlotMark() {
  return (
    <span
      aria-hidden="true"
      className="-ml-0.5 mr-0.5 grid size-4 place-items-center rounded-full border border-dashed border-current/50 text-current transition-[background-color,border-color,color] duration-150 group-hover/btn:border-solid group-hover/btn:border-transparent group-hover/btn:bg-primary group-hover/btn:text-primary-foreground"
    >
      <Plus className="!size-2.5" strokeWidth={2.5} />
    </span>
  )
}

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : "button"
  const children = variant === "add" && !asChild
    ? <><SlotMark />{props.children}</>
    : props.children

  return (
    <Comp
      data-slot="button"
      data-a7-action={!variant || variant === "default" ? "primary" : "secondary"}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    >{children}</Comp>
  )
}

export { Button, buttonVariants }
