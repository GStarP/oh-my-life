import { rows, run, type Access } from './db'
import { deadline, normalizeDue, nowAtEight } from './time'

export interface Subtask {
  id: number
  todo_id: number
  title: string
  completed: boolean
  position: number
}
export interface SubtaskInput {
  id?: number
  title: string
  completed: boolean
}
export interface Todo {
  id: number
  title: string
  notes: string
  importance: number
  sort_order: number
  due_at: string | null
  created_at: string
  completed_at: string | null
  subtasks: Subtask[]
}
type TodoRow = Omit<Todo, 'subtasks'>
type SubtaskRow = Omit<Subtask, 'completed'> & { completed: number }
type Changes = Partial<Pick<TodoRow, 'title' | 'notes' | 'importance' | 'due_at'>> & {
  completed?: boolean
  subtasks?: SubtaskInput[]
}
type Target = 'highest' | { id: number, side: 'before' | 'after' }
const order = 'importance DESC, sort_order, created_at, id'

function level(value: number) {
  if (!Number.isSafeInteger(value)) throw Error('重要度必须是整数')
  return Math.max(0, value)
}

export function todos(access: Access) {
  return {
    list: () => access.read(async db => {
      const items = await rows<TodoRow>(db, `SELECT * FROM todos ORDER BY completed_at IS NOT NULL,
        completed_at DESC, CASE WHEN completed_at IS NOT NULL THEN id END DESC, ${order}`)
      const subs = await rows<SubtaskRow>(db, 'SELECT * FROM todo_subtasks ORDER BY todo_id, position, id')
      const byTodo = new Map<number, Subtask[]>()
      for (const s of subs) {
        let list = byTodo.get(s.todo_id)
        if (!list) byTodo.set(s.todo_id, list = [])
        list.push({ ...s, completed: s.completed === 1 })
      }
      const now = new Date()
      return items.map(t => ({
        ...t,
        subtasks: byTodo.get(t.id) ?? [],
        deadline: t.completed_at ? null : deadline(t.due_at, now),
      }))
    }),

    create: ({ title }: { title: string }) => access.write('todos', async db => {
      if (!title.trim()) throw Error('标题不能为空')
      return (await run(db, 'INSERT INTO todos(title, created_at) VALUES(?, ?)', [title.trim(), nowAtEight()])).lastId!
    }),

    update: (id: number, input: Changes) => access.write('todos', async db => {
      const [old] = await rows<TodoRow>(db, 'SELECT * FROM todos WHERE id=?', [id])
      if (!old) throw Error('待办不存在')
      const changes: Partial<TodoRow> = {
        title: input.title?.trim() || old.title,
        notes: input.notes ?? old.notes,
        importance: level(input.importance ?? old.importance),
        due_at: input.due_at === undefined ? old.due_at : normalizeDue(input.due_at),
        completed_at: input.completed === undefined ? old.completed_at :
          input.completed ? old.completed_at ?? nowAtEight() : null,
      }
      const keys = (Object.keys(changes) as (keyof TodoRow)[]).filter(k => old[k] !== changes[k])
      if (keys.length) await run(db, `UPDATE todos SET ${keys.map(k => k + '=?')} WHERE id=?`,
        [...keys.map(k => changes[k]), id])

      if (input.subtasks !== undefined) {
        const desired = input.subtasks
          .map(s => ({ id: s.id, title: s.title.trim(), completed: s.completed ? 1 : 0 }))
          .filter(s => s.title.length > 0)
        const existing = await rows<SubtaskRow>(db,
          'SELECT * FROM todo_subtasks WHERE todo_id=? ORDER BY position, id', [id])
        const existingById = new Map(existing.map(s => [s.id, s]))
        const kept = new Set<number>()
        for (let position = 0; position < desired.length; position++) {
          const item = desired[position]
          const prev = item.id !== undefined && !kept.has(item.id) ? existingById.get(item.id) : undefined
          if (prev) {
            kept.add(prev.id)
            if (prev.title !== item.title || prev.completed !== item.completed || prev.position !== position) {
              await run(db, 'UPDATE todo_subtasks SET title=?, completed=?, position=? WHERE id=?',
                [item.title, item.completed, position, prev.id])
            }
          } else {
            await run(db, 'INSERT INTO todo_subtasks(todo_id, title, completed, position) VALUES(?, ?, ?, ?)',
              [id, item.title, item.completed, position])
          }
        }
        for (const prev of existing) {
          if (!kept.has(prev.id)) await run(db, 'DELETE FROM todo_subtasks WHERE id=?', [prev.id])
        }
      }
    }),

    toggleSubtask: (id: number, completed: boolean) => access.write('todos', async db => {
      const [old] = await rows<SubtaskRow>(db, 'SELECT * FROM todo_subtasks WHERE id=?', [id])
      if (!old) throw Error('子待办不存在')
      const next = completed ? 1 : 0
      if (old.completed !== next)
        await run(db, 'UPDATE todo_subtasks SET completed=? WHERE id=?', [next, id])
    }),

    delete: (id: number) => access.write('todos', async db => {
      await run(db, 'DELETE FROM todos WHERE id=?', [id])
    }),

    move: (id: number, target: Target) => access.write('todos', async db => {
      const items = await rows<TodoRow>(db, 'SELECT * FROM todos WHERE completed_at IS NULL ORDER BY ' + order)
      const moving = items.find(t => t.id === id)
      if (!moving) throw Error('只能移动未完成待办')
      const others = items.filter(t => t !== moving)
      const from = moving.importance
      let to: number, index: number
      if (target === 'highest') {
        to = level((others[0]?.importance ?? -1) + 1)
        index = 0
      } else {
        index = others.findIndex(t => t.id === target.id)
        if (index === -1) throw Error('无效落点')
        to = others[index].importance
        if (target.side === 'after') index++
      }
      others.splice(index, 0, moving)
      if (from === to && items.every((t, i) => t === others[i])) return
      for (const group of new Set([from, to])) {
        let position = 0
        for (const item of others) {
          if ((item === moving ? to : item.importance) !== group) continue
          if (item.importance !== group || item.sort_order !== position)
            await run(db, 'UPDATE todos SET importance=?, sort_order=? WHERE id=?', [group, position, item.id])
          position++
        }
      }
    }),
  }
}
