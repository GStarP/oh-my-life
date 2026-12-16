import { digest, s3 } from 'sqlite-sync/s3'
import { images } from '../src/images'
import { createLife, deadline, editFields, verifyBucket, type Config } from '../src'

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw Error('Expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual))
}

async function fails(task: Promise<unknown>, part: string) {
  try { await task } catch (error) {
    if (String(error).includes(part)) return
    throw error
  }
  throw Error('Expected ' + part)
}

// Calendar days use the device timezone. Timed reminders use an exact 72-hour window.
export async function local() {
  const now = new Date(2026, 11, 15, 12)
  for (const [date, text] of [
    ['14', '过期'], ['15', '今天'], ['16', '明天'], ['18', '3天内'], ['19', '12月19日'],
    ['15 12:00', '过期'], ['15 12:01', '12:01'],
  ]) equal(deadline('2026-12-' + date, now)?.text, text)
  equal(deadline('2026-12-18 12:00', now)?.level, 'soon')
  equal(deadline('2026-12-18 12:01', now)?.level, 'later')

  // Only successful mutations notify. Check persisted order across group changes.
  const life = createLife({ local_dir: 'offline', bucket: null })
  const events: string[] = []
  const stop = life.subscribe(change => events.push(change))
  const t = life.todos
  const a = await t.create({ title: ' A ' })
  const b = await t.create({ title: 'B' })
  const c = await t.create({ title: 'C' })
  await t.update(a, { title: 'A' })
  await fails(t.update(a, { due_at: '2025-02-29' }), '无效')
  await fails(t.update(b, { importance: 1.5 }), '整数')
  equal(events, ['todos', 'todos', 'todos'])
  await t.move(b, { id: a, side: 'before' })
  equal(events.length, 4)
  await t.move(c, 'highest')
  await t.move(a, { id: c, side: 'after' })
  equal((await t.list()).map(v => [v.id, v.importance, v.sort_order]), [[c,1,0],[a,1,1],[b,0,0]])
  await t.update(a, { due_at: '2028-02-29 00:00', completed: true })
  await t.update(b, { completed: true })
  await fails(t.move(a, 'highest'), '未完成')
  equal((await t.list()).map(v => v.id), [c,b,a])
  equal((await t.list())[2].deadline, null)
  await t.update(a, { completed: false })
  equal((await t.list())[1].due_at, '2028-02-29')
  stop()
  const count = events.length
  await t.delete(b)
  equal(events.length, count)
  await fails(life.check(), 'not configured')
}

// Reopening must not run the initialization SQL again.
export async function reopen(config: Config) {
  const life = createLife({ local_dir: 'offline', bucket: null })
  equal((await life.todos.list()).map(t => t.title), ['C','A'])
}

const occurred_at = '2026-12-15 12:00:00'

function webp(color: string) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = color
  ctx.fillRect(0,0,300,150)
  return { base64: canvas.toDataURL('image/webp', 0.8).split(',')[1] }
}

