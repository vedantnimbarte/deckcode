// Tool identifiers + toolbar metadata, shared by Toolbar and Canvas. The toolbar list grows per
// phase; Canvas implements each tool's pointer behavior.
import type { Icon } from '../deck/icons.tsx'
import type { ShapeKind } from './types.ts'

export type Tool =
  | 'select' | 'hand' | 'sticky' | 'text' | 'shape' | 'image'
  | 'pen' | 'connector' | 'line' | 'frame' | 'embed' | 'comment' | 'eraser'

export type ToolDef = { tool: Tool; icon: Parameters<typeof Icon>[0]['name']; label: string; key?: string }

// Grows per phase. Canvas implements each tool's pointer behavior.
export const TOOLBAR: ToolDef[] = [
  { tool: 'select', icon: 'cursor', label: 'Select', key: 'V' },
  { tool: 'hand', icon: 'hand', label: 'Pan', key: 'H' },
  { tool: 'sticky', icon: 'note', label: 'Sticky', key: 'S' },
  { tool: 'text', icon: 'type', label: 'Text', key: 'T' },
  { tool: 'shape', icon: 'square', label: 'Shape', key: 'R' },
  { tool: 'pen', icon: 'pen', label: 'Pen', key: 'P' },
  { tool: 'connector', icon: 'arrow', label: 'Connector', key: 'C' },
  { tool: 'frame', icon: 'frame', label: 'Frame', key: 'F' },
  { tool: 'image', icon: 'image', label: 'Image', key: 'I' },
  { tool: 'embed', icon: 'chart', label: 'Chart from sheet', key: 'E' },
  { tool: 'comment', icon: 'vote', label: 'Vote', key: undefined },
]

// Editorial fill swatches (token names → resolveColor). '' = no fill.
export const FILLS = ['', '--c-amber', '--c-primary', '--c-surface-card', '--c-dark', '--cat-1', '--cat-3', '--cat-5']

export const SHAPES: { kind: ShapeKind; label: string }[] = [
  { kind: 'rect', label: 'Rectangle' }, { kind: 'roundrect', label: 'Rounded' }, { kind: 'ellipse', label: 'Ellipse' },
  { kind: 'diamond', label: 'Diamond' }, { kind: 'triangle', label: 'Triangle' }, { kind: 'parallelogram', label: 'Parallelogram' },
  { kind: 'cylinder', label: 'Cylinder' }, { kind: 'hexagon', label: 'Hexagon' },
]
