import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { crc32, deflateSync } from 'node:zlib'
import { chromium } from 'playwright'

const device = process.env.ANDROID_SERIAL
if (!/^emulator-\d+$/.test(device)) throw Error('请指定 ANDROID_SERIAL 模拟器序列号')
const id = 'app.ohmylife.android.uitest'
const adb = (...args) => execFileSync('adb', ['-s', device, ...args], { encoding: 'utf8' }).trim()
const shell = (...args) => adb('shell', ...args.map(String))
const back = () => shell('input', 'keyevent', 'BACK')
const runAs = (...args) => shell('run-as', id, ...args)
const savedImageFiles = () => {
  const out = shell(`run-as ${id} sh -c 'ls files/life/images 2>/dev/null || true'`)
  return out ? out.split(/\s+/).filter(Boolean).sort() : []
}

function makePng(width, height, rgb) {
  const chunk = (name, body) => {
    const size = Buffer.alloc(4), type = Buffer.from(name), checksum = Buffer.alloc(4)
    size.writeUInt32BE(body.length)
    checksum.writeUInt32BE(crc32(Buffer.concat([type, body])))
    return Buffer.concat([size, type, body, checksum])
  }
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = y * (width * 3 + 1) + 1 + x * 3
    rows[offset] = rgb[0]; rows[offset + 1] = rgb[1]; rows[offset + 2] = rgb[2]
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ])
}

function seedGalleryPhotos() {
  const dir = mkdtempSync(join(tmpdir(), 'oml-ui-photos-'))
  const specs = [
    ['oml-ui-wide.png', 800, 400, [220, 60, 60]],
    ['oml-ui-tall.png', 400, 800, [40, 90, 220]],
  ]
  const remotePaths = []
  shell('mkdir', '-p', '/sdcard/Pictures')
  for (const [name, w, h, rgb] of specs) {
    const local = join(dir, name)
    const remote = '/sdcard/Pictures/' + name
    writeFileSync(local, makePng(w, h, rgb))
    adb('push', local, remote)
    shell('am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', 'file://' + remote)
    remotePaths.push(remote)
  }
  for (let i = 0; i < 40; i++) {
    const q = shell('content', 'query', '--uri', 'content://media/external/images/media', '--projection', '_id:_display_name')
    if (specs.every(([name]) => q.includes(name))) break
    if (i === 39) throw Error('测试图片未进入系统媒体库')
    execFileSync('sleep', ['0.25'])
  }
  return () => {
    for (const p of remotePaths) shell('rm', '-f', p)
    shell('rm', '-f', '/sdcard/oml-picker.xml')
    rmSync(dir, { recursive: true, force: true })
  }
}

const xmlNodes = xml => [...xml.matchAll(/<node\s+([^>]+)/g)]
  .map(m => Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(a => [a[1], a[2]])))

function tapNode(node) {
  const [l, t, r, b] = node.bounds.match(/\d+/g).map(Number)
  shell('input', 'tap', Math.floor((l + r) / 2), Math.floor((t + b) / 2))
}

async function pickFromGallery(page, index = 0) {
  await page.getByLabel('添加图片', { exact: true }).filter({ visible: true }).click()
  let picked = false
  for (let i = 0; i < 25; i++) {
    shell('uiautomator', 'dump', '/sdcard/oml-picker.xml')
    const items = xmlNodes(shell('cat', '/sdcard/oml-picker.xml'))
    if (!picked) {
      const byDesc = items.filter(n => /^Photo taken|^Photo,/.test(n['content-desc'] ?? '') && n.bounds && n.bounds !== '[0,0][0,0]')
      const thumbs = byDesc.length ? byDesc : items.filter(n => /icon_thumbnail|thumbnail/.test(n['resource-id'] ?? '') && n.bounds && n.bounds !== '[0,0][0,0]')
      const target = thumbs[index] ?? thumbs[0]
      if (target) { tapNode(target); picked = true; await wait(250); continue }
    } else {
      const confirm = items.find(n => n.enabled === 'true' && /^(Add|Select|Done|添加|完成|选择)(\s|\(|$)/.test(n.text ?? ''))
      if (confirm) {
        tapNode(confirm)
        for (let j = 0; j < 40; j++) {
          if (shell('dumpsys', 'activity', 'activities').includes(`${id}/app.ohmylife.android.MainActivity`)
            && /topResumedActivity=.*app\.ohmylife\.android\.uitest/.test(shell('dumpsys', 'activity', 'activities'))) {
            await wait(300)
            return
          }
          await wait(100)
        }
        throw Error('系统选图器未返回应用')
      }
    }
    await wait(200)
  }
  throw Error('无法在系统选图器中选择测试照片')
}

const only = process.argv[2]
adb('install', '-r', 'android/app/build/uiTest/outputs/apk/debug/app-debug.apk')
assert.equal(shell('pm', 'clear', id), 'Success')

async function session(test) {
  shell('am', 'start', '-W', '-n', id + '/app.ohmylife.android.MainActivity')
  const pid = shell('pidof', id)
  const port = adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid)
  const host = 'http://127.0.0.1:' + port
  let browser
  try {
    for (let i = 0; i < 30 && !browser; i++) {
      browser = await chromium.connectOverCDP(host, { noDefaults: true, timeout: 1000 }).catch(() => null)
      if (!browser) await wait(200)
    }
    assert(browser, 'WebView 未启动')
    const page = browser.contexts()[0].pages()[0]
    page.setDefaultTimeout(5000)
    await page.getByLabel('子应用').waitFor()
    const [{ description }] = await fetch(host + '/json').then(r => r.json())
    const { screenX, screenY } = JSON.parse(description)
    const ratio = await page.evaluate(() => devicePixelRatio)
    async function point(el, x = .5, y = .5) {
      const box = await el.boundingBox()
      return [Math.round(screenX + (box.x + box.width * x) * ratio), Math.round(screenY + (box.y + box.height * y) * ratio)]
    }
    await test(page, point)
    assert.equal(await page.getByRole('alert').count(), 0)
  } finally {
    await browser?.close()
    adb('forward', '--remove', 'tcp:' + port)
  }
}

