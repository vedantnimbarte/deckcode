// Registers every function into the shared table. Split by category so no single file grows
// unreadable; the registry is mutable so the categories don't have to import each other.
import { FUNCS } from '../eval.ts'
import { MATH, VOLATILE } from './math.ts'
import { TEXT_FUNCS } from './text.ts'
import { DATE_FUNCS } from './date.ts'
import { LOGIC } from './logic.ts'
import { LOOKUP_FUNCS } from './lookup.ts'

for (const table of [MATH, TEXT_FUNCS, DATE_FUNCS, LOGIC, LOOKUP_FUNCS]) {
  for (const [name, def] of Object.entries(table)) FUNCS[name] = def
}

export { FUNCS, VOLATILE }
