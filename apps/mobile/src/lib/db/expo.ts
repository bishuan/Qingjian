/** The repository's SQL calls on expo-sqlite (synchronous API, one database file). */
import { Hlc } from '@qingjian/core'
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite'
import { Library } from './repo'
import type { SqlDb, SqlValue } from './sql'

export function expoDb(db: SQLiteDatabase): SqlDb {
  return {
    exec: (sql) => db.execSync(sql),
    run: (sql, ...params: SqlValue[]) => ({ changes: db.runSync(sql, params).changes }),
    all: <T>(sql: string, ...params: SqlValue[]) => db.getAllSync<T>(sql, params),
    get: <T>(sql: string, ...params: SqlValue[]) => db.getFirstSync<T>(sql, params) ?? undefined,
    transaction: (fn) => db.withTransactionSync(fn),
  }
}

let library: Library | null = null

/**
 * The phone's hybrid logical clock (技术方案 §8): every local write is
 * stamped with it, and pulled changes move it forward, so a change made
 * here after seeing another device's always orders after it.
 */
export const syncClock = new Hlc()

/** The App's library database (opened on first use). */
export function lib(): Library {
  if (!library) {
    const db = openDatabaseSync('qingjian.db')
    db.execSync('PRAGMA journal_mode = WAL')
    library = new Library(expoDb(db), () => syncClock.now())
  }
  return library
}
