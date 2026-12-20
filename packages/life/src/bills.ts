import type { Database } from 'sqlite-sync'
import { rows, run, type Access } from './db'
import type { MonthCount } from './records'
import { icons, type Icon } from './templates'
import { nextMonthStart, nowAtEight, timestamp } from './time'

export type BillDirection = 'expense' | 'income'

export interface BillCategory {
  id: number
  direction: BillDirection
  parent_id: number | null
  name: string
  icon: Icon
  created_at: string
  bill_count: number
}

export interface BillCategoryInput {
  id?: number
  direction: BillDirection
  parent_id?: number | null
  name: string
  icon: Icon
}

export interface Bill {
  id: number
  occurred_at: string
  amount_cents: number
  category_id: number
  direction: BillDirection
  parent_id: number
  parent_name: string
  parent_icon: Icon
  sub_id: number | null
  sub_name: string | null
  sub_icon: Icon | null
  note: string
}

export interface BillInput {
  id?: number
  occurred_at: string
  amount_cents: number
  category_id: number
  note?: string
}

export interface DailyTotal {
  expense_cents: number
  income_cents: number
}

type Cursor = Pick<Bill, 'occurred_at' | 'id'>
type Query = { category?: string, limit?: number, cursor?: Cursor, direction?: 'older' | 'newer', month?: string }

interface RawCategory {
  id: number
  direction: BillDirection
  parent_id: number | null
  name: string
  icon: Icon
  created_at: string
}

interface RawBillRow {
  id: number
  occurred_at: string
  amount_cents: number
  category_id: number
  note: string
}

async function assertUniqueName(
  db: Database, direction: BillDirection, parentId: number | null, name: string, excludeId?: number,
) {
  const sql = parentId !== null
    ? 'SELECT 1 FROM bill_categories WHERE parent_id=? AND name=?' + (excludeId !== undefined ? ' AND id!=?' : '')
    : 'SELECT 1 FROM bill_categories WHERE direction=? AND parent_id IS NULL AND name=?' + (excludeId !== undefined ? ' AND id!=?' : '')
  const params = parentId !== null
    ? (excludeId !== undefined ? [parentId, name, excludeId] : [parentId, name])
    : (excludeId !== undefined ? [direction, name, excludeId] : [direction, name])
  if ((await rows(db, sql, params)).length) throw Error('分类已存在')
}

async function categoryCondition(db: Database, category: string | undefined, conditions: string[], params: unknown[]) {
  const filter = category?.trim().toLowerCase()
  if (!filter) return
  const all = await rows<{ id: number, parent_id: number | null, name: string }>(
    db, 'SELECT id, parent_id, name FROM bill_categories')
  const ids = new Set<number>()
  for (const cat of all) {
    if (cat.name.trim().toLowerCase() !== filter) continue
    ids.add(cat.id)
    if (cat.parent_id === null) {
      for (const child of all) {
        if (child.parent_id === cat.id) ids.add(child.id)
      }
    }
  }
  conditions.push('b.category_id IN (SELECT value FROM json_each(?))')
  params.push(JSON.stringify([...ids]))
}

async function page(db: Database, { category, limit = 50, cursor, direction = 'older', month }: Query) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw Error('无效分页大小')
  const filterConditions: string[] = []
  const filterParams: unknown[] = []
  await categoryCondition(db, category, filterConditions, filterParams)

  const conditions = [...filterConditions]
  const params = [...filterParams]
  if (direction === 'newer') {
    if (!cursor) throw Error('缺少分页游标')
    conditions.push('(b.occurred_at, b.id) > (?, ?)')
    params.push(timestamp(cursor.occurred_at), cursor.id)
  } else {
    if (month !== undefined) {
      conditions.push('b.occurred_at < ?')
      params.push(nextMonthStart(month))
    }
    if (cursor) {
      conditions.push('(b.occurred_at, b.id) < (?, ?)')
      params.push(timestamp(cursor.occurred_at), cursor.id)
    }
  }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
  const order = direction === 'newer' ? 'b.occurred_at ASC, b.id ASC' : 'b.occurred_at DESC, b.id DESC'
  const list = await rows<Bill>(db, `SELECT
      b.id, b.occurred_at, b.amount_cents, b.category_id, b.note,
      c.direction,
      COALESCE(p.id, c.id) AS parent_id,
      COALESCE(p.name, c.name) AS parent_name,
      COALESCE(p.icon, c.icon) AS parent_icon,
      CASE WHEN p.id IS NOT NULL THEN c.id ELSE NULL END AS sub_id,
      CASE WHEN p.id IS NOT NULL THEN c.name ELSE NULL END AS sub_name,
      CASE WHEN p.id IS NOT NULL THEN c.icon ELSE NULL END AS sub_icon
    FROM bills b
    JOIN bill_categories c ON c.id = b.category_id
    LEFT JOIN bill_categories p ON p.id = c.parent_id
    ${where}
    ORDER BY ${order}
    LIMIT ?`, [...params, limit + 1])

  const hasMore = list.length > limit
  const items = list.slice(0, limit)
  if (direction === 'newer') items.reverse()

  const days: Record<string, DailyTotal> = {}
  const dates = [...new Set(items.map(i => i.occurred_at.slice(0, 10)))]
  if (dates.length) {
    const dayConditions = [...filterConditions, 'substr(b.occurred_at, 1, 10) IN (SELECT value FROM json_each(?))']
    const dayParams = [...filterParams, JSON.stringify(dates)]
    const totals = await rows<{ date: string, expense_cents: number, income_cents: number }>(db, `SELECT
        substr(b.occurred_at, 1, 10) AS date,
        SUM(CASE WHEN c.direction = 'expense' THEN b.amount_cents ELSE 0 END) AS expense_cents,
        SUM(CASE WHEN c.direction = 'income' THEN b.amount_cents ELSE 0 END) AS income_cents
      FROM bills b
      JOIN bill_categories c ON c.id = b.category_id
      WHERE ${dayConditions.join(' AND ')}
      GROUP BY substr(b.occurred_at, 1, 10)`, dayParams)
    for (const t of totals) days[t.date] = { expense_cents: t.expense_cents, income_cents: t.income_cents }
  }

  if (direction === 'newer') {
    const first = items[0]
    return { items, days, next: undefined, prev: hasMore && first ? { occurred_at: first.occurred_at, id: first.id } : undefined }
  }
  const last = items.at(-1)
  return { items, days, next: hasMore && last ? { occurred_at: last.occurred_at, id: last.id } : undefined, prev: undefined }
}