// Template changes preserve historical rows. Verify same-second pagination and image sharing.
export async function records() {
  const life = createLife({ local_dir: 'offline', bucket: null })
  const r = life.records
  const events: string[] = []
  life.subscribe(change => events.push(change))
  const template = { mode: 'create' as const, type: 'Äbc', icon: 'dumbbell' as const, fields: [
    { name: '距离', kind: 'number' as const }, { name: '下雨', kind: 'boolean' as const },
    { name: '地点', kind: 'option' as const, options: [' 公园 ', ''] },
  ] }
  await r.templates.save(template)
  await fails(r.templates.save(template), '已存在')
  await fails(r.templates.save({ ...template, mode:'edit', fields: [template.fields[0], template.fields[0]] }), '重复')
  equal(events, ['records.templates'])
  const image = webp('red')
  const attrs = { 距离:0, 下雨:false, 地点:'河边', 空:'' }
  const id = await r.save({ occurred_at, type:'Äbc', attributes: attrs, images: [image, webp('blue')] })
  const [row] = (await r.list()).items
  equal(row.attributes, { 距离:0, 下雨:false, 地点:'河边' })
  await r.save(row)
  equal(events, ['records.templates','records'])
  await r.save({ ...row, type:'其他' })
  await r.save(row)
  await fails(r.save({ ...row, occurred_at:'2026-02-29 00:00:00' }), '无效')
  await fails(r.save({ ...row, attributes: { x:0,' x ':false } }), '重复')
  await fails(r.save({ occurred_at, images:[{ base64: 'YQ==' }] }), 'WebP')
  await r.templates.save({ ...template, mode: 'edit', fields: [
    { name: '地点', kind: 'option', options: ['湖边'] }, { name: '新字段', kind: 'boolean' },
  ] })
  const latest = (await r.templates.list())[0]
  equal(editFields(undefined, latest).map(f => [f.name, f.kind, f.value]),
    [['地点','option',null],['新字段','boolean',false]])
  equal(editFields(row.attributes, latest).map(f => [f.name, f.kind, f.value, f.kind === 'option' ? f.options : null]),
    [['距离','number',0,null],['下雨','boolean',false,null],['地点','option','河边',['湖边']]])
  await r.templates.delete('Äbc')
  await fails(r.templates.save({ ...template, mode:'edit' }), '不存在')
  equal((await r.list()).items[0], row)
  const other = await r.save({ occurred_at, type:'äBC', images:[image] })
  await r.save({ ...row, images: row.images.slice().reverse() })
  equal((await r.list()).items[1].images, row.images.slice().reverse())
  await r.delete(id)
  equal(await r.images.get(row.images[0]), image.base64)
  await fails(r.save(row), '记录不存在')
  await r.delete(other)
  await fails(r.images.get(row.images[0]), '')
  for (let i=0; i<52; i++) await r.save({ occurred_at, type:i%2 ? 'Äbc' : 'äBC' })
  await r.save({ occurred_at, type:'other' })
  const first = await r.list({ type:' ÄBC ' })
  const second = await r.list({ type:'äbc', cursor:first.next })
  equal([first.items.length, second.items.length, second.next], [50,2,undefined])
  equal(new Set([...first.items,...second.items].map(t => t.id)).size,52)
  // Verify monthly counts, month jump and upward pagination across months.
  await r.save({ occurred_at: '2025-08-10 09:00:00', type: 'Äbc', name: 'old-aug' })
  await r.save({ occurred_at: '2025-12-31 23:59:59', type: 'Äbc', name: 'old-dec' })
  equal(await r.months({ type: 'äbc' }), [
    { month: '2026-12', count: 52 },
    { month: '2025-12', count: 1 },
    { month: '2025-08', count: 1 },
  ])
  await fails(r.list({ month: '2025-13' }), '无效月份')
  await fails(r.list({ direction: 'newer' }), '缺少分页游标')
  const decJump = await r.list({ type: 'äbc', month: '2025-12' })
  equal(decJump.items.map(item => item.name), ['old-dec', 'old-aug'])
  const newerPage = await r.list({ type: 'äbc', cursor: decJump.items[0], direction: 'newer', limit: 20 })
  equal(newerPage.items.length, 20)
  equal(Boolean(newerPage.prev), true)
  equal(newerPage.items[0].id > newerPage.items[19].id, true)
  const newerRest = await r.list({ type: 'äbc', cursor: newerPage.prev, direction: 'newer', limit: 50 })
  equal([newerRest.items.length, newerRest.prev], [32, undefined])
  // Verify reset clears local DB, images and baseline and emits database notification.
  const resettable = createLife({ local_dir: 'reset_local', bucket: null })
  let resetEvents = 0
  resettable.subscribe(c => { if (c === 'database') resetEvents++ })
  await resettable.todos.create({ title: 'before reset' })
  const rid = await resettable.records.save({ occurred_at, images: [webp('teal')] })
  const rhash = (await resettable.records.list()).items.find(item => item.id === rid)!.images[0]
  await resettable.reset(null)
  equal(resetEvents, 1)
  equal((await resettable.todos.list()).length, 0)
  equal((await resettable.records.list()).items.length, 0)
  await fails(resettable.records.images.get(rhash), '')
  await resettable.reset(null)
}

