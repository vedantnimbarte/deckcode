import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type Side = 'right' | 'left' | 'top' | 'bottom'

const GAP = 10 // px from trigger edge to chip — leaves room for the arrow
const EDGE = 8 // px min distance from the viewport edge

type Box = { top: number; left: number; right: number; bottom: number; width: number; height: number }

// Anchor point for each side. The matching .tip-<side> class supplies the translate
// that turns this into the chip's real corner, so JS never needs the chip's size.
export function place(r: Box, side: Side) {
  if (side === 'right') return { top: r.top + r.height / 2, left: r.right + GAP }
  if (side === 'left') return { top: r.top + r.height / 2, left: r.left - GAP }
  if (side === 'top') return { top: r.top - GAP, left: r.left + r.width / 2 }
  return { top: r.bottom + GAP, left: r.left + r.width / 2 }
}

// How far to shift a laid-out chip to bring it back inside the viewport.
// Overhang on one side pulls the chip back; a chip that already fits shifts by 0.
export function nudge(r: Box, vw: number, vh: number) {
  return {
    dx: Math.min(0, vw - EDGE - r.right) - Math.min(0, r.left - EDGE),
    dy: Math.min(0, vh - EDGE - r.bottom) - Math.min(0, r.top - EDGE),
  }
}

/**
 * Themed tooltip for any focusable/hoverable element. Wraps a single child:
 *
 *   <Tooltip label="Sheets" side="right"><button><Icon name="table" /></button></Tooltip>
 *
 * Icon-only triggers (default): `label` becomes the child's aria-label, so the
 * control gets its accessible name from the same string the tooltip shows.
 * Triggers that already read as text: pass `describe` to attach it as
 * aria-describedby instead, which avoids the screen reader saying it twice.
 */
export function Tooltip({ label, side = 'top', describe = false, children }: {
  label: ReactNode
  side?: Side
  describe?: boolean
  children: ReactElement<Record<string, any>>
}) {
  const id = useId()
  const [at, setAt] = useState<{ top: number; left: number } | null>(null)
  const chip = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const close = () => { clearTimeout(timer.current); setAt(null) }
  const open = (el: Element, delay: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setAt(place(el.getBoundingClientRect(), side)), delay)
  }

  useEffect(() => close, [])

  // A fixed chip is pinned to a rect captured on open, so anything that moves the
  // trigger (scroll, resize) invalidates it. Escape dismisses without moving focus.
  useEffect(() => {
    if (!at) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', onKey)
    addEventListener('scroll', close, true)
    addEventListener('resize', close)
    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener('scroll', close, true)
      removeEventListener('resize', close)
    }
  }, [at])

  // Nudge back inside the viewport if the chip overhangs an edge.
  // ponytail: clamps, doesn't flip to the opposite side — flip when a trigger
  // sits close enough to an edge that the clamped chip covers it.
  useLayoutEffect(() => {
    if (!at || !chip.current) return
    const { dx, dy } = nudge(chip.current.getBoundingClientRect(), innerWidth, innerHeight)
    if (dx || dy) setAt({ top: at.top + dy, left: at.left + dx })
  }, [at])

  const p = children.props
  const hooks: Record<string, unknown> = {
    onPointerEnter: (e: React.PointerEvent) => { p.onPointerEnter?.(e); if (e.pointerType !== 'touch') open(e.currentTarget, 400) },
    onPointerLeave: (e: React.PointerEvent) => { p.onPointerLeave?.(e); close() },
    onPointerDown: (e: React.PointerEvent) => { p.onPointerDown?.(e); close() },
    // :focus-visible only — a mouse click focuses the trigger too, and without this
    // the chip springs back open the moment onPointerDown dismissed it.
    onFocus: (e: React.FocusEvent) => { p.onFocus?.(e); if (e.currentTarget.matches(':focus-visible')) open(e.currentTarget, 0) },
    onBlur: (e: React.FocusEvent) => { p.onBlur?.(e); close() },
  }
  if (describe) hooks['aria-describedby'] = at ? id : undefined
  else if (!p['aria-label'] && typeof label === 'string') hooks['aria-label'] = label

  return (
    <>
      {cloneElement(children, hooks)}
      {at && createPortal(
        <div ref={chip} id={id} role="tooltip" className={`tip tip-${side}`} style={{ top: at.top, left: at.left }}>{label}</div>,
        document.body,
      )}
    </>
  )
}
