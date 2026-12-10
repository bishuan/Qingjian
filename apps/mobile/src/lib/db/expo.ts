/** The repository's SQL calls on expo-sqlite (synchronous API, one database file). */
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

/** The App's library database (opened on first use). */
export function lib(): Library {
  if (!library) {
    const db = openDatabaseSync('qingjian.db')
    db.execSync('PRAGMA journal_mode = WAL')
    library = new Library(expoDb(db))
  }
  return library
}
