import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { PadDocumentStoredSchema, upgradePadDocument } from '@oscdesk/shared'

import { createNamedJsonStore } from './named-json-store'

const SAMPLE_PAD = {
  format: 'oscdesk-pad', version: 2, rows: 2, columns: 2,
  widgets: [{ id: 'fire', kind: 'button', row: 0, column: 0, label: 'Fire', address: '/fx/fire', args: [{ type: 'i', value: 1 }] }],
}
const V1_PAD = {
  format: 'oscdesk-pad', version: 1, rows: 2, columns: 2,
  buttons: [{ id: 'fire', row: 0, column: 0, label: 'Fire', address: '/fx/fire', args: [{ type: 'i', value: 1 }] }],
}

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oscdesk-pads-'))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const storeAt = (options: { dir?: string; now?: () => number } = {}) =>
  createNamedJsonStore({ dir: options.dir ?? dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: () => {}, logWarn: () => {}, ...(options.now === undefined ? {} : { now: options.now }) })

describe('createNamedJsonStore', () => {
  it('lists nothing when the folder does not exist yet', () => {
    expect(storeAt({ dir: path.join(dir, 'missing') }).list()).toEqual([])
  })

  it('saves, lists and reads back a document', () => {
    const store = storeAt()
    expect(store.save('stage', SAMPLE_PAD).ok).toBe(true)
    expect(store.list()).toEqual(['stage'])
    const read = store.read('stage')
    expect(read.ok && read.value.widgets[0]?.id).toBe('fire')
  })

  it('removes a document after keeping it as a backup, and reports a missing or invalid name (HID-568)', () => {
    const store = storeAt({ now: () => Date.UTC(2026, 11, 10, 15, 0, 0) })
    store.save('stage', SAMPLE_PAD)
    store.save('spare', SAMPLE_PAD)
    expect(store.remove('stage')).toEqual({ ok: true, value: null })
    expect(store.list()).toEqual(['spare'])
    expect(store.read('stage')).toMatchObject({ ok: false, error: { kind: 'not-found' } })
    expect(fs.readdirSync(path.join(dir, '.backups'))).toContain('stage.20261210T150000000Z.json')
    expect(store.remove('stage')).toEqual({ ok: false, error: { kind: 'not-found', name: 'stage' } })
    expect(store.remove('../spare')).toEqual({ ok: false, error: { kind: 'invalid-name', name: '../spare' } })
    expect(store.list()).toEqual(['spare'])
  })

  it('keeps the previous content as a backup on every overwrite and prunes beyond the per-name limit', () => {
    let clock = Date.UTC(2026, 9, 8, 10, 0, 0)
    const store = storeAt({ now: () => clock })
    store.save('stage', SAMPLE_PAD)
    expect(fs.existsSync(path.join(dir, '.backups'))).toBe(false)
    clock += 1000
    store.save('stage', { ...SAMPLE_PAD, rows: 3 })
    expect(fs.readdirSync(path.join(dir, '.backups'))).toEqual(['stage.20261008T100001000Z.json'])
    // 一覧にバックアップは混ざらない
    expect(store.list()).toEqual(['stage'])
    for (let i = 0; i < 30; i += 1) {
      clock += 1000
      store.save('stage', SAMPLE_PAD)
    }
    expect(fs.readdirSync(path.join(dir, '.backups'))).toHaveLength(20)
  })

  it('keeps every backup written in the same millisecond and prunes the oldest by time and number (HID-569)', () => {
    let clock = Date.UTC(2026, 11, 10, 15, 0, 0)
    const store = storeAt({ now: () => clock })
    const backups = () => fs.readdirSync(path.join(dir, '.backups')).sort()
    const content = (file: string) => (JSON.parse(fs.readFileSync(path.join(dir, '.backups', file), 'utf8')) as { rows: number }).rows
    store.save('stage', { ...SAMPLE_PAD, rows: 2 })
    store.save('stage', { ...SAMPLE_PAD, rows: 3 })
    // 保存の直後の削除: 同じミリ秒の 2 回目の退避は番号付きの別の名前になり、先の退避(rows: 2)を上書きしない
    expect(store.remove('stage').ok).toBe(true)
    expect(backups()).toEqual(['stage.20261210T150000000Z-1.json', 'stage.20261210T150000000Z.json'])
    expect(content('stage.20261210T150000000Z.json')).toBe(2)
    expect(content('stage.20261210T150000000Z-1.json')).toBe(3)

    // 上限を超えたら、文字列の並びでなく日時と番号の古い順に消す(-10 は -2 より新しい。番号の無いものが同じミリ秒で最も古い)
    for (let rows = 4; rows < 4 + 11; rows += 1) store.save('stage', { ...SAMPLE_PAD, rows: Math.min(rows, 8) })
    expect(backups()).toHaveLength(12)
    expect(backups()).toContain('stage.20261210T150000000Z-11.json')
    clock += 1
    for (let i = 0; i < 8; i += 1) store.save('stage', SAMPLE_PAD)
    expect(backups()).toHaveLength(20)
    expect(backups()).toContain('stage.20261210T150000000Z.json')
    store.save('stage', SAMPLE_PAD)
    store.save('stage', SAMPLE_PAD)
    store.save('stage', SAMPLE_PAD)
    const kept = backups()
    expect(kept).toHaveLength(20)
    expect(kept).not.toContain('stage.20261210T150000000Z.json')
    expect(kept).not.toContain('stage.20261210T150000000Z-1.json')
    expect(kept).not.toContain('stage.20261210T150000000Z-2.json')
    expect(kept).toContain('stage.20261210T150000000Z-3.json')
    expect(kept).toContain('stage.20261210T150000000Z-10.json')
    expect(kept).toContain('stage.20261210T150000001Z-8.json')
  })

  it('keeps the newest backup when the clock does not move past the per-name limit, and refuses once the numbers run out (HID-569)', () => {
    const store = storeAt({ now: () => Date.UTC(2026, 11, 10, 15, 0, 0) })
    const backupsDir = path.join(dir, '.backups')
    const version = (n: number) => ({ ...SAMPLE_PAD, widgets: [{ ...SAMPLE_PAD.widgets[0], label: `v${String(n)}` }] })
    for (let n = 1; n <= 30; n += 1) expect(store.save('stage', version(n)).ok).toBe(true)
    const kept = fs.readdirSync(backupsDir)
    expect(kept).toHaveLength(20)
    // 最後の上書きで退避した版(v29)が残っている。空いた番号に入れてすぐ消すことはない
    const labels = kept.map(file => (JSON.parse(fs.readFileSync(path.join(backupsDir, file), 'utf8')) as { widgets: { label: string }[] }).widgets[0]?.label)
    expect(labels).toContain('v29')
    expect(labels).not.toContain('v9')
    expect(kept).toContain('stage.20261210T150000000Z-28.json')

    // 時計が止まったまま番号を使い切ったら、退避できないとして保存を断り、文書を変えない
    fs.writeFileSync(path.join(backupsDir, 'stage.20261210T150000000Z-999.json'), '{}\n')
    const refused = store.save('stage', SAMPLE_PAD)
    expect(refused).toMatchObject({ ok: false, error: { kind: 'write-failed', name: 'stage' } })
    expect(!refused.ok && refused.error.kind === 'write-failed' && refused.error.detail).toContain('is the clock stuck?')
    const read = store.read('stage')
    expect(read.ok && read.value.widgets[0]?.label).toBe('v30')
  })

  it('keeps the backups written after the clock moves backwards and prunes in the order they were written (HID-571)', () => {
    let clock = Date.UTC(2026, 11, 10, 10, 0, 0)
    const store = storeAt({ now: () => clock })
    const backupsDir = path.join(dir, '.backups')
    const version = (n: number) => ({ ...SAMPLE_PAD, widgets: [{ ...SAMPLE_PAD.widgets[0], label: `v${String(n)}` }] })
    const labels = () => fs.readdirSync(backupsDir).map(file => (JSON.parse(fs.readFileSync(path.join(backupsDir, file), 'utf8')) as { widgets?: { label: string }[] }).widgets?.[0]?.label)
    // 10:00:00〜10:00:20 の保存で、v1〜v20 の 20 件の退避ができる
    for (let n = 1; n <= 21; n += 1) {
      store.save('stage', version(n))
      clock += 1000
    }
    expect(fs.readdirSync(backupsDir)).toHaveLength(20)
    expect(fs.readdirSync(backupsDir)).toContain('stage.20261210T100020000Z.json')

    // 時計が 09:59:00 に戻る。戻った後の退避は最も新しい退避の 1 ミリ秒後の名前になり、書いたそばから消されない
    clock = Date.UTC(2026, 11, 10, 9, 59, 0)
    expect(store.save('stage', version(22)).ok).toBe(true)
    expect(fs.readdirSync(backupsDir)).toContain('stage.20261210T100020001Z.json')
    expect(labels()).toContain('v21')
    expect(labels()).not.toContain('v1')
    clock += 1000
    expect(store.save('stage', version(23)).ok).toBe(true)
    expect(fs.readdirSync(backupsDir)).toContain('stage.20261210T100020002Z.json')
    expect(labels()).toEqual(expect.arrayContaining(['v21', 'v22']))
    expect(labels()).not.toContain('v2')
    expect(fs.readdirSync(backupsDir)).toHaveLength(20)

    // 時計が最も新しい退避を追い越したら、また今の時刻で名前を付ける
    clock = Date.UTC(2026, 11, 10, 10, 1, 0)
    store.save('stage', version(24))
    expect(fs.readdirSync(backupsDir)).toContain('stage.20261210T100100000Z.json')
    expect(labels()).toEqual(expect.arrayContaining(['v21', 'v22', 'v23']))

    // 最も新しい退避の名前が日時として読めない(手で置いた 00 月)なら、1 ミリ秒後を作らず同じ日時に番号を足して後ろに並べる
    fs.writeFileSync(path.join(backupsDir, 'stage.20270010T000000000Z.json'), '{}\n')
    expect(store.save('stage', version(25)).ok).toBe(true)
    expect(fs.readdirSync(backupsDir)).toContain('stage.20270010T000000000Z-1.json')
    expect(labels()).toContain('v24')
  })

  it('rejects an invalid document without touching the existing file', () => {
    const store = storeAt()
    store.save('stage', SAMPLE_PAD)
    const before = fs.readFileSync(path.join(dir, 'stage.json'), 'utf8')
    const result = store.save('stage', { ...SAMPLE_PAD, extra: true })
    expect(result.ok === false && result.error.kind).toBe('invalid-definition')
    expect(fs.readFileSync(path.join(dir, 'stage.json'), 'utf8')).toBe(before)
  })

  it.each(['../evil', 'a/b', 'a\\b', '.backups', '', 'CON', 'x.json'])('refuses the name %j', (name) => {
    const store = storeAt()
    expect(store.save(name, SAMPLE_PAD)).toMatchObject({ ok: false, error: { kind: 'invalid-name' } })
    expect(store.read(name)).toMatchObject({ ok: false, error: { kind: 'invalid-name' } })
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('reports not-found and invalid JSON, reads a BOM and rewrites an old version in the current one', () => {
    const store = storeAt()
    expect(store.read('nope')).toMatchObject({ ok: false, error: { kind: 'not-found' } })
    fs.writeFileSync(path.join(dir, 'broken.json'), '{ not json')
    expect(store.read('broken')).toMatchObject({ ok: false, error: { kind: 'invalid-json' } })
    fs.writeFileSync(path.join(dir, 'bom.json'), `﻿${JSON.stringify(SAMPLE_PAD)}`)
    expect(store.read('bom').ok).toBe(true)
    fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify(V1_PAD))
    expect(store.read('old').ok).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'old.json'), 'utf8')).version).toBe(2)
  })
})
