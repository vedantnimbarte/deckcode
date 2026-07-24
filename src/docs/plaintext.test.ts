// Runnable check: `npm test`. No framework — plain assert.
// docText feeds the search index and docLinks feeds backlinks, so both must survive every node
// type the editor can produce — and must not throw on ones they have never seen.
import assert from 'node:assert/strict'
import { docText, docLinks } from './plaintext.ts'

const doc = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Quarterly review' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Owner is ' },
        { type: 'mention', attrs: { kind: 'user', id: 'u1', label: 'Ada Lovelace' } },
        { type: 'text', text: ' and it follows ' },
        { type: 'mention', attrs: { kind: 'doc', id: 'doc-42', label: 'Last quarter' } },
        { type: 'text', text: '.' },
      ],
    },
    {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'quokka sightings' }] }] },
      ],
    },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'cell text' }] }] },
          ],
        },
      ],
    },
    { type: 'sheetChart', attrs: { spec: { wbId: 'w1' } } },
    { type: 'someFutureNodeNobodyHasWrittenYet', attrs: { x: 1 } },
  ],
}

const text = docText(doc)
assert.ok(text.includes('Quarterly review'), 'headings are indexed')
assert.ok(text.includes('quokka sightings'), 'list items are indexed')
assert.ok(text.includes('cell text'), 'table cells are indexed')
assert.ok(text.includes('Ada Lovelace'), 'a mention is indexed by its label, or the person is unfindable')
assert.ok(text.includes('Last quarter'), 'so is a page mention')
assert.ok(!text.includes('undefined'), 'an atom node with no text contributes nothing, not "undefined"')

// separate blocks must not run their words together
assert.ok(!text.includes('reviewOwner'), 'block boundaries produce a break')

// links: page mentions only — a person is not a backlink
assert.deepEqual(docLinks(doc), ['doc-42'])

// robustness: the walkers are called on whatever is in storage, including nothing at all
assert.equal(docText(undefined), '')
assert.equal(docText(null), '')
assert.equal(docText({}), '')
assert.equal(docText('not a node' as unknown), '')
assert.deepEqual(docLinks(undefined), [])
assert.deepEqual(docLinks({ type: 'doc' }), [])

// a repeated mention yields one link, not two
assert.deepEqual(
  docLinks({
    type: 'doc',
    content: [
      { type: 'mention', attrs: { kind: 'doc', id: 'same' } },
      { type: 'mention', attrs: { kind: 'doc', id: 'same' } },
    ],
  }),
  ['same'],
)

// ---- the silent-vanish trap ----
// A node registered in the editor but not handled by toDeck disappears on conversion. A mention
// must survive as its label, and a comment-marked span must survive as its text.
const { docToDeckMarkdown } = await import('./toDeck.ts')
const md = docToDeckMarkdown({
  id: 'd1',
  title: 'Title',
  kind: 'page',
  updatedAt: 0,
  content: {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', marks: [{ type: 'comment', attrs: { threadId: 't1' } }], text: 'marked text' },
          { type: 'text', text: ' and ' },
          { type: 'mention', attrs: { kind: 'user', id: 'u1', label: 'Ada' } },
        ],
      },
    ],
  },
})
assert.ok(md.includes('marked text'), 'a comment-marked span must survive doc→deck conversion')
assert.ok(md.includes('Ada'), 'so must a mention, or the person it names silently disappears')

// ---- thread bookkeeping ----
const { threadsIn } = await import('./commentMark.ts')
const live = threadsIn({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', marks: [{ type: 'comment', attrs: { threadId: 'alive' } }], text: 'x' }] }],
})
assert.ok(live.has('alive'))
assert.ok(!live.has('deleted'), 'a thread whose text was removed is orphaned, not live')
assert.equal(threadsIn(undefined).size, 0)

console.log('plaintext.ts — all assertions passed')
