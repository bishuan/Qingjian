/** The repository's SQL calls on Node's built-in SQLite (unit tests only). */
import { DatabaseSync } from 'node:sqlite'
import type { SqlDb, SqlValue } from './sql'

export function nodeDb(path = ':memory:'): SqlDb {
  const db = new DatabaseSync(path)
  const plain = <T>(row: unknown) => (row ? ({ ...(row as object) } as T) : undefined)
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, ...params: SqlValue[]) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    all: <T>(sql: string, ...params: SqlValue[]) =>
      db
        .prepare(sql)
        .all(...params)
        .map((r) => plain<T>(r)!),
    get: <T>(sql: string, ...params: SqlValue[]) => plain<T>(db.prepare(sql).get(...params)),
    transaction: (fn) => {
      db.exec('BEGIN')
      try {
        fn()
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
  }
}
