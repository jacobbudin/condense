import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto'
import { TextEncoder } from 'node:util'
import { z } from 'zod'

const HASH_ALGORITHM = 'sha256'

const hash = (content: string) => {
  const encoder = new TextEncoder()
  const data = encoder.encode(content)
  const hash = createHash(HASH_ALGORITHM)
  hash.update(data)
  return hash.digest('hex')
}

const Summary = z.object({
  id: z.number(),
  url: z.string(),
  title: z.nullable(z.string()),
  content_raw: z.string(),
  content_hash: z.hash(HASH_ALGORITHM),
  summary: z.string(),
  created_at: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
})

export class Database {
  private db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.init()
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS summaries (
        id INTEGER PRIMARY KEY,
        url TEXT NOT NULL,
        title TEXT,
        content_raw TEXT NOT NULL DEFAULT '',
        content_hash TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT
    `)
  }

  has(url: string, content_raw: string): boolean {
    const content_hash = hash(content_raw)
    const count = this.db.prepare(`
      SELECT COUNT(*) as count FROM summaries WHERE url = ? AND content_hash = ?
    `)
    return count.get(url, content_hash)?.count as number > 0
  }

  add(url: string, title: string | null, content_raw: string, summary: string) {
    const content_hash = hash(content_raw)
    const insert = this.db.prepare(`
      INSERT INTO summaries (url, title, content_raw, content_hash, summary)
      VALUES (?, ?, ?, ?, ?)
    `)
    return insert.run(url, title, content_raw, content_hash, summary)
  }

  fetch(url: string, items: number) {
    const select = this.db.prepare(`
      SELECT * FROM summaries WHERE url = ? ORDER BY created_at DESC LIMIT ?
    `)
    return select.all(url, items).map((row) => Summary.parse(row))
  }
}
