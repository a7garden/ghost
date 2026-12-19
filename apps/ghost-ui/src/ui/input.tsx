// App-owned UI. Retained-source notices: ./LICENSE.
import * as React from "react"

import { cn } from "./utils"


function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      data-a7-input=""
      className={cn(
        "file:text-ink placeholder:text-ink-3 selection:bg-accent-tint selection:text-accent-ink flex w-full min-w-0 file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-caption file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "aria-invalid:border-red aria-invalid:ring-red/30 aria-invalid:ring-[2px]",
        className
      )}
      {...props}
    />
  )
}

export { Input }
