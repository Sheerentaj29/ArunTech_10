"use client"

// Password input with an in-field show/hide eye toggle.
//
//   · the password is MASKED by default (standard type="password" — the
//     browser never autofills or treats it as plain text while hidden);
//   · clicking the eye reveals the typed characters (type flips to "text"),
//     clicking again restores masking — Eye icon while hidden, EyeOff while
//     visible;
//   · the toggle is a type="button" and tab-excluded (tabIndex -1) so it can
//     NEVER submit the dialog/form or interrupt typing, editing, pasting or
//     keyboard tab-flow through the fields;
//   · every other prop (value, onChange, placeholder, autoComplete, id,
//     minLength, required, …) passes straight through to the underlying
//     Input — validation and submission behaviour are untouched.

import { useState } from "react"
import { Eye, EyeOff } from "lucide-react"

import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

function PasswordInput({ className, ...props }: React.ComponentProps<typeof Input>) {
  const [visible, setVisible] = useState(false)

  return (
    <div className="relative w-full">
      <Input
        type={visible ? "text" : "password"}
        className={cn("pr-10", className)}
        {...props}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={visible ? "Hide password" : "Show password"}
        title={visible ? "Hide password" : "Show password"}
        onClick={() => setVisible((v) => !v)}
        className="text-muted-foreground hover:text-foreground absolute inset-y-0 right-0 flex cursor-pointer items-center pr-3 outline-none"
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  )
}

export { PasswordInput }
