"use client"

import * as React from "react"
import { cn } from "cn"
import { guardControlActivation } from "@/commands/guard-action-enter"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

function ToggleGroup({
  className,
  orientation = "horizontal",
  onKeyDownCapture,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return (
    <ToggleGroupPrimitive.Root
      orientation={orientation}
      data-slot="toggle-group"
      onKeyDownCapture={(event) => {
        guardControlActivation(event)
        if (!event.defaultPrevented) onKeyDownCapture?.(event)
      }}
      data-orientation={orientation}
      className={cn("ui-segmented-control", className)}
      {...props}
    />
  )
}

function ToggleGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn("ui-segmented-item", className)}
      {...props}
    />
  )
}

export { ToggleGroup, ToggleGroupItem }
