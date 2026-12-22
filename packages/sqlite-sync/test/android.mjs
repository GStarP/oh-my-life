import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { build } from 'esbuild'
import { AwsClient } from 'aws4fetch'

const life = process.argv.includes('life')
const app = 'dev.ohmylife.synctest'
const device = process.env.ANDROID_SERIAL
if (!device?.match(/^emulator-\d+$/)) throw Error('Set ANDROID_SERIAL to the test emulator')
const adb = (...args) => execFileSync('adb', ['-s', device, ...args], { encoding: 'utf8' }).trim()
const run = (cmd, args, cwd = '.') => execFileSync(cmd, args, { cwd, stdio: 'inherit' })

// Only the empty Capacitor host goes into the APK. Load the test bundle at runtime.
mkdirSync('dist', { recursive: true })
writeFileSync('dist/index.html', '<!doctype html><html><head><title>SQLite Sync Test</title></head><body></body></html>')
if (!existsSync('android')) run('cap', ['add', 'android'])
if (!process.env.REUSE_SYNC_APK) {
  run('cap', ['sync', 'android'])
  run('./gradlew', ['-q', ':app:assembleDebug'], 'android')
}
const bundle = await build({
  entryPoints: [life ? '../life/test/scenarios.ts' : 'test/scenarios.ts'], loader: { '.sql': 'text' }, bundle: true, write: false, format: 'iife', globalName: 'tests',
})
adb('install', '-r', 'android/app/build/outputs/apk/debug/app-debug.apk')
adb('shell', 'pm', 'clear', app)

async function launch() {
  adb('shell', 'am', 'start', '-W', '-n', app + '/.MainActivity')
  const pid = adb('shell', 'pidof', app)
  const port = adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid)
  let ws
  try {
    for (let i = 0; i < 60; i++) {
      const pages = await fetch('http://127.0.0.1:' + port + '/json').then(r => r.json()).catch(() => [])
      const page = pages.find(p => p.url.startsWith('https://localhost/'))
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('WebView unavailable')) })
        break
      }
      await wait(250)
    }
    if (!ws) throw Error('Test WebView missing')
    return {
      async evaluate(expression) {
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Test timeout')), 120000)
          ws.onmessage = event => {
            const { id, result } = JSON.parse(event.data)
            if (id !== 1) return
            clearTimeout(timer)
            if (result?.exceptionDetails || !result) reject(Error('WebView script failed'))
            else resolve(result.result.value)
          }
          ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
        })
      },
      close() { ws.close(); adb('forward', '--remove', 'tcp:' + port) },
    }
  } catch (error) {
    ws?.close()
    adb('forward', '--remove', 'tcp:' + port)
    throw error
  }
}

process.loadEnvFile('../../.env')
const { R2_URL, R2_KEY_ID, R2_KEY_SECRET } = process.env
if (!R2_URL || !R2_KEY_ID || !R2_KEY_SECRET) throw Error('Missing test bucket configuration')
const prefix = 'sync-test/' + crypto.randomUUID() + '/'
const root = R2_URL.replace(/\/$/, '')
const store = {
  url: root + '/' + prefix + 'database.sqlite',
  accessKeyId: R2_KEY_ID, secretAccessKey: R2_KEY_SECRET,
}
const client = new AwsClient({ ...store, region: 'auto', service: 's3' })
const request = (method, init) => client.fetch(store.url, { method, redirect: 'error', ...init })
if ((await request('HEAD')).status !== 404) throw Error('Expected a fresh test key')

try {
  for (const phase of life ? ['local', 'reopen', 'records', 'bills', 'exchange', 'recovery'] : ['initial', 'restart', 'changes', 'failures']) {
    const host = await launch()
    try {
      for (let i = 0; i < 50; i++) {
        if (await host.evaluate("document.readyState === 'complete' && !!window.Capacitor?.PluginHeaders?.length")) break
        await wait(100)
      }
      await host.evaluate(bundle.outputFiles[0].text)
      async function scenario(name, message) {
        const args = JSON.stringify([life ? { local_dir: 'left', bucket: { ...store, url: root }, prefix } : store, message])
        const result = await host.evaluate('tests.' + name + '(...' + args + ').then(()=> "OK", e => e.code + " " + String(e) + "\\n" + e.stack)')
        if (result !== 'OK') throw Error(String(result).replaceAll(R2_KEY_SECRET, '***').replaceAll(R2_KEY_ID, '***').replaceAll(store.url, '***'))
        console.log(name, message ?? '', result)
      }
      await scenario(phase)
      if (phase === 'failures') {
        // Publish deliberately inconsistent test snapshots using the independent Node client.
        const response = await request('GET')
        if (!response.ok) throw Error('Could not read test snapshot')
        const bytes = Buffer.from(await response.arrayBuffer())
        async function put(body, version, hash = createHash('sha256').update(body).digest('hex')) {
          const headers = version ? { 'x-amz-meta-schema-version': version, 'x-amz-meta-sha256': hash } : {}
          if (!(await request('PUT', { headers, body })).ok) throw Error('Test fixture upload failed')
        }
        await put(bytes)
        await scenario('invalid', 'Invalid snapshot metadata')
        await put(bytes, '1', '0'.repeat(64))
        await scenario('invalid', 'Snapshot SHA-256 mismatch')
        // Inconsistent free-page count, but the file still opens and its digest matches.
        const corrupt = Buffer.from(bytes)
        corrupt.writeUInt32BE(1, 36)
        await put(corrupt, '1')
        await scenario('invalid', 'Snapshot integrity check failed')
        bytes.writeUInt32BE(2, 60)
        await put(bytes, '1')
        await scenario('invalid', 'Snapshot schema version')
        // Item 10: old v1 local DB must survive offline/missing/corrupt v2 snapshot before succeeding.
        await put(bytes, '2', '0'.repeat(64))
        await scenario('upgradeFault', 'Snapshot SHA-256 mismatch')
        await request('DELETE')
        await scenario('upgradeFault', 'GET HTTP 404')
        await put(bytes, '2')
        await scenario('upgrade')
        await request('DELETE')
        await scenario('missing')
      }
    } finally {
      host.close()
    }
    adb('shell', 'input', 'keyevent', 'HOME')
    await wait(1000)
    adb('shell', 'am', 'force-stop', app)
  }
} finally {
  try {
    if (!(await request('DELETE')).ok || (await request('HEAD')).status !== 404) throw Error('Test cleanup failed')
    if (life) {
      const list = new URL(root)
      list.searchParams.set('list-type', '2')
      list.searchParams.set('prefix', prefix)
      async function keys() {
        const response = await client.fetch(list.href)
        const xml = await response.text()
        if (!response.ok || !xml.includes('<IsTruncated>false</IsTruncated>')) throw Error('Test list failed')
        return Array.from(xml.matchAll(/<Key>([^<]+)<\/Key>/g), m => m[1])
      }
      for (const key of await keys()) {
        if (key !== prefix + 'todos.sqlite' &&
            (!key.startsWith(prefix + 'images/') || !/^[a-f0-9]{64}$/.test(key.slice(prefix.length + 7))))
          throw Error('Unexpected test object')
        await client.fetch(root + '/' + key, { method: 'DELETE' })
      }
      if ((await keys()).length) throw Error('Test images remain')
    }
    console.log('R2 cleanup OK')
  } finally {
    adb('shell', 'am', 'force-stop', app)
  }
}
