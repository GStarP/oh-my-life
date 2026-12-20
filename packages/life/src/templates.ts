import { rows, run, type Access } from './db'
import { nowAtEight } from './time'

export const icons = [
  'utensils', 'circle-dollar-sign', 'book-open', 'chess-pawn', 'heart-pulse', 'aperture', 'package', 'library', 'wallet', 'shopping-bag',
  'film', 'music', 'gamepad-2', 'map-pin', 'star', 'dumbbell', 'plane', 'house', 'camera', 'coffee',
  'cup-soda', 'car', 'train-front', 'bus', 'bike', 'fuel', 'shirt', 'smartphone', 'zap', 'tv',
  'ticket', 'trending-up', 'banknote', 'receipt', 'credit-card', 'pill', 'graduation-cap', 'gift', 'paw-print', 'sparkles',
] as const
export type Icon = typeof icons[number]
export type Field = { name: string } & (
  { kind: 'text' | 'number' | 'boolean' } | { kind: 'option', options: string[] }
)
export interface Template {
  type: string
  icon: Icon
  fields: Field[]
  created_at: string
}
export type TemplateRow = Omit<Template, 'fields'> & { fields: string }

export function parseTemplate(row: TemplateRow): Template {
  return { ...row, fields: JSON.parse(row.fields) }
}

type Input = Omit<Template, 'created_at'> & { mode: 'create' | 'edit' }
export type Attributes = Record<string, string | number | boolean>

function unique(name: string, seen: Set<string>) {
  const key = name.trim()
  if (!key || seen.has(key)) throw Error('属性名为空或重复')
  seen.add(key)
  return key
}

function fields(input: Field[]) {
  const seen = new Set<string>()
  return input.map(field => {
    const name = unique(field.name, seen)
    const { kind } = field
    if (kind === 'option') {
      const options = field.options.map(v => v.trim()).filter(Boolean)
      if (new Set(options).size !== options.length) throw Error('选项重复')
      return { name, kind, options }
    }
    if (!['text','number','boolean'].includes(kind) || 'options' in field) throw Error('无效属性类型')
    return { name, kind }
  })
}

export function attributes(input: Record<string, Attributes[string] | null>) {
  const seen = new Set<string>()
  const result: Attributes = Object.create(null)
  for (const [raw, value] of Object.entries(input)) {
    const name = unique(raw, seen)
    if (value === null || (typeof value === 'string' && !value.trim())) continue
    const actual = typeof value
    if (actual !== 'string' && actual !== 'boolean' && !Number.isFinite(value))
      throw Error('属性值类型错误 ' + name)
    result[name] = value
  }
  return result
}

// New records pre-fill from the chosen template; existing records keep their own attributes
// and attach option suggestions when a string attribute matches a template option field.
export function editFields(values: Attributes | undefined, template?: Template): Array<Field & { value: Attributes[string] | null }> {
  if (!values) {
    return (template?.fields ?? []).map(field => ({
      ...field, value: field.kind === 'boolean' ? false : null,
    }))
  }
  return Object.entries(values).map(([name, value]) => {
    const preset = template?.fields.find(f => f.name === name && f.kind === 'option')
    if (typeof value === 'string' && preset?.kind === 'option') return { ...preset, value }
    const kind = typeof value === 'string' ? 'text' : typeof value === 'number' ? 'number' : 'boolean'
    return { name, kind, value } as Field & { value: Attributes[string] | null }
  })
}

export function templates(api: Access) {
  return {
    list: () => api.read(async db => {
      const list = await rows<TemplateRow>(
        db, 'SELECT * FROM record_templates ORDER BY created_at, type')
      return list.map(parseTemplate)
    }),
    save: (input: Input) => api.write('records.templates', async db => {
      const type = input.type.trim()
      if (!type || !icons.includes(input.icon)) throw Error('无效模板名称或图标')
      const json = JSON.stringify(fields(input.fields))
      const [old] = await rows<{ fields: string, icon: string }>(db,
        'SELECT fields, icon FROM record_templates WHERE type=?', [type])
      if (input.mode === 'create') {
        if (old) throw Error('模板已存在')
        await run(db, 'INSERT INTO record_templates(type,icon,fields,created_at) VALUES(?,?,?,?)',
          [type, input.icon, json, nowAtEight()])
      } else {
        if (!old) throw Error('模板不存在')
        if (old.icon !== input.icon || old.fields !== json)
          await run(db, 'UPDATE record_templates SET fields=?, icon=? WHERE type=?', [json, input.icon, type])
      }
    }),
    delete: (type: string) => api.write('records.templates', async db => {
      await run(db, 'DELETE FROM record_templates WHERE type=?', [type])
    }),
  }
}
