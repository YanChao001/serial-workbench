"use client"

import * as React from "react"
import { cn } from "cn"
import { Tooltip as TooltipPrimitive } from "radix-ui"

const navigationKeys = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
])
let focusFromNavigation = true
let providerCount = 0

function handleKeyDown(event: KeyboardEvent) {
  focusFromNavigation = navigationKeys.has(event.key)
}
function handlePointerDown() {
  focusFromNavigation = false
}
function observeFocusIntent() {
  // 工具栏存在嵌套 Provider，整个文档只登记一组监听，且不触发渲染。
  if (providerCount++ === 0) {
    document.addEventListener("keydown", handleKeyDown, true)
    document.addEventListener("pointerdown", handlePointerDown, true)
  }
  return () => {
    if (--providerCount === 0) {
      document.removeEventListener("keydown", handleKeyDown, true)
      document.removeEventListener("pointerdown", handlePointerDown, true)
      focusFromNavigation = true
    }
  }
}

function TooltipProvider({
  delayDuration = 1000,
  skipDelayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  React.useEffect(observeFocusIntent, [])
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      {...props}
    />
  )
}

const TooltipOwner = React.createContext<React.RefObject<HTMLElement | null> | null>(null)

function behindModal(trigger: HTMLElement | null) {
  if (!trigger) return false
  const modal = trigger.ownerDocument.activeElement?.closest(
    '[role="dialog"][aria-modal="true"]:not([data-state="closed"]),[role="alertdialog"]:not([data-state="closed"])'
  )
  return modal && !modal.contains(trigger)
}

function Tooltip({
  open,
  defaultOpen = false,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const trigger = React.useRef<HTMLElement>(null)
  const [localOpen, setLocalOpen] = React.useState(defaultOpen)
  const visible = open ?? localOpen
  const pending = React.useRef<number | null>(null)
  const cancelPending = React.useCallback(() => {
    if (pending.current !== null) cancelAnimationFrame(pending.current)
    pending.current = null
  }, [])
  React.useLayoutEffect(() => cancelPending, [cancelPending])

  const change = React.useCallback((next: boolean) => {
    cancelPending()
    const target = trigger.current
    function apply() {
      if (next && behindModal(target)) return
      if (open === undefined) setLocalOpen(next)
      onOpenChange?.(next)
    }
    // Tab 移到屏外按钮会伴随滚动。等该帧的滚动结束再打开，之后的滚动照常关闭。
    if (next && focusFromNavigation && target?.matches(":focus")) {
      pending.current = requestAnimationFrame(() => {
        pending.current = null
        if (focusFromNavigation && trigger.current === target && target.matches(":focus")) apply()
      })
    } else apply()
  }, [open, onOpenChange, cancelPending])

  // 键盘打开模态框时，背景按钮不一定收到 pointerleave。撤下已打开的提示，
  // 延迟回调也须核对当前焦点，避免旧提示先消费 Esc。
  React.useLayoutEffect(() => {
    if (!visible) return
    const owner = trigger.current?.ownerDocument
    function dismissBackground() {
      if (behindModal(trigger.current)) change(false)
    }
    dismissBackground()
    owner?.addEventListener("focusin", dismissBackground, true)
    return () => owner?.removeEventListener("focusin", dismissBackground, true)
  }, [visible, change])

  return (
    <TooltipOwner.Provider value={trigger}>
      <TooltipPrimitive.Root data-slot="tooltip" open={visible} onOpenChange={change} {...props} />
    </TooltipOwner.Provider>
  )
}

function TooltipTrigger({
  onPointerMove,
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  const trigger = React.useContext(TooltipOwner)
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      {...props}
      onPointerMove={(event) => {
        if (trigger) trigger.current = event.currentTarget
        onPointerMove?.(event)
      }}
      onFocus={(event) => {
        if (trigger) trigger.current = event.currentTarget
        onFocus?.(event)
        // 点击、Esc 关闭浮层后的恢复焦点不代表查看提示；主动键盘导航仍即时显示。
        if (!focusFromNavigation) event.preventDefault()
      }}
    />
  )
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 inline-flex w-fit max-w-xs origin-(--radix-tooltip-content-transform-origin) items-center gap-1.5 has-data-[slot=kbd]:pr-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow data-slot="tooltip-arrow" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
