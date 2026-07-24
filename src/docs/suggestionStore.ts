// A suggestion popup bridged from a ProseMirror plugin to React.
//
// slash.ts held this as a MODULE SINGLETON, which was fine while `/` was the only trigger. A
// second Suggestion for `@` would have shared its open/items/index state and the two popups
// would fight. makeSuggestionStore() returns an independent instance per trigger; slash.ts calls
// it once and keeps exporting the same names, so nothing downstream changed.

import { useEffect, useReducer } from 'react'
import type { SuggestionOptions } from '@tiptap/suggestion'

export type PopupState<T> = {
  open: boolean
  items: T[]
  index: number
  rect: DOMRect | null
  pick: (i: number) => void
}

export function makeSuggestionStore<T>() {
  let state: PopupState<T> = { open: false, items: [], index: 0, rect: null, pick: () => {} }
  const subs = new Set<() => void>()
  const store = {
    get: () => state,
    set: (patch: Partial<PopupState<T>>) => {
      state = { ...state, ...patch }
      subs.forEach((f) => f())
    },
    sub: (f: () => void) => {
      subs.add(f)
      return () => void subs.delete(f)
    },
  }

  function usePopup(): PopupState<T> {
    const [, force] = useReducer((n) => n + 1, 0)
    useEffect(() => store.sub(force), [])
    return store.get()
  }

  /** The render half of a Suggestion config — keyboard handling included. */
  const render: NonNullable<SuggestionOptions<T>['render']> = () => {
    let items: T[] = []
    let cmd: (item: T) => void = () => {}
    const sync = (
      props: { items: T[]; command: (i: T) => void; clientRect?: (() => DOMRect | null) | null },
      reset: boolean,
    ) => {
      items = props.items
      cmd = props.command
      store.set({
        open: true,
        items,
        ...(reset ? { index: 0 } : {}),
        rect: props.clientRect?.() ?? null,
        pick: (i) => items[i] && cmd(items[i]),
      })
    }
    return {
      onStart: (props) => sync(props, true),
      onUpdate: (props) => sync(props, true),
      onKeyDown: (props) => {
        const s = store.get()
        const n = items.length
        if (props.event.key === 'Escape') {
          store.set({ open: false })
          return true
        }
        if (!n) return false
        if (props.event.key === 'ArrowUp') {
          store.set({ index: (s.index + n - 1) % n })
          return true
        }
        if (props.event.key === 'ArrowDown') {
          store.set({ index: (s.index + 1) % n })
          return true
        }
        if (props.event.key === 'Enter') {
          cmd(items[s.index])
          return true
        }
        return false
      },
      onExit: () => store.set({ open: false }),
    }
  }

  return { store, usePopup, render }
}
