import { Filesystem, Directory } from '@capacitor/filesystem'
import { digest, digestPattern } from 'sqlite-sync/s3'

export type ImageInput = string | { base64: string }
export type Images = ReturnType<typeof images>

function valid(hash: string) {
  if (!digestPattern.test(hash)) throw Error('无效图片摘要')
  return hash
}

export function images(id: string) {
  const directory = Directory.Data
  const root = id + '/images'
  const file = (hash: string) => ({ directory, path: root + '/' + valid(hash) })

  async function list() {
    const entries = await Filesystem.readdir({ directory, path: root }).catch(async error => {
      if (error.code !== 'OS-PLUG-FILE-0008') throw error
      await Filesystem.mkdir({ directory, path: root, recursive: true })
      return { files: [] }
    })
    return new Set(entries.files.filter(f => f.type === 'file' && digestPattern.test(f.name)).map(f => f.name))
  }

  async function get(hash: string) {
    const { data } = await Filesystem.readFile(file(hash))
    if (typeof data !== 'string' || await digest(data) !== hash) throw Error('原图校验失败')
    return data
  }

  async function put(hash: string, data: string) {
    const target = file(hash)
    const path = target.path + '.part'
    try {
      await Filesystem.writeFile({ directory, path, data, recursive: true })
      const result = await Filesystem.readFile({ directory, path })
      if (typeof result.data !== 'string' || await digest(result.data) !== hash) throw Error('原图校验失败')
      await Filesystem.rename({ directory, from: path, to: target.path })
    } catch (error) {
      await Filesystem.deleteFile({ directory, path }).catch(() => {})
      throw error
    }
  }

  async function save(input: ImageInput[], old: string[]) {
    if (!input.length) return []
    const existing = await list()
    const hashes: string[] = []
    for (const image of input) {
      if (typeof image === 'string') {
        if (!old.includes(valid(image)) && !existing.has(image)) throw Error('原图不存在')
        hashes.push(image)
        continue
      }
      const data = image.base64
      const header = atob(data.slice(0, 16))
      if (!header.startsWith('RIFF') || header.slice(8) !== 'WEBP') throw Error('需要 WebP 图片')
      if (data.length * 3 / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) > 16 * 1024 ** 2)
        throw Error('图片超过 16 MiB')
      const hash = await digest(data)
      if (!existing.has(hash)) {
        await put(hash, data)
        existing.add(hash)
      }
      hashes.push(hash)
    }
    return hashes
  }

  async function clear() {
    await Filesystem.rmdir({ directory, path: root, recursive: true }).catch(error => {
      if (error.code !== 'OS-PLUG-FILE-0008') throw error
    })
  }

  return { list, get, put, save, clear, remove: (hash: string) => Filesystem.deleteFile(file(hash)) }
}