async function monthCounts(db: Database, { category }: { category?: string } = {}) {
  const conditions: string[] = []
  const params: unknown[] = []
  await categoryCondition(db, category, conditions, params)
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
  return rows<MonthCount>(db, `SELECT substr(b.occurred_at, 1, 7) AS month, COUNT(*) AS count
    FROM bills b ${where} GROUP BY substr(b.occurred_at, 1, 7) ORDER BY month DESC`, params)
}

function categories(api: Access) {
  return {
    list: () => api.read(db => rows<BillCategory>(db, `SELECT
        c.id, c.direction, c.parent_id, c.name, c.icon, c.created_at,
        (SELECT COUNT(*) FROM bills b WHERE b.category_id = c.id) AS bill_count
      FROM bill_categories c
      ORDER BY c.created_at ASC, c.id ASC`)),
    save: (input: BillCategoryInput) => api.write('bills.categories', async db => {
      if (input.direction !== 'expense' && input.direction !== 'income') throw Error('无效收支方向')
      const name = input.name.trim()
      if (!name || !icons.includes(input.icon)) throw Error('无效分类名称或图标')

      if (input.id === undefined) {
        const parentId = input.parent_id ?? null
        if (parentId !== null) {
          const [parent] = await rows<RawCategory>(db, 'SELECT * FROM bill_categories WHERE id=?', [parentId])
          if (!parent) throw Error('父分类不存在')
          if (parent.parent_id !== null) throw Error('分类最多支持两级')
          if (parent.direction !== input.direction) throw Error('子类收支方向必须与大类一致')
        }
        await assertUniqueName(db, input.direction, parentId, name)
        return (await run(db,
          'INSERT INTO bill_categories(direction,parent_id,name,icon,created_at) VALUES(?,?,?,?,?)',
          [input.direction, parentId, name, input.icon, nowAtEight()])).lastId!
      }

      const [old] = await rows<RawCategory>(db, 'SELECT * FROM bill_categories WHERE id=?', [input.id])
      if (!old) throw Error('分类不存在')
      await assertUniqueName(db, old.direction, old.parent_id, name, old.id)
      if (old.name !== name || old.icon !== input.icon) {
        await run(db, 'UPDATE bill_categories SET name=?, icon=? WHERE id=?', [name, input.icon, old.id])
      }
      return old.id
    }),
    delete: (id: number) => api.write('bills.categories', async db => {
      const [old] = await rows<RawCategory>(db, 'SELECT * FROM bill_categories WHERE id=?', [id])
      if (!old) throw Error('分类不存在')
      if (old.parent_id === null) throw Error('暂不支持删除大类')
      await db.run('UPDATE bills SET category_id=? WHERE category_id=?', [old.parent_id, id], false)
      await run(db, 'DELETE FROM bill_categories WHERE id=?', [id])
    }),
  }
}

export function bills(api: Access) {
  return {
    categories: categories(api),
    list: (query: Query = {}) => api.read(db => page(db, query)),
    months: (query: { category?: string } = {}) => api.read(db => monthCounts(db, query)),
    save: (input: BillInput) => api.write('bills', async db => {
      const occurred_at = timestamp(input.occurred_at)
      if (!Number.isSafeInteger(input.amount_cents) || input.amount_cents <= 0) throw Error('金额必须大于 0')
      const [cat] = await rows<{ id: number }>(db, 'SELECT id FROM bill_categories WHERE id=?', [input.category_id])
      if (!cat) throw Error('分类不存在')
      const note = input.note?.trim() ?? ''

      if (input.id === undefined) {
        return (await run(db,
          'INSERT INTO bills(occurred_at,amount_cents,category_id,note) VALUES(?,?,?,?)',
          [occurred_at, input.amount_cents, input.category_id, note])).lastId!
      }
      const [old] = await rows<RawBillRow>(db, 'SELECT * FROM bills WHERE id=?', [input.id])
      if (!old) throw Error('账单不存在')
      if (old.occurred_at !== occurred_at || old.amount_cents !== input.amount_cents
        || old.category_id !== input.category_id || old.note !== note) {
        await run(db,
          'UPDATE bills SET occurred_at=?, amount_cents=?, category_id=?, note=? WHERE id=?',
          [occurred_at, input.amount_cents, input.category_id, note, old.id])
      }
      return old.id
    }),
    delete: (id: number) => api.write('bills', async db => {
      await run(db, 'DELETE FROM bills WHERE id=?', [id])
    }),
  }
}
