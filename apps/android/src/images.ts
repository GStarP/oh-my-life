import { Capacitor, registerPlugin } from '@capacitor/core'

export type DraftImage = { kind: 'draft', token: string, thumb: string, full: string }
export type SavedImage = { kind: 'saved', sha256: string }
export type EditableImage = DraftImage | SavedImage

interface ImagesNative {
  authority(): Promise<{ authority: string }>
  pick(): Promise<{ images: { token: string, thumbUri: string, fullUri: string }[], error?: string }>
  encode(options: { token: string }): Promise<{ base64: string }>
  release(options: { tokens: string[] }): Promise<void>
  clearCache(): Promise<void>
}

const native = registerPlugin<ImagesNative>('Images')
let authority = 'app.ohmylife.android.images'

export async function loadImages() {
  authority = (await native.authority()).authority
}

export function savedUrls(sha256: string) {
  const base = `content://${authority}/saved/${sha256}`
  return {
    thumb: Capacitor.convertFileSrc(`${base}/thumb.webp`),
    full: Capacitor.convertFileSrc(`${base}/full.webp`),
  }
}

export function imageUrls(image: EditableImage) {
  return image.kind === 'saved' ? savedUrls(image.sha256) : { thumb: image.thumb, full: image.full }
}

export async function pickImages(): Promise<{ images: DraftImage[], error?: string }> {
  const { images, error } = await native.pick()
  return {
    images: images.map(i => ({
      kind: 'draft',
      token: i.token,
      thumb: Capacitor.convertFileSrc(i.thumbUri),
      full: Capacitor.convertFileSrc(i.fullUri),
    })),
    error,
  }
}

export async function encodeImage(token: string) {
  return (await native.encode({ token })).base64
}

export function releaseImages(tokens: string[]) {
  if (tokens.length) void native.release({ tokens }).catch(() => {})
}

export async function clearImageCache() {
  await native.clearCache()
}
