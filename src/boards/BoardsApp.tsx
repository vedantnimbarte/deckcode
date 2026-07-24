import { useEffect, useRef, useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { Canvas } from './Canvas.tsx'
import { editedLabel, loadBoards, newBoard, removeBoard, saveBoard } from './store.ts'
import type { Board } from './types.ts'
import { ShareButton } from '../shell/ShareButton.tsx'

// Boards workspace — a list of whiteboards, then the full-bleed canvas. Deep-linked by
// ?view=boards&board=<id>. Mirrors DashApp's shape.
export function BoardsApp() {
  const [list, setList] = useState<Board[]>(loadBoards)
  const [board, setBoard] = useState<Board | undefined>(() => {
    const id = new URLSearchParams(location.search).get('board')
    return id ? loadBoards().find((b) => b.id === id) : undefined
  })
  const saveTimer = useRef<ReturnType<typeof setTimeout>>()

  const refresh = () => setList(loadBoards())
  const open = (b: Board | undefined) => {
    setBoard(b)
    history.pushState({ v: 'boards', board: b?.id }, '', b ? `?view=boards&board=${b.id}` : '?view=boards')
  }
  const edit = (next: Board) => {
    setBoard(next)
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { saveBoard(next); refresh() }, 500)
  }
  useEffect(() => () => clearTimeout(saveTimer.current), [])

  if (!board) {
    return (
      <div className="page">
        <div className="page-head">
          <div><p className="page-eyebrow">Boards</p><h1 className="page-title">An endless canvas</h1></div>
          <div className="page-actions"><button className="btn-primary" onClick={() => { const b = newBoard(); refresh(); open(b) }}><Icon name="plus" /><span>New board</span></button></div>
        </div>
        {list.length === 0 ? (
          <div className="boards-empty">
            <h2 className="boards-empty-title">Think in space.</h2>
            <p className="boards-empty-sub">Sticky notes, shapes, arrows and freehand ink on an infinite canvas — and live charts from your sheets, dropped right in.</p>
            <button className="btn-primary" onClick={() => { const b = newBoard(); refresh(); open(b) }}><Icon name="plus" /><span>New board</span></button>
          </div>
        ) : (
          <div className="boards-list">
            {list.map((b) => (
              <div key={b.id} className="boardcard" onClick={() => open(b)}>
                <span className="boardcard-icon"><Icon name="grid" /></span>
                <span className="boardcard-name">{b.name}</span>
                <span className="boardcard-meta">{b.nodes.length} item{b.nodes.length === 1 ? '' : 's'} · edited {editedLabel(b.updatedAt)}</span>
                <button className="boardcard-x" title="Delete" onClick={(e) => { e.stopPropagation(); removeBoard(b.id); refresh() }}><Icon name="trash" /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="boards-workspace">
      <header className="boards-bar">
        <button className="boards-back" onClick={() => open(undefined)} title="All boards"><Icon name="arrowRight" /></button>
        <input className="boards-name" value={board.name} onChange={(e) => edit({ ...board, name: e.target.value })} />
        <span className="boards-meta">edited {editedLabel(board.updatedAt)}</span>
        <ShareButton kind="board" id={board.id} className="boards-share" />
      </header>
      <Canvas board={board} onChange={edit} />
    </div>
  )
}
