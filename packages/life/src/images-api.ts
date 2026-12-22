export type ImageInput = string | { base64: string }

export interface Images {
  list(): Promise<Set<string>>
  get(hash: string): Promise<string>
  put(hash: string, data: string): Promise<void>
  save(input: ImageInput[], old: string[]): Promise<string[]>
  clear(): Promise<void>
  remove(hash: string): Promise<void>
}