// Exchange actual WebP bytes between two replicas, cancel a conflict, then choose each side.
export async function exchange(config: Config) {
  const a = createLife(config)
  const b = createLife({ ...config, local_dir: 'right' })
  const events: string[] = []
  b.subscribe(change => events.push(change))
  const image = webp('orange')
  const id = await a.records.save({ occurred_at, images:[image] })
  const phases: string[] = []
  equal(await a.sync({ onProgress: p => phases.push(p.stage) }), 'upload')
  equal(phases, ['check','list','uploadImages','upload'])
  equal(await b.sync(), 'download')
  equal(events, ['database'])
  const [record] = (await b.records.list()).items
  equal(await b.records.images.get(record.images[0]), image.base64)
  await a.todos.create({ title: 'A' })
  await b.todos.create({ title: 'B' })
  await a.sync()
  equal(await b.check(), 'conflict')
  equal(await b.sync({ onConflict: async () => {
    await fails(b.todos.create({ title:'blocked' }), '正在同步')
    await fails(b.sync(), '正在同步')
    return 'cancel' as const
  }}), 'cancel')
  equal((await b.todos.list())[0].title, 'B')
  equal(await b.sync({ onConflict: () => 'download' }), 'download')
  equal((await b.todos.list())[0].title, 'A')
  await b.todos.create({ title: 'second' })
  await a.records.delete(id)
  await a.sync()
  equal(await b.sync({ onConflict: () => 'upload' }), 'upload')
  await a.sync()
  equal(await a.records.images.get(record.images[0]), image.base64)
  await b.records.delete(id)
  phases.length = 0
  await b.sync({ onProgress: p => phases.push(p.stage) })
  equal(phases, ['check','list','upload','cleanup'])
  await a.sync()
  await fails(a.records.images.get(record.images[0]), '')
  equal(await b.sync(), 'synced')
}

// Simulate a corrupt download, edits before resuming, and missing sources on each side.
export async function recovery(config: Config) {
  const a = createLife(config)
  const b = createLife({ ...config, local_dir: 'right' })
  const colors = [webp('purple'), webp('lime')]
  const hashes = await Promise.all(colors.map(c => digest(c.base64)))
  const [extra, original] = hashes[0] < hashes[1] ? colors : colors.reverse()
  const key = (hash: string) => s3({ ...config.bucket!, url: config.bucket!.url + '/' + config.prefix + 'images/' + hash })
  const local = images(config.local_dir)
  await a.records.save({ occurred_at, images:[extra, original] })
  const [one, two] = (await a.records.list()).items[0].images
  await local.remove(one)
  await fails(a.sync(), '本地缺少')
  equal(await b.check(), 'synced')
  await local.put(one, extra.base64)
  await a.sync()
  const put = (hash: string, data: string) => key(hash)('PUT', { 'content-type': 'image/webp' }, data)
  const orphan = await digest(webp('brown').base64)
  equal((await put(orphan, webp('brown').base64)).status, 200)
  await key(two)('DELETE')
  await fails(b.sync(), '云端缺少')
  equal((await b.records.list()).items.length, 1)
  equal((await key(orphan)('HEAD')).status, 200)
  await put(two, extra.base64)
  await fails(b.sync(), '仍有 1 张图片')
  equal(await b.records.images.get(one), extra.base64)
  equal(await b.check(), 'synced')
  equal((await key(orphan)('HEAD')).status, 200)
  await put(two, original.base64)
  await b.todos.create({ title:'before resuming' })
  const phases: string[] = []
  equal(await b.sync({ onProgress:p => phases.push(p.stage) }), 'upload')
  equal(phases, ['check','list','downloadImages','upload','cleanup'])
  equal(await b.records.images.get(two), original.base64)
  equal((await key(orphan)('GET')).status, 404)
  // Cleanup after a database-only check must still run on the next manual sync.
  await put(orphan, webp('brown').base64)
  await b.check()
  equal((await key(orphan)('HEAD')).status, 200)
  await fails(b.sync({ onProgress: p => {
    if (p.stage === 'cleanup') throw Error('中断清理')
  }}), '中断清理')
  equal(await b.sync(), 'synced')
  equal((await key(orphan)('GET')).status, 404)
  // Verify read-only bucket verification, credential rotation keeping baseline, and source reset.
  await verifyBucket(config.bucket!, config.prefix)
  await fails(verifyBucket({ ...config.bucket!, secretAccessKey: 'invalid-secret' }, config.prefix), 'HTTP 403')
  await b.configure(config.bucket!)
  equal(await b.check(), 'synced')
  await b.reset(config.bucket!)
  equal((await b.todos.list()).length, 0)
  equal(await b.check(), 'conflict')
}
