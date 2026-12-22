export interface Database {
  query(sql: string, params?: unknown[]): Promise<{ values?: Record<string, unknown>[] }>
  run(sql: string, params?: unknown[], transaction?: boolean): Promise<{ changes?: { changes?: number, lastId?: number } }>
  execute(sql: string, transaction?: boolean): Promise<unknown>
  beginTransaction(): Promise<unknown>
  commitTransaction(): Promise<unknown>
  rollbackTransaction(): Promise<unknown>
  isTransactionActive(): Promise<{ result?: boolean }>
  getUrl?(): Promise<{ url?: string }>
}

export interface HttpRequest {
  url: string
  method: 'GET' | 'HEAD' | 'PUT' | 'DELETE'
  headers?: Record<string, string>
  data?: string // Base64 for binary PUT
  text?: boolean
}

export interface HttpResponse {
  status: number
  headers: Record<string, string>
  data: string
}

export interface Snapshot {
  data: string // Base64
  sha256: string
}

export interface Driver {
  kv: {
    get(key: string): Promise<string | null>
    set(key: string, value: string): Promise<void>
    remove(key: string): Promise<void>
  }
  http: {
    request(req: HttpRequest): Promise<HttpResponse>
  }
  db: {
    exists(name: string): Promise<boolean>
    ensureIdle(name: string): Promise<void>
    open(name: string, version: number): Promise<Database>
    close(name: string, readonly?: boolean): Promise<void>
    snapshot(db: Database, version: number): Promise<Snapshot>
    install(name: string, version: number, source: Snapshot): Promise<Database>
    discard(name: string, version: number): Promise<void>
  }
}
