import { rows, run, type Access } from './db'
import { deadline, normalizeDue, nowAtEight } from './time'

export interface Todo {
  id: number
  title: string
  notes: string
  importance: number
  sort_order: number
  due_at: string | null
  created_at: string
  completed_at: string | null
}
type Changes = Partial<Pick<Todo, 'title' | 'notes' | 'importance' | 'due_at'>> & { completed?: boolean }
type Target = 'highest' | { id: number, side: 'before' | 'after' }
const order = 'importance DESC, sort_order, created_at, id'

function level(value: number) {
  if (!Number.isSafeInteger(value)) throw Error('重要度必须是整数')
  return Math.max(0, value)
}

export function todos(access: Access) {
  return {
    list: () => access.read(async db => {
      const items = await rows<Todo>(db, `SELECT * FROM todos ORDER BY completed_at IS NOT NULL,
        completed_at DESC, CASE WHEN completed_at IS NOT NULL THEN id END DESC, ${order}`)
      const now = new Date()
      return items.map(t => ({ ...t, deadline: t.completed_at ? null : deadline(t.due_at, now) }))
    }),

    create: ({ title }: { title: string }) => access.write('todos', async db => {
      if (!title.trim()) throw Error('标题不能为空')
      return (await run(db, 'INSERT INTO todos(title, created_at) VALUES(?, ?)', [title.trim(), nowAtEight()])).lastId!
    }),

    update: (id: number, input: Changes) => access.write('todos', async db => {
      const [old] = await rows<Todo>(db, 'SELECT * FROM todos WHERE id=?', [id])
      if (!old) throw Error('待办不存在')
      const changes: Partial<Todo> = {
        title: input.title?.trim() || old.title,
        notes: input.notes ?? old.notes,
        importance: level(input.importance ?? old.importance),
        due_at: input.due_at === undefined ? old.due_at : normalizeDue(input.due_at),
        completed_at: input.completed === undefined ? old.completed_at :
          input.completed ? old.completed_at ?? nowAtEight() : null,
      }
      const keys = (Object.keys(changes) as (keyof Todo)[]).filter(k => old[k] !== changes[k])
      if (keys.length) await run(db, `UPDATE todos SET ${keys.map(k => k + '=?')} WHERE id=?`,
        [...keys.map(k => changes[k]), id])
    }),

    delete: (id: number) => access.write('todos', async db => {
      await run(db, 'DELETE FROM todos WHERE id=?', [id])
    }),

    move: (id: number, target: Target) => access.write('todos', async db => {
      const items = await rows<Todo>(db, 'SELECT * FROM todos WHERE completed_at IS NULL ORDER BY ' + order)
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
