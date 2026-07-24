import { useState } from 'react'
import { Icon } from '../deck/icons.tsx'
import { resolveColor, type ShapeKind } from './types.ts'
import { FILLS, SHAPES, TOOLBAR, type Tool } from './tools.ts'

// Floating tool dock + contextual style row. Grows as later phases add tools.
export function Toolbar({
  tool, setTool, shapeKind, setShapeKind, onUndo, onRedo, canUndo, canRedo, selCount, onFill, onDelete,
}: {
  tool: Tool; setTool: (t: Tool) => void; shapeKind: ShapeKind; setShapeKind: (s: ShapeKind) => void
  onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean
  selCount: number; onFill: (token: string) => void; onDelete: () => void
}) {
  const [shapeOpen, setShapeOpen] = useState(false)
  return (
    <div className="bt-dock">
      <div className="bt-tools">
        {TOOLBAR.map((t) => (
          <div key={t.tool} className="bt-tool-wrap">
            <button
              className={`bt-tool${tool === t.tool ? ' on' : ''}`}
              title={`${t.label}${t.key ? ` (${t.key})` : ''}`}
              onClick={() => { setTool(t.tool); if (t.tool === 'shape') setShapeOpen((o) => !o) }}
            >
              <Icon name={t.icon} />
            </button>
            {t.tool === 'shape' && shapeOpen && (
              <div className="bt-flyout">
                {SHAPES.map((s) => (
                  <button key={s.kind} className={`bt-shape${shapeKind === s.kind ? ' on' : ''}`} title={s.label} onClick={() => { setShapeKind(s.kind); setTool('shape'); setShapeOpen(false) }}>
                    <ShapeGlyph kind={s.kind} />
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        <span className="bt-sep" />
        <button className="bt-tool" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={onUndo}>↶</button>
        <button className="bt-tool" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={onRedo}>↷</button>
      </div>

      {selCount > 0 && (
        <div className="bt-style">
          <span className="bt-style-label">{selCount} selected</span>
          {FILLS.map((f) => (
            <button key={f || 'none'} className="bt-swatch" style={{ background: f ? resolveColor(f) : 'transparent' }} title={f ? 'Fill' : 'No fill'} onClick={() => onFill(f)}>{f ? '' : '⌀'}</button>
          ))}
          <button className="bt-del" title="Delete (Del)" onClick={onDelete}><Icon name="trash" /></button>
        </div>
      )}
    </div>
  )
}

function ShapeGlyph({ kind }: { kind: ShapeKind }) {
  const c = 'var(--c-body)'
  const common = { fill: 'none', stroke: c, strokeWidth: 1.6 } as const
  return (
    <svg viewBox="0 0 24 24" width="18" height="18">
      {kind === 'rect' && <rect x="4" y="6" width="16" height="12" {...common} />}
      {kind === 'roundrect' && <rect x="4" y="6" width="16" height="12" rx="3" {...common} />}
      {kind === 'ellipse' && <ellipse cx="12" cy="12" rx="8" ry="6" {...common} />}
      {kind === 'diamond' && <path d="M12 4l8 8-8 8-8-8z" {...common} />}
      {kind === 'triangle' && <path d="M12 5l8 14H4z" {...common} />}
      {kind === 'parallelogram' && <path d="M8 6h12l-4 12H4z" {...common} />}
      {kind === 'cylinder' && <path d="M5 7c0-1.7 3.1-3 7-3s7 1.3 7 3v10c0 1.7-3.1 3-7 3s-7-1.3-7-3zM5 7c0 1.7 3.1 3 7 3s7-1.3 7-3" {...common} />}
      {kind === 'hexagon' && <path d="M8 5h8l4 7-4 7H8l-4-7z" {...common} />}
    </svg>
  )
}
