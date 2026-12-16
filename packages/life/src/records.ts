import type { Database } from 'sqlite-sync'
import { rows, run, type Access } from './db'
import { attributes, templates, type Attributes } from './templates'
import type { ImageInput, Images } from './images'
import { timestamp } from './time'

export interface LifeRecord {
  id: number
  occurred_at: string
  type: string
  name: string
  description: string
  attributes: Attributes
  images: string[]
}

type Base = Omit<LifeRecord, 'attributes' | 'images'>
type Row = Base & { attributes: string }
export type RecordInput = Partial<Omit<Base, 'occurred_at'>> & {
  occurred_at: string
  attributes?: Record<string, Attributes[string] | null>
  images?: ImageInput[]
}
export interface MonthCount {
  month: string
  count: number
}

type Cursor = Pick<Base, 'occurred_at' | 'id'>
type Query = { type?: string, limit?: number, cursor?: Cursor, direction?: 'older' | 'newer', month?: string }

async function typeCondition(db: Database, type: string | undefined, conditions: string[], params: unknown[]) {
  const filter = type?.trim().toLowerCase()
  if (!filter) return
  const types = (await rows<{ type: string }>(db, 'SELECT DISTINCT type FROM records'))
    .map(t => t.type).filter(t => t.trim().toLowerCase() === filter)
  conditions.push('type IN (SELECT value FROM json_each(?))')
  params.push(JSON.stringify(types))
}

function nextMonthStart(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error('无效月份')
  const year = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  return m === 12
    ? `${String(year + 1).padStart(4, '0')}-01-01 00:00:00`
    : `${month.slice(0, 4)}-${String(m + 1).padStart(2, '0')}-01 00:00:00`
}

async function page(db: Database, { type, limit = 50, cursor, direction = 'older', month }: Query) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw Error('无效分页大小')
  const conditions: string[] = []
  const params: unknown[] = []
  await typeCondition(db, type, conditions, params)
  if (direction === 'newer') {
    if (!cursor) throw Error('缺少分页游标')
    conditions.push('(occurred_at, id) > (?, ?)')
    params.push(timestamp(cursor.occurred_at), cursor.id)
  } else {
    if (month !== undefined) {
      conditions.push('occurred_at < ?')
      params.push(nextMonthStart(month))
    }
    if (cursor) {
      conditions.push('(occurred_at, id) < (?, ?)')
      params.push(timestamp(cursor.occurred_at), cursor.id)
    }
  }
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
  const order = direction === 'newer' ? 'occurred_at ASC, id ASC' : 'occurred_at DESC, id DESC'
  const list = await rows<Row & { images: string }>(db, `SELECT r.*,
    (SELECT json_group_array(sha256 ORDER BY position) FROM record_images WHERE record_id=r.id) AS images
    FROM records r ${where} ORDER BY ${order} LIMIT ?`, [...params, limit + 1])
  const hasMore = list.length > limit
  const sliced = list.slice(0, limit)
  if (direction === 'newer') sliced.reverse()
  const items = sliced.map<LifeRecord>(row => ({
    ...row, attributes: JSON.parse(row.attributes), images: JSON.parse(row.images),
  }))
  if (direction === 'newer') {
    const first = items[0]
    return { items, next: undefined, prev: hasMore && first ? { occurred_at: first.occurred_at, id: first.id } : undefined }
  }
  const last = items.at(-1)
  return { items, next: hasMore && last ? { occurred_at: last.occurred_at, id: last.id } : undefined, prev: undefined }
}

async function monthCounts(db: Database, { type }: { type?: string } = {}) {
  const conditions: string[] = []
  const params: unknown[] = []
  await typeCondition(db, type, conditions, params)
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
  return rows<MonthCount>(db, `SELECT substr(occurred_at, 1, 7) AS month, COUNT(*) AS count
    FROM records ${where} GROUP BY substr(occurred_at, 1, 7) ORDER BY month DESC`, params)
}

async function references(db: Database, id: number) {
  return (await rows<{ sha256: string }>(db,
    'SELECT sha256 FROM record_images WHERE record_id=? ORDER BY position', [id])).map(r => r.sha256)
}

export function records(api: Access, images: Images) {
  async function reclaim(db: Database, hashes: string[]) {
    for (const hash of new Set(hashes)) {
      if (!(await rows(db, 'SELECT 1 FROM record_images WHERE sha256=? LIMIT 1', [hash])).length)
        await images.remove(hash)
    }
  }

  return {
    templates: templates(api),
    images: { get: images.get },
    list: (query: Query = {}) => api.read(db => page(db, query)),
    months: (query: { type?: string } = {}) => api.read(db => monthCounts(db, query)),
    save(input: RecordInput) {
      let removed: string[] = []
      return api.write('records', async db => {
        let id = input.id
        const old = id === undefined ? undefined : (await rows<Row>(db, 'SELECT * FROM records WHERE id=?', [id]))[0]
        if (id !== undefined && !old) throw Error('记录不存在')
        const type = input.type?.trim() ?? ''
        const values = {
          occurred_at: timestamp(input.occurred_at),
          type, name: input.name?.trim() ?? '', description: input.description?.trim() ?? '',
          attributes: JSON.stringify(attributes(input.attributes ?? {})),
        }
        const before = old ? await references(db, old.id) : []
        const after = await images.save(input.images ?? [], before)
        const data = [values.occurred_at, type, values.name, values.description, values.attributes]
        if (!old) {
          id = (await run(db, 'INSERT INTO records(occurred_at,type,name,description,attributes) VALUES(?,?,?,?,?)', data)).lastId!
        } else if ((Object.keys(values) as (keyof typeof values)[]).some(k => values[k] !== old[k])) {
          await run(db, 'UPDATE records SET occurred_at=?,type=?,name=?,description=?,attributes=? WHERE id=?', [...data, id])
        }
        if (JSON.stringify(before) !== JSON.stringify(after)) {
          if (before.length) await run(db, 'DELETE FROM record_images WHERE record_id=?', [id])
          for (const [i, hash] of after.entries())
            await run(db, 'INSERT INTO record_images(record_id,position,sha256) VALUES(?,?,?)', [id,i,hash])
          removed = before.filter(hash => !after.includes(hash))
        }
        return id!
      }, db => reclaim(db, removed))
    },
    delete(id: number) {
      let removed: string[] = []
      return api.write('records', async db => {
        removed = await references(db, id)
        await run(db, 'DELETE FROM records WHERE id=?', [id])
      }, db => reclaim(db, removed))
    },
  }
}
