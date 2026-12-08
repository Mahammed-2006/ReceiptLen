import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType, StatementSync } from 'node:sqlite';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { BetterSQLiteSession } from 'drizzle-orm/better-sqlite3/session';
import { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core/db';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core/dialect';
import {
  createTableRelationsHelpers,
  extractTablesRelationalConfig,
} from 'drizzle-orm/relations';
import * as schema from './schema';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

const dbPath = process.env.DATABASE_URL || './receiptlens.db';

/**
 * Lightweight adapter wrapping Node's built-in `node:sqlite` DatabaseSync
 * to satisfy `drizzle-orm/better-sqlite3` without native C++ compilation.
 */
class NodeSqliteStatement {
  private stmt: StatementSync;
  private isRaw = false;

  constructor(stmt: StatementSync) {
    this.stmt = stmt;
  }

  raw(enable = true) {
    this.isRaw = enable;
    return this;
  }

  private normalizeParams(args: unknown[]): unknown[] {
    if (args.length === 1 && Array.isArray(args[0])) {
      return args[0];
    }
    return args;
  }

  run(...args: unknown[]) {
    const params = this.normalizeParams(args) as never[];
    const res = this.stmt.run(...params);
    return {
      changes: Number(res.changes),
      lastInsertRowid: res.lastInsertRowid,
    };
  }

  get(...args: unknown[]) {
    const params = this.normalizeParams(args) as never[];
    const row = this.stmt.get(...params) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return this.isRaw ? Object.values(row) : row;
  }

  all(...args: unknown[]) {
    const params = this.normalizeParams(args) as never[];
    const rows = this.stmt.all(...params) as Record<string, unknown>[];
    if (this.isRaw) {
      return rows.map((r) => Object.values(r));
    }
    return rows;
  }

  values(...args: unknown[]) {
    const params = this.normalizeParams(args) as never[];
    const rows = this.stmt.all(...params) as Record<string, unknown>[];
    return rows.map((r) => Object.values(r));
  }
}

export class NodeSqliteDatabase {
  private inner: DatabaseSyncType;

  constructor(filename: string) {
    this.inner = new DatabaseSync(filename);
  }

  exec(sql: string) {
    this.inner.exec(sql);
    return this;
  }

  pragma(str: string) {
    this.inner.exec(`PRAGMA ${str}`);
  }

  prepare(sql: string) {
    return new NodeSqliteStatement(this.inner.prepare(sql));
  }

  transaction<T extends (...args: never[]) => unknown>(fn: T): T {
    return ((...args: never[]) => {
      this.inner.exec('BEGIN');
      try {
        const result = fn(...args);
        this.inner.exec('COMMIT');
        return result;
      } catch (err) {
        this.inner.exec('ROLLBACK');
        throw err;
      }
    }) as T;
  }

  close() {
    this.inner.close();
  }
}

const globalForDb = globalThis as unknown as {
  __receiptlensSqlite?: NodeSqliteDatabase;
  __receiptlensDrizzle?: BetterSQLite3Database<typeof schema>;
};

function getSqlite(): NodeSqliteDatabase {
  if (!globalForDb.__receiptlensSqlite) {
    const conn = new NodeSqliteDatabase(dbPath);
    conn.pragma('busy_timeout = 5000');
    conn.pragma('journal_mode = WAL');
    conn.pragma('foreign_keys = ON');
    initializeSchema(conn);
    globalForDb.__receiptlensSqlite = conn;
  }
  return globalForDb.__receiptlensSqlite;
}

function getDrizzleDb(): BetterSQLite3Database<typeof schema> {
  if (!globalForDb.__receiptlensDrizzle) {
    const client = getSqlite();
    const dialect = new SQLiteSyncDialect();
    const tablesConfig = extractTablesRelationalConfig(
      schema,
      createTableRelationsHelpers
    );
    const relationalSchema = {
      fullSchema: schema,
      schema: tablesConfig.tables,
      tableNamesMap: tablesConfig.tableNamesMap,
    };
    const session = new BetterSQLiteSession(
      client as never,
      dialect,
      relationalSchema as never
    );
    globalForDb.__receiptlensDrizzle = new BaseSQLiteDatabase(
      'sync',
      dialect,
      session,
      relationalSchema as never
    ) as unknown as BetterSQLite3Database<typeof schema>;
  }
  return globalForDb.__receiptlensDrizzle;
}

export const sqlite: NodeSqliteDatabase = new Proxy({} as NodeSqliteDatabase, {
  get(_target, prop) {
    const instance = getSqlite();
    const value = (instance as unknown as Record<PropertyKey, unknown>)[prop];
    return typeof value === 'function' ? value.bind(instance) : value;
  },
});

export const db: BetterSQLite3Database<typeof schema> = new Proxy(
  {} as BetterSQLite3Database<typeof schema>,
  {
    get(_target, prop) {
      const instance = getDrizzleDb();
      const value = (instance as unknown as Record<PropertyKey, unknown>)[prop];
      return typeof value === 'function' ? value.bind(instance) : value;
    },
  }
);
export * from './schema';

export function initializeSchema(sqlite: NodeSqliteDatabase): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      base_currency TEXT NOT NULL DEFAULT 'USD',
      retain_images INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      paid_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
      merchant TEXT,
      merchant_raw TEXT,
      date TEXT,
      currency TEXT,
      payment_method TEXT,
      subtotal_minor INTEGER,
      tax_minor INTEGER,
      tip_minor INTEGER,
      total_minor INTEGER,
      base_currency TEXT,
      total_base_minor INTEGER,
      category TEXT NOT NULL DEFAULT 'Other',
      category_reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      source_type TEXT NOT NULL DEFAULT 'text',
      raw_text TEXT,
      image_data TEXT,
      image_hash TEXT,
      confidence_json TEXT,
      notes TEXT,
      merged_into_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS line_items (
      id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      unit_price_minor INTEGER NOT NULL,
      total_minor INTEGER NOT NULL,
      confidence REAL NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS splits (
      id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
      line_item_id TEXT REFERENCES line_items(id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      mode TEXT NOT NULL DEFAULT 'equal',
      share_value REAL,
      amount_minor INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS flags (
      id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      field TEXT,
      message TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0,
      resolved_by TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS edits_log (
      id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
      field TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      reason TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'agent',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fx_rates (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      from_currency TEXT NOT NULL,
      to_currency TEXT NOT NULL,
      rate REAL NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      receipt_id TEXT,
      tool_name TEXT NOT NULL,
      input_json TEXT NOT NULL,
      output_json TEXT NOT NULL,
      tokens_used INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'success',
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS share_links (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT
    );
  `);
}
