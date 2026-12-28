import * as React from "react"
import { ContextMenu as Primitive } from "radix-ui"
import { cn } from "cn"
import { onInitialEscape } from "@/commands/shortcuts"
import { choicePointerHandlers } from "../choice-pointer"

const ContextMenu = Primitive.Root
const ContextMenuTrigger = Primitive.Trigger
const ContextMenuSub = Primitive.Sub

function ContextMenuContent({
  className,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        onEscapeKeyDown={onInitialEscape(onEscapeKeyDown)}
        data-slot="context-menu-content"
        collisionPadding={8}
        className={cn(
          "z-50 rounded-lg border shadow-md outline-none",
          className,
        )}
        {...props}
        {...choicePointerHandlers(props)}
      />
    </Primitive.Portal>
  )
}

function ContextMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      data-slot="context-menu-item"
      className={cn(
        "flex cursor-default items-center gap-2 rounded-md px-2 py-0.5 text-sm outline-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:size-4",
        className,
      )}
      {...props}
    />
  )
}

function ContextMenuSubTrigger({
  className,
  ...props
}: React.ComponentProps<typeof Primitive.SubTrigger>) {
  return (
    <Primitive.SubTrigger
      data-slot="context-menu-item"
      className={cn(
        "flex cursor-default items-center justify-between gap-2 rounded-md px-2 py-0.5 text-sm outline-none data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  )
}

function ContextMenuSubContent({
  className,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof Primitive.SubContent>) {
  return (
    <Primitive.Portal>
      <Primitive.SubContent
        onEscapeKeyDown={onInitialEscape(onEscapeKeyDown)}
        data-slot="context-menu-content"
        collisionPadding={8}
        className={cn(
          "z-50 rounded-lg border shadow-md outline-none",
          className,
        )}
        {...props}
      />
    </Primitive.Portal>
  )
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
}