if (!only) {
await session(async (page, point) => {
  const text = name => name.startsWith('Lv.') || name === '已完成' ? page.locator('.group-title').filter({ hasText: name }) : page.getByText(name, { exact: true })
  const label = name => page.getByLabel(name, { exact: true }).filter({ visible: true })
  const quick = label('添加待办')
  const titles = () => page.locator('.title').allTextContents()
  async function add(value) {
    await quick.fill(value)
    await quick.press('Enter')
    await text(value.trim()).waitFor()
  }
  await text('暂无待办').waitFor()
  const todoEmptyY = (await text('暂无待办').boundingBox()).y
  await text('记录').click()
  await text('暂无记录').waitFor()
  const recordEmptyY = (await text('暂无记录').boundingBox()).y
  assert.ok(Math.abs(todoEmptyY - recordEmptyY) <= 1, `空态纵坐标不一致: todo=${todoEmptyY}, record=${recordEmptyY}`)
  await text('待办').click()
  await text('暂无待办').waitFor()
  await quick.fill('无按钮校验')
  assert.equal(await page.getByLabel('提交待办').count(), 0)
  await quick.fill('')
  await add('  取快递  ')
  await add('看展')
  await add('去超市')
  assert.deepEqual(await titles(), ['取快递', '看展', '去超市'])
  await text('看展').click()
  await label('标题').fill('周末看展')
  await label('备注').fill('带学生证')
  await label('重要度').fill('2')
  async function pickDate(ymd) {
    const [y, m, d] = ymd.split('-').map(Number)
    await label('截止日期').click()
    await label('选择年份').getByRole('option', { name: `${y}年`, exact: true }).click()
    await label('选择月份').getByRole('option', { name: `${m}月`, exact: true }).click()
    await label('选择日期').getByRole('option', { name: `${d}日`, exact: true }).click()
    await text('确定').click()
  }
  async function pickTime(hm) {
    const [h, m] = hm.split(':')
    await label('截止时间').click()
    await label('选择小时').getByRole('option', { name: h, exact: true }).click()
    await label('选择分钟').getByRole('option', { name: m, exact: true }).click()
    await text('确定').click()
  }
  await pickDate('2032-08-15')
  await pickTime('15:30')
  await text('保存').click()
  await text('8月15日 15:30').waitFor()
  assert.equal((await titles())[0], '周末看展')
  const title = await text('周末看展').boundingBox()
  const note = await label('有备注').boundingBox()
  assert.ok(Math.abs(note.x - title.x - title.width) <= 10)
  await text('周末看展').click()
  assert.equal(await label('备注').inputValue(), '带学生证')
  const date = label('截止日期')
  const time = label('截止时间')
  const [dateBox, timeBox] = await Promise.all([date.boundingBox(), time.boundingBox()])
  assert.ok(Math.abs(dateBox.y - timeBox.y) < 2)
  await label('清除截止时间').click()
  await time.waitFor({ state: 'hidden' })
  assert.equal(await date.textContent(), '选择日期')
  const after = days => page.evaluate(n => {
    const d = new Date()
    d.setDate(d.getDate() + n)
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(v => String(v).padStart(2, '0')).join('-')
  }, days)
  for (const n of [2, 3]) {
    await pickDate(await after(n))
    await text('保存').click()
    await text(n + '天内').waitFor()
    await text('周末看展').click()
  }
  await label('标题').fill('不保存修改')
  back()
  await label('标题').waitFor({ state: 'hidden' })
  assert.equal((await titles())[0], '周末看展')
  console.log('编辑、截止、系统返回通过')

  async function drag(title, to, x, y) {
    const start = await point(text(title))
    const end = await point(to, x, y)
    shell('input', 'touchscreen', 'draganddrop', ...start, ...end, 500)
    await wait(400)
    assert.equal(await label('标题').count(), 0)
  }
  await drag('去超市', text('取快递'), .5, .1)
  assert.deepEqual(await titles(), ['周末看展', '去超市', '取快递'])
  await drag('取快递', text('周末看展'), .5, .9)
  assert.deepEqual(await titles(), ['周末看展', '取快递', '去超市'])
  for (const [x, title, level] of [[.06, '去超市', 3], [.5, '取快递', 4], [.94, '周末看展', 5]]) {
    await drag(title, page.locator('.bar:visible'), x, .5)
    await text('Lv.' + level).waitFor()
    assert.equal((await titles())[0], title)
  }
  console.log('同组、跨组、顶栏三处拖放通过')

  await label('去超市').click()
  await text('已完成').click()
  await label('去超市').click()
  await text('Lv.3').waitFor()
  await text('取快递').click()
  await text('删除待办').click()
  await text('取消').click()
  await text('删除待办').click()
  await text('删除').click()
  await label('取快递').waitFor({ state: 'hidden' })
  await text('Lv.5').click()
  await text('周末看展').waitFor({ state: 'hidden' })
  assert.equal(await label('同步，未配置').innerText(), '未配置')
  const bounds = () => Promise.all([label('设置'), label('同步，未配置')].map(el => el.boundingBox()))
  const before = await bounds()
  await text('记录').click()
  assert.deepEqual(await bounds(), before)
  await text('待办').click()
  assert.equal(await text('周末看展').isVisible(), false)
  await text('Lv.5').click()
  console.log('完成、删除、导航通过')

  for (let i = 0; i < 18; i++) await add('列表项 ' + i)
  await quick.blur()
  shell('input', 'swipe', ...await point(text('列表项 3')), ...await point(text('周末看展')), 180)
  await wait(400)
  assert(await page.locator('.scroll:visible').evaluate(el => el.scrollTop > 0))
  assert.equal(await label('标题').count(), 0)
  await label('设置').click()
  await text('深色模式').click()
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
  back()
  await quick.waitFor()
})

shell('input', 'keyevent', 'HOME')
await wait(1200)
shell('am', 'force-stop', id)
await session(async page => {
  await page.getByText('周末看展', { exact: true }).waitFor()
  assert(await page.evaluate(() => document.documentElement.classList.contains('dark')))
  assert.equal(await page.locator('.title').count(), 20)
  console.log('滑动、深色模式及重启通过')
})

await session(async page => {
  const text = name => page.getByText(name, { exact: true }).filter({ visible: true })
  const label = name => page.getByLabel(name, { exact: true }).filter({ visible: true })
  const click = name => text(name).click()
  await click('记录')
  await text('暂无记录').waitFor()
  await label('新建记录').click()
  await click('自由')
  await label('发生时间').fill('2025-01-02T12:30')
  await label('类型').fill(' Walk ')
  await label('名称').fill('公园散步')
  await label('描述').fill('傍晚\n晴')
  await label('添加属性').click()
  await click('数值')
  await label('属性名').fill('公里')
  await label('属性值').fill('0')
  await label('添加属性').click()
  await click('布尔')
  await label('属性名').last().fill('下雨')
  await click('保存')
  await text('2025年1月2日').waitFor()
  await text('公里 0').waitFor()
  await text('下雨 否').waitFor()
  async function filter(v) {
    await label('筛选类型').fill(v)
    await label('筛选类型').press('Enter')
  }
  await filter('wal')
  await text('没有匹配的记录').waitFor()
  await filter(' walk ')
  await click('公园散步')
  assert.equal(await label('发生时间').inputValue(), '2025-01-02T12:30')
  await label('名称').fill('河畔散步')
  await label('移除属性').last().click()
  await click('取消')
  await click('保存')
  await text('河畔散步').waitFor()
  await text('下雨 否').waitFor()
  await filter('')
  console.log('自由录入、属性、精确筛选与编辑通过')
  await label('设置').click()
  await click('类型模板')
  await click('添加')
  await label('类型').fill('运动')
  await label('选择图标').click()
  await label('dumbbell').click()
  await label('添加属性').click()
  await click('选项')
  await label('属性名').fill('项目')
  await label('建议值').fill('慢跑')
  await label('建议值').press('Enter')
  await label('建议值').fill('游泳')
  await label('建议值').press('Enter')
  await click('保存')
  await text('运动').waitFor()
  await label('返回').click()
  await label('返回').click()
  await label('新建记录').click()
  await click('运动')
  assert.equal(await label('类型').evaluate(el => el.readOnly), false)
  await label('属性值').click()
  await click('慢跑')
  await click('保存')
  await text('项目 慢跑').waitFor()
  await click('河畔散步')
  await click('删除记录')
  await click('删除')
  await text('河畔散步').waitFor({ state: 'hidden' })
  await label('设置').click()
  await click('类型模板')
  await click('运动')
  await label('建议值').fill('徒步')
  await label('建议值').press('Enter')
  await click('保存')
  await label('建议值').waitFor({ state: 'hidden' })
  await label('返回').click()
  await label('返回').click()
  await click('项目 慢跑')
  assert.equal(await label('属性值').textContent(), '慢跑')
  await label('属性值').click()
  await click('徒步')
  await click('保存')
  await text('项目 徒步').waitFor()
  console.log('类型模板、选项更新、保留原值与删除通过')
})
}

