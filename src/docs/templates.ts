// Starter templates for new pages — TipTap JSON content dropped into a fresh doc.
const h = (level: number, text: string) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })
const p = (text = '') => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) })
const task = (text: string) => ({ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const taskList = (...items: string[]) => ({ type: 'taskList', content: items.map(task) })
const bullet = (...items: string[]) => ({ type: 'bulletList', content: items.map((t) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })) })
const doc = (...nodes: object[]) => ({ type: 'doc', content: nodes })

export type Template = { id: string; name: string; icon: string; title: string; content: object }

export const TEMPLATES: Template[] = [
  { id: 'blank', name: 'Blank page', icon: '📄', title: '', content: doc(p()) },
  {
    id: 'meeting', name: 'Meeting notes', icon: '📝', title: 'Meeting notes',
    content: doc(h(1, 'Meeting notes'), p('Date · Attendees'), h(2, 'Agenda'), bullet('Topic one', 'Topic two'), h(2, 'Decisions'), p(), h(2, 'Action items'), taskList('First follow-up', 'Second follow-up')),
  },
  {
    id: 'todo', name: 'To-do list', icon: '✅', title: 'To-do',
    content: doc(h(1, 'To-do'), taskList('First task', 'Second task', 'Third task')),
  },
  {
    id: 'brief', name: 'Project brief', icon: '📋', title: 'Project brief',
    content: doc(h(1, 'Project brief'), h(2, 'Problem'), p('What are we solving, and for whom?'), h(2, 'Goals'), bullet('Goal one', 'Goal two'), h(2, 'Scope'), p(), h(2, 'Milestones'), taskList('Kickoff', 'Draft', 'Ship')),
  },
]
