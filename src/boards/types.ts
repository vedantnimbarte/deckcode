// Whiteboard data model. A Board is an ordered array of nodes (array order = z-order, last = top).
// Everything is stored in world coordinates; the camera (camera.ts) maps to screen at render time.
import type { EmbedSpec } from '../shell/embed.ts'

export type Anchor = 'top' | 'right' | 'bottom' | 'left' | 'center'
export type Endpoint = { nodeId: string; anchor: Anchor } | { x: number; y: number }

// Colours are stored as a token name ('--c-primary') or a hex; resolveColor() emits the CSS value.
export type Style = {
  fill?: string
  stroke?: string
  color?: string // text colour
  strokeWidth?: number
  dash?: 'solid' | 'dashed' | 'dotted'
  align?: 'left' | 'center' | 'right'
  fontSize?: number
  opacity?: number
}

export type ShapeKind = 'rect' | 'roundrect' | 'ellipse' | 'diamond' | 'triangle' | 'parallelogram' | 'cylinder' | 'hexagon'

type Base = { id: string; x: number; y: number; w: number; h: number; rot?: number; style?: Style; frameId?: string; votes?: string[] }

export type StickyNode = Base & { type: 'sticky'; text: string }
export type TextNode = Base & { type: 'text'; text: string }
export type ShapeNode = Base & { type: 'shape'; shape: ShapeKind; text?: string }
export type InkNode = Base & { type: 'ink'; pts: number[] } // flat [x0,y0,x1,y1,…] LOCAL to x,y
export type ImageNode = Base & { type: 'image'; src: string; alt?: string }
export type FrameNode = Base & { type: 'frame'; title: string; order?: number }
export type EmbedNode = Base & { type: 'embed'; spec: EmbedSpec }
export type ConnectorNode = Base & {
  type: 'connector'
  from: Endpoint
  to: Endpoint
  routing: 'straight' | 'elbow' | 'curved'
  arrow?: { start?: boolean; end?: boolean }
  label?: string
}
export type CommentNode = Base & { type: 'comment'; text: string; author?: string; resolved?: boolean }

export type AnyNode =
  | StickyNode | TextNode | ShapeNode | InkNode | ImageNode | FrameNode | EmbedNode | ConnectorNode | CommentNode
export type NodeType = AnyNode['type']

export type Board = { id: string; name: string; nodes: AnyNode[]; updatedAt: number; fav?: boolean; folder?: string }

// Multiplayer op envelope (collab.ts). Kept here so the shape is shared client/server.
export type Op =
  | { t: 'add'; boardId: string; node: AnyNode }
  | { t: 'update'; boardId: string; id: string; patch: Partial<AnyNode>; ts: number }
  | { t: 'delete'; boardId: string; id: string }
  | { t: 'cursor'; boardId: string; user: Presence }
export type Presence = { userId: string; name: string; color: string; x: number; y: number }

// Resolve a stored colour token/hex to a CSS value usable in fill/stroke.
export const resolveColor = (c: string | undefined, fallback = 'transparent'): string =>
  !c ? fallback : c.startsWith('--') ? `var(${c})` : c