// 本地图片（分批多选、预览缩放、放弃编辑、重启离线查看、共享引用、移除确认、回收、失败重试、52条同秒跨页分页）
const cleanupGallery = seedGalleryPhotos()
let savedHashes = []
try {
  if (!only) {
  await session(async (page, point) => {
    const text = name => page.getByText(name, { exact: true }).filter({ visible: true })
    const label = name => page.getByLabel(name, { exact: true }).filter({ visible: true })
    const click = name => text(name).click()
    await click('记录')

    // 1. 分批多选、草稿预览缩放至8倍与系统返回、放弃编辑不留正式文件
    await label('新建记录').click()
    await click('自由')
    await label('名称').fill('取消草稿')
    await pickFromGallery(page, 0)
    await page.getByRole('dialog').getByLabel('查看记录图片').first().waitFor()
    await pickFromGallery(page, 1)
    assert.equal(await page.getByRole('dialog').getByLabel('查看记录图片').count(), 2)
    await page.getByRole('dialog').getByLabel('查看记录图片').first().click()
    const fullImg = page.getByAltText('记录图片大图')
    await fullImg.waitFor()
    await page.waitForFunction(() => {
      const img = document.querySelector('img[alt="记录图片大图"]')
      return img && img.complete && img.naturalWidth > 0
    })
    // 通过 wheel 模拟连续放大验证上限 8 倍，以及放大后平移生效
    const canvas = fullImg.locator('..')
    const cbox = await canvas.boundingBox()
    const cx = cbox.x + cbox.width / 2, cy = cbox.y + cbox.height / 2
    await page.mouse.move(cx, cy)
    for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -400)
    const parseTransform = el => {
      const s = /scale\(([^)]+)\)/.exec(el.style.transform)
      const t = /translate\(([^,]+)px,\s*([^)]+)px\)/.exec(el.style.transform)
      return { scale: s ? Number(s[1]) : 1, x: t ? Number(t[1]) : 0, y: t ? Number(t[2]) : 0 }
    }
    const zoomed = await canvas.evaluate(parseTransform)
    assert.ok(zoomed.scale >= 7.9 && zoomed.scale <= 8.01, `预期缩放到 8 倍，实际 ${zoomed.scale}`)
    await page.mouse.down()
    await page.mouse.move(cx + 80, cy + 40, { steps: 5 })
    await page.mouse.up()
    const panned = await canvas.evaluate(parseTransform)
    assert.ok(Math.abs(panned.x - zoomed.x) > 5 || Math.abs(panned.y - zoomed.y) > 5, '放大后平移未生效')
    // 返回键优先关闭预览，不关闭编辑抽屉
    back()
    await fullImg.waitFor({ state: 'hidden' })
    assert.equal(await label('名称').inputValue(), '取消草稿')
    // 再次返回放弃编辑，不留下正式图片文件
    back()
    await label('名称').waitFor({ state: 'hidden' })
    assert.deepEqual(savedImageFiles(), [])

    // 2. 写入失败保留草稿供重试，修正后保存两张图
    await label('新建记录').click()
    await click('自由')
    await label('发生时间').fill('2025-02-01T10:00')
    await label('类型').fill('摄影')
    await label('名称').fill('带图记录一')
    await pickFromGallery(page, 0)
    await pickFromGallery(page, 1)
    const draftImgs = page.getByRole('dialog').locator('img[alt="记录图片"]')
    await page.waitForFunction(() => {
      const list = [...document.querySelectorAll('[role="dialog"] img[alt="记录图片"]')]
      return list.length === 2 && list.every(i => i.complete && i.naturalWidth > 0)
    })
    const draftOrder = await draftImgs.evaluateAll(list => list.map(i => i.naturalWidth > i.naturalHeight ? 'wide' : 'tall'))
    assert.notEqual(draftOrder[0], draftOrder[1])
    await label('添加属性').click()
    await click('文本')
    await click('保存')
    await page.getByRole('alert').filter({ hasText: '属性名不能为空或重复' }).waitFor()
    assert.equal(await page.getByRole('dialog').getByLabel('查看记录图片').count(), 2)
    await label('移除属性').click()
    await click('移除')
    await click('保存')
    await text('带图记录一').waitFor()
    savedHashes = savedImageFiles()
    assert.equal(savedHashes.length, 2)

    // 3. 仅改文字保留原图顺序；创建第二条记录共享第一张图
    await click('带图记录一')
    await label('名称').fill('带图记录一改')
    await click('保存')
    await text('带图记录一改').waitFor()
    const cardImgs = page.locator('.image-strip img[alt="记录图片"]')
    await page.waitForFunction(() => {
      const list = [...document.querySelectorAll('.image-strip img[alt="记录图片"]')]
      return list.length === 2 && list.every(i => i.complete && i.naturalWidth > 0)
    })
    const savedOrder = await cardImgs.evaluateAll(list => list.map(i => i.naturalWidth > i.naturalHeight ? 'wide' : 'tall'))
    assert.deepEqual(savedOrder, draftOrder)

    await label('新建记录').click()
    await click('自由')
    await label('发生时间').fill('2025-02-01T10:05')
    await label('类型').fill('摄影')
    await label('名称').fill('共享图记录二')
    await pickFromGallery(page, 0)
    await click('保存')
    await text('共享图记录二').waitFor()
    assert.deepEqual(savedImageFiles(), savedHashes)
    console.log('分批多选、预览缩放、放弃编辑、失败重试与同图共享通过')
  })

  // 4. 强停重启后离线查看缩略图与大图、手势防误触、移除确认与共享回收
  shell('input', 'keyevent', 'HOME')
  await wait(1000)
  shell('am', 'force-stop', id)
  await session(async (page, point) => {
    const text = name => page.getByText(name, { exact: true }).filter({ visible: true })
    const label = name => page.getByLabel(name, { exact: true }).filter({ visible: true })
    const click = name => text(name).click()
    await click('记录')
    await text('共享图记录二').waitFor()
    await page.waitForFunction(() => {
      const list = [...document.querySelectorAll('.image-strip img[alt="记录图片"]')]
      return list.length === 3 && list.every(i => i.complete && i.naturalWidth > 0)
    })
    // 点缩略图只预览，不打开卡片编辑
    await page.getByLabel('查看记录图片').first().click()
    const fullImg = page.getByAltText('记录图片大图')
    await fullImg.waitFor()
    await page.waitForFunction(() => {
      const img = document.querySelector('img[alt="记录图片大图"]')
      return img && img.complete && img.naturalWidth > 0
    })
    assert.equal(await label('名称').count(), 0)
    back()
    await fullImg.waitFor({ state: 'hidden' })
    // 在缩略图上轻滑不误开预览或编辑
    const thumb = page.getByLabel('查看记录图片').first()
    shell('input', 'swipe', ...await point(thumb, .8, .5), ...await point(thumb, .1, .5), 160)
    await wait(300)
    assert.equal(await fullImg.count(), 0)
    assert.equal(await label('名称').count(), 0)

    // 移除记录一中的共享图：先取消再确认；共享文件仍保留
    await click('带图记录一改')
    await label('移除图片').first().click()
    await click('取消')
    await page.getByRole('alertdialog').waitFor({ state: 'hidden' })
    assert.equal(await label('移除图片').count(), 2)
    await label('移除图片').first().click()
    await click('移除')
    await click('保存')
    await label('名称').waitFor({ state: 'hidden' })
    assert.deepEqual(savedImageFiles(), savedHashes)

    // 删除记录二：失去最后引用的共享图被回收，另一张原图保留
    await click('共享图记录二')
    await click('删除记录')
    await click('删除')
    await text('共享图记录二').waitFor({ state: 'hidden' })
    assert.equal(savedImageFiles().length, 1)
    console.log('重启离线查看、手势防误触、移除确认与共享回收通过')
  })

  // 5. 读取失败后点图重试恢复
  const [remainingHash] = savedImageFiles()
  runAs('mv', 'files/life/images/' + remainingHash, 'files/life/images/' + remainingHash + '.bak')
  shell('am', 'force-stop', id)
  await session(async page => {
    const text = name => page.getByText(name, { exact: true }).filter({ visible: true })
    const label = name => page.getByLabel(name, { exact: true }).filter({ visible: true })
    await text('记录').click()
    await label('重新读取图片').waitFor()
    runAs('mv', 'files/life/images/' + remainingHash + '.bak', 'files/life/images/' + remainingHash)
    await label('重新读取图片').click()
    await page.waitForFunction(() => {
      const img = document.querySelector('.image-strip img[alt="记录图片"]')
      return img && img.complete && img.naturalWidth > 0
    })
    console.log('图片读取失败与点图重试通过')
  })

  // 6. 52 条同秒记录跨页分页（首页与第二页均含带图记录）、顺序/重漏、筛选与切换子应用保留滚动位置
  await session(async page => {
    const text = name => page.getByText(name, { exact: true }).filter({ visible: true })
    const label = name => page.getByLabel(name, { exact: true }).filter({ visible: true })
    const click = name => text(name).click()
    await click('记录')
    // 首条（第 2 页末位，带图）走真实 UI 与相册选图
    await label('新建记录').click()
    await click('自由')
    await label('发生时间').fill('2024-06-01T12:00')
    await label('类型').fill('分页乙')
    await label('名称').fill('同秒记录-01')
    await pickFromGallery(page, 0)
    await click('保存')
    await label('名称').waitFor({ state: 'hidden' })
    // 中间 50 条同秒记录直接单次批量写入 SQLite（省去 ~2 分钟重复开关抽屉动画）
    await page.evaluate(async () => {
      const cap = window.Capacitor
      const { value } = await cap.nativePromise('Preferences', 'get', { key: 'sync:life' })
      const slot = value ? JSON.parse(value).active : 'a'
      const set = []
      for (let i = 2; i <= 51; i++) {
        set.push({
          statement: 'INSERT INTO records(occurred_at,type,name,description,attributes) VALUES(?,?,?,?,?)',
          values: ['2024-06-01 12:00:00', i % 2 === 0 ? '分页甲' : '分页乙', `同秒记录-${String(i).padStart(2, '0')}`, '', '{}'],
        })
      }
      await cap.nativePromise('CapacitorSQLite', 'executeSet', { database: 'life_' + slot, set, transaction: true })
    })
    // 第 52 条（第 1 页首位，带图）走真实 UI，同时触发列表刷新
    await label('新建记录').click()
    await click('自由')
    await label('发生时间').fill('2024-06-01T12:00')
    await label('类型').fill('分页甲')
    await label('名称').fill('同秒记录-52')
    await pickFromGallery(page, 0)
    await click('保存')
    await label('名称').waitFor({ state: 'hidden' })
    // 滚动加载全部页，校验同秒记录降序无重漏，首尾跨页图片均正常显示
    const scrollEl = page.locator('.scroll:visible')
    await text('同秒记录-52').waitFor()
    for (let k = 0; k < 8; k++) {
      await scrollEl.evaluate(el => { el.scrollTop = el.scrollHeight })
      await wait(250)
      if (await page.getByText('同秒记录-01', { exact: true }).count()) break
    }
    await text('同秒记录-01').waitFor()
    const loaded = await page.locator('.scroll:visible').evaluate(el =>
      [...el.querySelectorAll('p')].map(p => p.textContent).filter(t => /^同秒记录-\d\d$/.test(t)))
    const expected = Array.from({ length: 52 }, (_, idx) => `同秒记录-${String(52 - idx).padStart(2, '0')}`)
    assert.deepEqual(loaded, expected)
    // 验证第 2 页带图记录的缩略图加载成功
    await scrollEl.evaluate(el => { el.scrollTop = el.scrollHeight })
    await wait(300)
    const lastCardThumbLoaded = await page.locator('[role="button"]', { hasText: '同秒记录-01' })
      .locator('img[alt="记录图片"]').evaluate(img => img.complete && img.naturalWidth > 0)
    assert.equal(lastCardThumbLoaded, true)

    // 切换子应用保留滚动位置
    const posBefore = await scrollEl.evaluate(el => el.scrollTop)
    assert.ok(posBefore > 500)
    await click('待办')
    await label('添加待办').waitFor()
    await click('记录')
    const posAfter = await scrollEl.evaluate(el => el.scrollTop)
    assert.equal(posAfter, posBefore)

    // 类型筛选回到顶部并精确匹配 26 条
    await label('筛选类型').fill('分页甲')
    await label('筛选类型').press('Enter')
    await wait(250)
    assert.equal(await scrollEl.evaluate(el => el.scrollTop), 0)
    assert.equal(await page.getByText('同秒记录-52', { exact: true }).count(), 1)
    assert.equal(await page.getByText('同秒记录-51', { exact: true }).count(), 0)
    await label('筛选类型').fill('')
    await label('筛选类型').press('Enter')
    await wait(250)

    // 顶部日期栏、右侧月份抽屉、系统返回关闭、按月跳转与向上无缝滚动
    await label('选择月份').click()
    await text('选择月份').waitFor()
    back()
    await text('选择月份').waitFor({ state: 'hidden' })
    await label('选择月份').click()
    await text('选择月份').waitFor()
    const jun2024 = label('2024年6月')
    assert.ok((await jun2024.innerText()).includes('52条'))
    await jun2024.click()
    await text('选择月份').waitFor({ state: 'hidden' })
    await text('2024年6月1日').first().waitFor()
    await text('同秒记录-52').waitFor()
    const jumpTop = await scrollEl.evaluate(el => el.scrollTop)
    assert.ok(jumpTop > 0, `预期跳至历史月后保留上方缓冲以便上滑，实际 scrollTop=${jumpTop}`)
    await scrollEl.evaluate(el => { el.scrollTop = 0 })
    await wait(250)
    await text('带图记录一改').waitFor()
    console.log('52条同秒跨页带图分页、筛选、按月跳转与切换滚动位置保留通过')
  })
  }

  // 云端配置、备份排除、状态检查竞态、手动同步双向往返、冲突三选、PendingImages 与清理中断恢复
  {
    const pkgDump = shell('dumpsys', 'package', id)
    assert.ok(!pkgDump.includes('ALLOW_BACKUP'), 'AndroidManifest 应禁用 ALLOW_BACKUP')
    console.log('Android 系统备份排除检查通过')
  }

  // 在测试会话内用 Capacitor.nativePromise 内存 S3 替身模拟多桶对象存储与网络故障（零生产钩子）
  const installBucketMock = (page, initialState = {}) => page.evaluate(cfg => {
    const cap = window.Capacitor
    if (!window.__origNativePromise) window.__origNativePromise = cap.nativePromise.bind(cap)
    window.__httpLog = []
    window.__awakeLog = []
    window.__buckets = cfg.buckets ?? {
      'bucket-a': { todos: null, db: null, images: {} },
      'bucket-b': { todos: null, db: null, images: {} },
    }
    window.__mock = {
      validKey: cfg.validKey ?? 'KEY_OK',
      holdNext: false,
      offline: false,
      failImageGetOnce: false,
      failImageDeleteOnce: false,
      pendingResolvers: [],
    }
    window.__releasePending = () => {
      const list = window.__mock.pendingResolvers.splice(0)
      for (const fn of list) fn()
    }
    cap.nativePromise = async (plugin, method, options) => {
      if (plugin === 'Appearance' && method === 'keepAwake') {
        window.__awakeLog.push(Boolean(options?.awake))
        return window.__origNativePromise(plugin, method, options)
      }
      if (plugin !== 'CapacitorHttp' || method !== 'request') {
        return window.__origNativePromise(plugin, method, options)
      }
      const m = window.__mock
      window.__httpLog.push({ method: options.method, url: options.url })
      if (m.holdNext) {
        m.holdNext = false
        await new Promise(resolve => m.pendingResolvers.push(resolve))
      }
      if (m.offline) throw Error('Network unavailable')
      const u = new URL(options.url)
      const parts = u.pathname.replace(/^\/+/, '').split('/')
      const bucketName = decodeURIComponent(parts[0] ?? '')
      const key = parts.slice(1).join('/')
      const bucket = window.__buckets[bucketName]
      const headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
      const auth = String(headers.authorization ?? '')
      if (!auth.includes(m.validKey)) {
        return { status: 403, data: '<Error><Code>InvalidAccessKeyId</Code></Error>', headers: {} }
      }
      if (!bucket) return { status: 404, data: '<Error><Code>NoSuchBucket</Code></Error>', headers: {} }

      if (options.method === 'GET' && u.searchParams.get('list-type') === '2') {
        const prefix = u.searchParams.get('prefix') ?? ''
        const keys = []
        if (bucket.todos && 'data/todos.sqlite'.startsWith(prefix)) keys.push('data/todos.sqlite')
        if (bucket.db && 'data/database.sqlite'.startsWith(prefix)) keys.push('data/database.sqlite')
        for (const h of Object.keys(bucket.images)) {
          const k = 'data/images/' + h
          if (k.startsWith(prefix)) keys.push(k)
        }
        const contents = keys.map(k => `<Contents><Key>${k}</Key></Contents>`).join('')
        return {
          status: 200,
          data: `<ListBucketResult><Prefix>${prefix}</Prefix><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`,
          headers: {},
        }
      }
      if (key === 'data/todos.sqlite' || key === 'data/database.sqlite') {
        const field = key === 'data/todos.sqlite' ? 'todos' : 'db'
        if (options.method === 'PUT') {
          bucket[field] = {
            data: options.data,
            sha256: headers['x-amz-meta-sha256'],
            version: headers['x-amz-meta-schema-version'] ?? '1',
          }
          return { status: 200, data: '', headers: {} }
        }
        if (!bucket[field]) return { status: 404, data: '<Error><Code>NoSuchKey</Code></Error>', headers: {} }
        return {
          status: 200,
          data: options.method === 'HEAD' ? '' : bucket[field].data,
          headers: { 'x-amz-meta-sha256': bucket[field].sha256, 'x-amz-meta-schema-version': bucket[field].version },
        }
      }
      if (key.startsWith('data/images/')) {
        const hash = key.slice('data/images/'.length)
        if (options.method === 'PUT') {
          bucket.images[hash] = options.data
          return { status: 200, data: '', headers: {} }
        }
        if (options.method === 'GET') {
          if (m.failImageGetOnce) { m.failImageGetOnce = false; return { status: 500, data: '', headers: {} } }
          if (!(hash in bucket.images)) return { status: 404, data: '', headers: {} }
          return { status: 200, data: bucket.images[hash], headers: {} }
        }
        if (options.method === 'DELETE') {
          if (m.failImageDeleteOnce) { m.failImageDeleteOnce = false; return { status: 500, data: '', headers: {} } }
          delete bucket.images[hash]
          return { status: 204, data: '', headers: {} }
        }
      }
      return { status: 404, data: '', headers: {} }
    }
  }, initialState)

  let persistedBuckets = null
  await session(async page => {
    const text = name => page.getByText(name, { exact: true }).filter({ visible: true })
    const label = name => page.getByLabel(name, { exact: true }).filter({ visible: true })
    const click = name => text(name).click()
    await installBucketMock(page)
    if (only) {
      await label('添加待办').fill('离线预置待办')
      await label('添加待办').press('Enter')
      await text('离线预置待办').waitFor()
      await click('记录')
      await label('新建记录').click()
      await click('自由')
      await label('名称').fill('同步测试带图记录')
      await pickFromGallery(page, 0)
      await click('保存')
      await text('同步测试带图记录').waitFor()
      await click('待办')
    }

    // 1. 云端配置校验、错误凭证、验证中退出、首次连接（零写入不扫图）与轮换密钥
    await label('同步，未配置').click()
    await text('云端配置').waitFor()
    assert.equal(await label('Access Key Secret').getAttribute('type'), 'password')
    await label('显示密钥').click()
    assert.equal(await label('Access Key Secret').getAttribute('type'), 'text')
    await label('隐藏密钥').click()
    assert.equal(await label('Access Key Secret').getAttribute('type'), 'password')

    await label('端点').fill('http://insecure.example.com')
    await label('桶名').fill('bucket-a')
    await label('Access Key ID').fill('BAD_KEY')
    await label('Access Key Secret').fill('bad-secret')
    await click('连接')
    await page.getByRole('alert').filter({ hasText: '端点必须使用 HTTPS' }).waitFor()
    assert.equal(await page.evaluate(() => window.__httpLog.length), 0)

    await label('端点').fill('https://mock-r2.example.com')
    await click('连接')
    await page.getByRole('alert').filter({ hasText: 'HTTP 403' }).waitFor()

    await label('Access Key ID').fill('KEY_OK')
    await label('Access Key Secret').fill('secret-1')
    await page.evaluate(() => { window.__mock.holdNext = true })
    await click('连接')
    await text('连接中…').waitFor()
    await label('返回').click()
    await text('设置').waitFor()
    await page.evaluate(() => window.__releasePending())
    await wait(300)
    await text('未配置').waitFor()
    await click('云端配置')
    assert.equal(await label('Access Key ID').inputValue(), 'KEY_OK')

    await click('连接')
    await text('设置').waitFor()
    await text('bucket-a').waitFor()
    await label('返回').click()
    await label('同步，待上传').waitFor()
    const logsAfterConnect = await page.evaluate(() => window.__httpLog)
    assert.ok(logsAfterConnect.every(r => r.method === 'GET' || r.method === 'HEAD'))
    assert.ok(logsAfterConnect.every(r => !r.url.includes('data/images')))

    // 轮换密钥：保留数据不弹换源确认
    await label('设置').click()
    await click('云端配置')
    await label('Access Key Secret').fill('secret-2')
    await click('连接')
    await text('设置').waitFor()
    assert.equal(await page.getByRole('alertdialog').count(), 0)
    await label('返回').click()
    await label('同步，待上传').waitFor()
    console.log('云端配置校验、错误凭证、验证中退出、首次连接与轮换密钥通过')

    // 2. 首次上传（整库 + 原图），进度弹窗不可被返回键关闭，结束后「云端已更新」且恢复亮屏
    await label('同步，待上传').click()
    await page.getByRole('dialog').waitFor()
    back()
    await wait(200)
    assert.equal(await page.getByRole('dialog').count(), 1)
    await text('云端已更新').waitFor({ timeout: 10000 })
    await label('同步，已同步').waitFor()
    const awakeAfterUpload = await page.evaluate(() => window.__awakeLog.slice())
    assert.deepEqual(awakeAfterUpload.slice(-2), [true, false])
    const uploadedCount = await page.evaluate(() => ({
      hasTodos: !!window.__buckets['bucket-a'].todos,
      hasDb: !!window.__buckets['bucket-a'].db,
      imgCount: Object.keys(window.__buckets['bucket-a'].images).length,
    }))
    assert.equal(uploadedCount.hasTodos, true)
    assert.equal(uploadedCount.hasDb, true)
    assert.ok(uploadedCount.imgCount >= 1)

    // 再次点击已是最新
    await label('同步，已同步').click()
    await text('已是最新').waitFor({ timeout: 10000 })

    // 保存 V1 快照副本到 bucket-b，供后续冲突双向覆盖与空库下载恢复测试
    await page.evaluate(() => {
      const a = window.__buckets['bucket-a']
      window.__buckets['bucket-b'] = {
        todos: { ...a.todos },
        db: { ...a.db },
        images: { ...a.images },
      }
      window.__todosV1 = { ...a.todos }
      window.__snapshotV1 = { ...a.db }
    })

    // 3. 冲突选择：先取消（按钮与返回键），再用本地覆盖云端（同时清理云端孤立图），再用云端覆盖本地
    await click('待办')
    await label('添加待办').fill('本地冲突待办A')
    await label('添加待办').press('Enter')
    await text('本地冲突待办A').waitFor()
    await label('同步，待上传').waitFor()
    // 模拟远端待办也发生了变化（写入不同摘要快照）+ 放一张孤立图在远端
    await page.evaluate(() => {
      window.__buckets['bucket-a'].todos = { ...window.__todosV1, sha256: 'c'.repeat(64) }
      window.__buckets['bucket-a'].images['d'.repeat(64)] = 'UklGRgAAAABXRUJQ'
    })
    await label('同步，待上传').click()
    await text('待办存在冲突').waitFor()
    await click('取消')
    await page.getByRole('alertdialog').waitFor({ state: 'hidden' })
    await label('同步，有冲突').waitFor()
    assert.equal(await page.evaluate(() => window.__awakeLog.at(-1)), false)

    // 返回键取消冲突
    await label('同步，有冲突').click()
    await text('待办存在冲突').waitFor()
    back()
    await page.getByRole('alertdialog').waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.__awakeLog.at(-1)), false)

    // 选择「用本地覆盖云端」-> 覆盖远端并清理孤立图
    await label('同步，有冲突').click()
    await text('待办存在冲突').waitFor()
    await click('用本地覆盖云端')
    await text('云端已更新').waitFor({ timeout: 10000 })
    await label('同步，已同步').waitFor()
    assert.equal(await page.evaluate(() => 'd'.repeat(64) in window.__buckets['bucket-a'].images), false)

    // 再制造一次冲突（远端放回真实 V1，本地新增「将被覆盖待办」），选择「用云端覆盖本地」
    await label('添加待办').fill('将被覆盖待办')
    await label('添加待办').press('Enter')
    await text('将被覆盖待办').waitFor()
    await page.evaluate(() => { window.__buckets['bucket-a'].todos = { ...window.__todosV1 } })
    await label('同步，待上传').click()
    await text('待办存在冲突').waitFor()
    await click('用云端覆盖本地')
    await text('本地已更新').waitFor({ timeout: 10000 })
    await label('同步，已同步').waitFor()
    assert.equal(await page.getByText('将被覆盖待办', { exact: true }).count(), 0)
    assert.equal(await page.getByText('本地冲突待办A', { exact: true }).count(), 0)
    console.log('手动上传、进度防关、冲突取消与双向覆盖通过')

    // 4. 换源到 bucket-b（清空本地）-> 空库自动下载遇 PendingImages -> 「待同步」-> 续传自动刷新缺图 -> 清理失败重试
    await label('设置').click()
    await click('云端配置')
    await label('桶名').fill('bucket-b')
    await click('连接')
    await text('更换数据源？').waitFor()
    await click('取消')
    await page.getByRole('alertdialog').waitFor({ state: 'hidden' })
    await click('连接')
    await text('更换数据源？').waitFor()
    await click('确认更换')
    await text('设置').waitFor()
    await text('bucket-b').waitFor()
    await label('返回').click()
    await text('暂无待办').waitFor()
    assert.deepEqual(savedImageFiles(), [])

    // 模拟图片下载中断：空库自动下载不弹冲突，库已生效但提示「数据库已同步，仍有 1 张图片待下载」且按钮显示「待同步」
    await page.evaluate(() => { window.__mock.failImageGetOnce = true })
    await page.locator('[aria-label^="同步，"]:visible').click()
    await page.getByRole('alert').filter({ hasText: /数据库已同步，仍有 \d+ 张图片待下载/ }).waitFor({ timeout: 10000 })
    await page.getByRole('alert').click()
    await label('同步，待同步').waitFor()
    assert.equal(await page.evaluate(() => window.__awakeLog.at(-1)), false)
    // 切到记录页可见刚同步的记录，且缺图显示「重试」
    await click('记录')
    await label('重新读取图片').first().waitFor()
    // 再次点击「待同步」续传剩余图片 -> 「已是最新」且缺图缩略图自动刷新为已加载！
    await label('同步，待同步').click()
    await text('已是最新').waitFor({ timeout: 10000 })
    await label('同步，已同步').waitFor()
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('.image-strip img[alt="记录图片"]')]
      return imgs.length >= 1 && imgs.every(i => i.complete && i.naturalWidth > 0)
    })

    // 清理中断 -> 「待同步」 -> 重试清理成功
    await page.evaluate(() => {
      window.__buckets['bucket-b'].images['e'.repeat(64)] = 'UklGRgAAAABXRUJQ'
      window.__mock.failImageDeleteOnce = true
    })
    await label('同步，已同步').click()
    await page.getByRole('alert').filter({ hasText: '删除图片失败' }).waitFor({ timeout: 10000 })
    await page.getByRole('alert').click()
    await label('同步，待同步').waitFor()
    await label('同步，待同步').click()
    await text('已是最新').waitFor({ timeout: 10000 })
    await label('同步，已同步').waitFor()
    assert.equal(await page.evaluate(() => 'e'.repeat(64) in window.__buckets['bucket-b'].images), false)

    // 断网编辑：点击同步报错并恢复亮屏，离线仍可编辑并切回「待上传」
    await page.evaluate(() => { window.__mock.offline = true })
    await label('同步，已同步').click()
    await page.getByRole('alert').waitFor({ timeout: 10000 })
    await page.getByRole('alert').click()
    assert.equal(await page.evaluate(() => window.__awakeLog.at(-1)), false)
    await click('待办')
    await label('添加待办').fill('断网离线待办')
    await label('添加待办').press('Enter')
    await text('断网离线待办').waitFor()
    await label('同步，待上传').waitFor()
    persistedBuckets = await page.evaluate(() => window.__buckets)
    console.log('空库自动下载、PendingImages 续传自动刷图、清理重试与断网编辑通过')
  })

  // 5. 强停重启恢复已配置云端，核对非未配置；同时验证应用内更新链路
  shell('input', 'keyevent', 'HOME')
  await wait(1000)
  shell('am', 'force-stop', id)
  await session(async page => {
    const text = name => page.getByText(name, { exact: true }).filter({ visible: true })
    const label = name => page.getByLabel(name, { exact: true }).filter({ visible: true })
    assert.equal(await page.getByLabel('同步，未配置').count(), 0)
    console.log('强停重启恢复云端配置通过')

    // 原生 AppUpdate 插件真实调用验证
    const nativeInfo = await page.evaluate(async () => {
      const cap = window.Capacitor
      const version = await cap.nativePromise('AppUpdate', 'getVersion', {})
      const has = await cap.nativePromise('AppUpdate', 'hasApk', { version: '99.9.9' })
      await cap.nativePromise('AppUpdate', 'cleanOldApks', { currentVersion: version.versionName })
      return { version, has }
    })
    assert.match(nativeInfo.version.versionName, /^\d+\.\d+\.\d+$/)
    assert.equal(nativeInfo.has.exists, false)
    const curVer = nativeInfo.version.versionName

    // Mock GitHub Release 与下载安装，验证版本号、已是最新、红点、本地包直装与后台非阻塞下载
    await page.evaluate(ver => {
      const cap = window.Capacitor
      const orig = cap.nativePromise.bind(cap)
      window.__upd = {
        remoteVersion: ver,
        hasLocalApk: false,
        installCalls: [],
        downloadCalls: [],
        resolveDownload: null,
      }
      cap.nativePromise = async (plugin, method, options) => {
        if (plugin === 'CapacitorHttp' && method === 'get' && String(options?.url).includes('api.github.com')) {
          return {
            status: 200,
            data: {
              tag_name: 'v' + window.__upd.remoteVersion,
              assets: [
                { name: 'app-debug.apk', browser_download_url: 'https://github.com/GStarP/oh-my-life/releases/download/v' + window.__upd.remoteVersion + '/app-debug.apk' },
                { name: 'app-debug.apk.sha256', browser_download_url: 'https://github.com/GStarP/oh-my-life/releases/download/v' + window.__upd.remoteVersion + '/app-debug.apk.sha256' },
              ],
            },
            headers: {},
          }
        }
        if (plugin === 'CapacitorHttp' && method === 'get' && String(options?.url).endsWith('.sha256')) {
          return { status: 200, data: 'a'.repeat(64) + '  app-debug.apk\n', headers: {} }
        }
        if (plugin === 'AppUpdate' && method === 'hasApk') {
          return { exists: window.__upd.hasLocalApk }
        }
        if (plugin === 'AppUpdate' && method === 'downloadApk') {
          window.__upd.downloadCalls.push(options)
          await new Promise(resolve => { window.__upd.resolveDownload = resolve })
          return {}
        }
        if (plugin === 'AppUpdate' && method === 'installApk') {
          window.__upd.installCalls.push(options.version)
          return { status: 'launched' }
        }
        return orig(plugin, method, options)
      }
    }, curVer)

    await label('设置').click()
    await text('检查更新').waitFor()
    await text('v' + curVer).waitFor()

    // 同版本 -> 轻提示「已是最新版本」
    await text('检查更新').click()
    await text('已是最新版本').waitFor()

    // 新版本且本地已有完整包 -> 跳过下载直接拉起系统安装（无额外确认弹窗）
    await page.evaluate(() => { window.__upd.remoteVersion = '99.0.0'; window.__upd.hasLocalApk = true })
    await text('检查更新').click()
    await page.waitForFunction(() => window.__upd.installCalls.length === 1)
    assert.deepEqual(await page.evaluate(() => ({
      installs: window.__upd.installCalls,
      downloads: window.__upd.downloadCalls.length,
    })), { installs: ['99.0.0'], downloads: 0 })
    assert.equal(await page.getByRole('alertdialog').count(), 0)
    // 设置页「检查更新」与顶栏「设置」均亮红点
    assert.equal(await page.locator('[data-update-dot]:visible').count(), 1)
    await label('返回').click()
    assert.equal(await page.locator('[aria-label="设置"]:visible [data-update-dot]').count(), 1)

    // 新版本本地无包 -> 后台下载，返回待办页仍可操作不阻塞，完成后自动触发安装
    await label('设置').click()
    await page.evaluate(() => { window.__upd.hasLocalApk = false })
    await text('检查更新').click()
    await text('下载中 0%').waitFor()
    await label('返回').click()
    await label('添加待办').fill('下载期间新建待办')
    await label('添加待办').press('Enter')
    await text('下载期间新建待办').waitFor()
    await page.evaluate(() => window.__upd.resolveDownload())
    await page.waitForFunction(() => window.__upd.installCalls.length === 2)
    console.log('应用内更新（原生插件、红点、本地包直装与后台非阻塞下载）通过')
  })
} finally {
  cleanupGallery()
}
