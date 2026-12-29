import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { TextEncoder } from "node:util";
import type { D1Database } from "@cloudflare/workers-types";
import { z } from "zod";

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS summaries (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT,
  content_raw TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT`.replace(/\s+/g, " ");
const HASH_ALGORITHM = "sha256";

const hash = (content: string) => {
	const encoder = new TextEncoder();
	const data = encoder.encode(content);
	const hash = createHash(HASH_ALGORITHM);
	hash.update(data);
	return hash.digest("hex");
};

const Summary = z.object({
	id: z.number(),
	url: z.string(),
	title: z.nullable(z.string()),
	content_raw: z.string(),
	content_hash: z.hash(HASH_ALGORITHM),
	summary: z.string(),
	created_at: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
});

export type Summary = z.infer<typeof Summary>;

export type Database = D1Database | DatabaseSync;

export const createDatastore = async (db: Database): Promise<Datastore> => {
	const datastore = (() => {
		switch (true) {
			case db instanceof DatabaseSync:
				return new SQLiteDatastore(db);
			case "withSession" in db:
				return new D1Datastore(db);
			default:
				throw new Error(`Unsupported database type: ${db}`);
		}
	})();
	await datastore.init();
	return datastore;
};

interface Datastore {
	init(): Promise<void>;
	has(url: string, contentRaw: string): Promise<boolean>;
	add(
		url: string,
		title: string | null,
		contentRaw: string,
		summary: string,
	): Promise<void>;
	fetch(url: string, items: number): Promise<Summary[]>;
}

class SQLiteDatastore implements Datastore {
	private db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	async init() {
		this.db.exec(CREATE_TABLE);
	}

	async has(url: string, contentRaw: string) {
		const contentHash = hash(contentRaw);
		const count = this.db.prepare(`
      SELECT COUNT(*) as count FROM summaries WHERE url = ? AND content_hash = ?
    `);
		return (count.get(url, contentHash)?.count as number) > 0;
	}

	async add(
		url: string,
		title: string | null,
		contentRaw: string,
		summary: string,
	) {
		const contentHash = hash(contentRaw);
		const insert = this.db.prepare(`
      INSERT INTO summaries (url, title, content_raw, content_hash, summary)
      VALUES (?, ?, ?, ?, ?)
    `);
		insert.run(url, title, contentRaw, contentHash, summary);
	}

	async fetch(url: string, items: number) {
		const select = this.db.prepare(`
      SELECT * FROM summaries WHERE url = ? ORDER BY created_at DESC LIMIT ?
    `);
		return select.all(url, items).map((row) => Summary.parse(row));
	}
}

class D1Datastore {
	private db: D1Database;

	constructor(db: D1Database) {
		this.db = db;
	}

	async init() {
		await this.db.exec(CREATE_TABLE);
	}

	async has(url: string, contentRaw: string) {
		const contentHash = hash(contentRaw);
		const count = this.db.prepare(`
      SELECT COUNT(*) as count FROM summaries WHERE url = ? AND content_hash = ?
    `);
		return ((await count.bind(url, contentHash).first("count")) as number) > 0;
	}

	async add(
		url: string,
		title: string | null,
		contentRaw: string,
		summary: string,
	) {
		const contentHash = hash(contentRaw);
		const insert = this.db.prepare(`
      INSERT INTO summaries (url, title, content_raw, content_hash, summary)
      VALUES (?, ?, ?, ?, ?)
    `);
		await insert.bind(url, title, contentRaw, contentHash, summary).run();
	}

	async fetch(url: string, items: number) {
		const select = this.db.prepare(`
      SELECT * FROM summaries WHERE url = ? ORDER BY created_at DESC LIMIT ?
    `);
		const results = (await select.bind(url, items).run()).results;
		return results.map((row) => Summary.parse(row));
	}
}
