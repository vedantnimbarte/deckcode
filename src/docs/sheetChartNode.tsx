// A TipTap block node that embeds a live Sheets chart inside a doc. The node stores an EmbedSpec;
// its view renders the shared renderEmbedSVG() (so docs and slides show identical charts) and lets
// you (re)configure it inline via the shared EmbedPicker. Empty spec → picker opens immediately.
import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react'
import { useState } from 'react'
import { EmbedPicker } from '../shell/EmbedPicker.tsx'
import { renderEmbedSVG, type EmbedSpec } from '../shell/embed.ts'

function View({ node, updateAttributes, deleteNode }: any) {
  const spec = (node.attrs.spec || {}) as Partial<EmbedSpec>
  const [editing, setEditing] = useState(!spec.wbId)
  return (
    <NodeViewWrapper className="doc-embed" contentEditable={false}>
      {editing ? (
        <EmbedPicker initial={spec} onPick={(s) => { updateAttributes({ spec: s }); setEditing(false) }} onCancel={() => (spec.wbId ? setEditing(false) : deleteNode())} />
      ) : (
        <div className="doc-embed-shell">
          <div className="doc-embed-tools">
            <button onClick={() => setEditing(true)} title="Edit chart">Edit</button>
            <button onClick={() => deleteNode()} title="Remove">Remove</button>
          </div>
          <div dangerouslySetInnerHTML={{ __html: renderEmbedSVG(spec as EmbedSpec) }} />
        </div>
      )}
    </NodeViewWrapper>
  )
}

export const SheetChart = Node.create({
  name: 'sheetChart',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      spec: {
        default: {},
        parseHTML: (el) => { try { return JSON.parse(el.getAttribute('data-spec') || '{}') } catch { return {} } },
        renderHTML: (attrs) => ({ 'data-spec': JSON.stringify(attrs.spec || {}) }),
      },
    }
  },
  parseHTML() { return [{ tag: 'div[data-sheet-chart]' }] },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-sheet-chart': '' })] },
  addNodeView() { return ReactNodeViewRenderer(View) },
})
