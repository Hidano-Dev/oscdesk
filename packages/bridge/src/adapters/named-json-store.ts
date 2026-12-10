import fs from 'node:fs'
import path from 'node:path'

import type { z, ZodType } from 'zod'

import { isValidSurfaceName } from '@oscdesk/shared'

import { formatStoreError, type NamedJsonStore, type StoreResult } from '../domain/named-store'

// 名前付きの JSON 文書(OSC パッド。D-080)をフォルダに保管する(D-044 の保管の仕組み。サーフェス定義の保管は撤去した。D-175)。
// 上書きで失わないための履歴。無制限に溜めるとディスクを食うので名前ごとに直近だけ残す。
const BACKUP_DIR_NAME = '.backups'
const BACKUPS_PER_NAME = 20
// 同じミリ秒の退避に足す番号の上限。届くのは時計が止まったときくらいなので、そのときは退避できないとして保存・削除を断る
const MAX_BACKUP_SEQUENCE = 999
const FILE_EXTENSION = '.json'
// backupStamp が作る退避の日時の形(listBackups が読む名前の日時の部分)
const BACKUP_STAMP = /^\d{8}T\d{9}Z$/

export function createNamedJsonStore<T>(options: {
  dir: string
  schema: ZodType<T, z.ZodTypeDef, unknown>
  now?: () => number
  /** 古い版の文書を今の版へ移す(移す必要が無ければ同じ値を返す)。読み込み・保存・検証の前に通す */
  upgrade?: (input: unknown) => unknown
  /**
   * 読み込んだ文書が検証に通らないとき、合わない箇所を外した文書と外したものの説明を返す(直せなければ null。D-174)。
   * read だけが使う(save・validate は直さずに断る。利用者が今送った文書を黙って削らない)
   */
  repair?: (input: unknown) => { value: unknown; repairs: readonly string[] } | null
  logInfo?: (...args: unknown[]) => void
  logWarn?: (...args: unknown[]) => void
}): NamedJsonStore<T> {
  const dir = path.resolve(options.dir)
  const backupDir = path.join(dir, BACKUP_DIR_NAME)
  const now = options.now ?? Date.now

  const filePath = (name: string) => path.join(dir, `${name}${FILE_EXTENSION}`)

  const upgrade = options.upgrade ?? ((input: unknown) => input)
  const logInfo = options.logInfo ?? console.info
  const logWarn = options.logWarn ?? console.warn
  const validate = (name: string, input: unknown): StoreResult<T> => {
    const parsed = options.schema.safeParse(upgrade(input))
    if (parsed.success) return { ok: true, value: parsed.data }
    return {
      ok: false,
      error: {
        kind: 'invalid-definition',
        name,
        issues: parsed.error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || '<root>'}: ${issue.message}`),
      },
    }
  }

  const readRaw = (name: string): StoreResult<string> => {
    if (!isValidSurfaceName(name)) return { ok: false, error: { kind: 'invalid-name', name } }
    try {
      return { ok: true, value: fs.readFileSync(filePath(name), 'utf8') }
    } catch (error) {
      if (isErrorCode(error, 'ENOENT')) return { ok: false, error: { kind: 'not-found', name } }
      return { ok: false, error: { kind: 'read-failed', name, detail: describe(error) } }
    }
  }

  return {
    list() {
      let entries: string[]
      try {
        entries = fs.readdirSync(dir)
      } catch {
        return []
      }
      return entries
        .filter(entry => entry.endsWith(FILE_EXTENSION))
        .map(entry => entry.slice(0, -FILE_EXTENSION.length))
        .filter(isValidSurfaceName)
        .sort()
    },
    readRaw,
    validate,
    read(name, readOptions) {
      const raw = readRaw(name)
      if (!raw.ok) return raw
      let json: unknown
      try {
        // BOM 付き UTF-8(Windows のエディタが付ける)も受け付ける
        json = JSON.parse(raw.value.replace(/^﻿/, ''))
      } catch (error) {
        return { ok: false, error: { kind: 'invalid-json', name, detail: describe(error) } }
      }
      const checked = validate(name, json)
      if (!checked.ok) {
        const repaired = readOptions?.repair === false ? null : options.repair?.(json) ?? null
        const fixed = repaired === null ? null : validate(name, repaired.value)
        if (repaired !== null && fixed !== null && fixed.ok) {
          // 直した文書で書き直す(元の内容は .backups へ退避する)。次に読むときに直し直さず、外したことを 1 回だけ知らせるため
          const rewritten = write(name, fixed.value)
          const summary = repaired.repairs.join('; ')
          if (rewritten.ok) {
            logWarn('(WARN, BRIDGE)', `Repaired "${name}" to fit the current rules: ${summary} (the previous file is in ${BACKUP_DIR_NAME}).`)
            return { ok: true, value: fixed.value, repairs: repaired.repairs }
          }
          // 書き直せなければファイルは古いまま(次の読み込みでも直し直す)。そのことも知らせに載せる
          logWarn('(WARN, BRIDGE)', `Repaired "${name}" to fit the current rules but could not rewrite it: ${summary}: ${formatStoreError(rewritten.error)}`)
          return { ok: true, value: fixed.value, repairs: [...repaired.repairs, `could not save the repaired file, so "${name}" on disk is unchanged`] }
        }
      }
      if (checked.ok && upgrade(json) !== json) {
        const rewritten = write(name, checked.value)
        if (rewritten.ok) logInfo('(INFO, BRIDGE)', `Upgraded "${name}" to the current format (the previous file is in ${BACKUP_DIR_NAME}).`)
        else logWarn('(WARN, BRIDGE)', `Could not rewrite "${name}" in the current format: ${formatStoreError(rewritten.error)}`)
      }
      return checked
    },
    save(name, input) {
      if (!isValidSurfaceName(name)) return { ok: false, error: { kind: 'invalid-name', name } }
      const checked = validate(name, input)
      if (!checked.ok) return checked
      return write(name, checked.value)
    },
    saveValidated(name, value) {
      if (!isValidSurfaceName(name)) return { ok: false, error: { kind: 'invalid-name', name } }
      return write(name, value)
    },
    remove(name) {
      if (!isValidSurfaceName(name)) return { ok: false, error: { kind: 'invalid-name', name } }
      const target = filePath(name)
      if (!fs.existsSync(target)) return { ok: false, error: { kind: 'not-found', name } }
      try {
        // 消す前の内容は上書きと同じく .backups へ退避する(誤って消したパッドを手で戻せるように)。退避できなければ消さない
        backup(target, name)
        fs.rmSync(target)
      } catch (error) {
        return { ok: false, error: { kind: 'write-failed', name, detail: describe(error) } }
      }
      return { ok: true, value: null }
    },
  }

  // 今の内容を .backups へ退避し、名前ごとの上限を超えた古いものを消す
  function backup(target: string, name: string): void {
    fs.mkdirSync(backupDir, { recursive: true })
    const mine = listBackups(backupDir, name)
    // 上限を超えた分は名前の日時の古い順に消すので、時計が戻った(NTP の補正・手で時刻を直した)後の退避に今の時刻を付けると
    // 最も古く並び、書いたそばから消えて上書きの直前の内容が残らない(HID-571)。最も新しい退避より前の時刻なら、
    // その 1 ミリ秒後の時刻を付けて、名前の並びが書いた順と一致するようにする(名前の時刻は実際の時刻より進むが、退避を失うよりよい)。
    // 番号でなくミリ秒を進めるのは、戻った幅が大きいと同じミリ秒の番号の上限に届いて保存を断ってしまうため。D-186
    const newest = mine.reduce<string | undefined>((latest, entry) => (latest === undefined || entry.stamp > latest ? entry.stamp : latest), undefined)
    const current = backupStamp(now())
    const stamp = newest === undefined || current >= newest ? current : stampAfter(newest)
    // 同じミリ秒に 2 回退避すると(保存の直後の削除など)同じ名前になり、先の退避を黙って上書きして
    // その前の版が消える(HID-569)。同じミリ秒の退避があれば、その最大の番号の次を付ける。空いた最小の番号を使うと、
    // 上限を超えて消した後の空き(番号なし・-1 …)に新しい退避が入り、並べると最も古く見えてすぐに消されてしまう。
    // COPYFILE_EXCL で書くので、数えてから書くまでの間に別の書き手が同じ名前を作っても上書きしない
    const existing = mine.filter(entry => entry.stamp === stamp)
    let sequence = existing.length === 0 ? 0 : Math.max(...existing.map(entry => entry.sequence)) + 1
    for (;;) {
      if (sequence > MAX_BACKUP_SEQUENCE) {
        throw new Error(`could not name a backup of "${name}": ${String(MAX_BACKUP_SEQUENCE)} backups already have the time stamp ${stamp} (is the clock stuck?)`)
      }
      const file = `${name}.${stamp}${sequence === 0 ? '' : `-${String(sequence)}`}${FILE_EXTENSION}`
      try {
        fs.copyFileSync(target, path.join(backupDir, file), fs.constants.COPYFILE_EXCL)
        break
      } catch (error) {
        if (!isErrorCode(error, 'EEXIST')) throw error
        sequence += 1
      }
    }
    pruneBackups(backupDir, name)
  }

  function write(name: string, value: T): StoreResult<T> {
      const checked = { ok: true as const, value }
      const target = filePath(name)
      const temp = `${target}.${String(process.pid)}.tmp`
      try {
        fs.mkdirSync(dir, { recursive: true })
        if (fs.existsSync(target)) backup(target, name)
        // 書き込み途中の電源断・クラッシュで文書が半端に残らないよう、一時ファイル経由で置き換える
        fs.writeFileSync(temp, `${JSON.stringify(checked.value, null, 2)}\n`, 'utf8')
        fs.renameSync(temp, target)
      } catch (error) {
        fs.rmSync(temp, { force: true })
        return { ok: false, error: { kind: 'write-failed', name, detail: describe(error) } }
      }
      return checked
  }
}

function backupStamp(timestamp: number): string {
  // 秒までだと続けての保存で衝突するので、ミリ秒まで入れる(同じミリ秒の 2 回目からは backup が番号を足す。HID-569)
  return new Date(timestamp).toISOString().replace(/[-:]/g, '').replace('.', '')
}

// stamp の 1 ミリ秒後の日時。手で置いた名前(00 月・00 日など)は Date.UTC が繰り下げて前の日時になり、9999 年の末は
// listBackups の形から外れる。そのときは同じ日時を返し、backup が番号を足して後ろに並べる(前に並べて消さないため)
function stampAfter(stamp: string): string {
  const part = (start: number, end: number) => Number(stamp.slice(start, end))
  const next = backupStamp(Date.UTC(part(0, 4), part(4, 6) - 1, part(6, 8), part(9, 11), part(11, 13), part(13, 15), part(15, 18)) + 1)
  return BACKUP_STAMP.test(next) && next > stamp ? next : stamp
}

function listBackups(backupDir: string, name: string): { file: string; stamp: string; sequence: number }[] {
  const prefix = `${name}.`
  // 同じミリ秒の 2 回目からは `-<番号>` が付く(HID-569)
  const stampPattern = /^(\d{8}T\d{9}Z)(?:-(\d+))?\.json$/
  const mine: { file: string; stamp: string; sequence: number }[] = []
  for (const file of fs.readdirSync(backupDir)) {
    if (!file.startsWith(prefix)) continue
    const match = stampPattern.exec(file.slice(prefix.length))
    if (match === null) continue
    mine.push({ file, stamp: match[1] ?? '', sequence: Number(match[2] ?? 0) })
  }
  return mine
}

function pruneBackups(backupDir: string, name: string): void {
  const mine = listBackups(backupDir, name)
  // 文字列の並びでは `-1.json` が `.json` より前に、`-10` が `-2` より前に来て新しい退避から消してしまうので、日時と番号で並べる
  mine.sort((a, b) => (a.stamp === b.stamp ? a.sequence - b.sequence : a.stamp < b.stamp ? -1 : 1))
  for (const { file } of mine.slice(0, Math.max(0, mine.length - BACKUPS_PER_NAME))) {
    fs.rmSync(path.join(backupDir, file), { force: true })
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isErrorCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}
