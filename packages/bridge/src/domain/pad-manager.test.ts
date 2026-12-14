import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { migrateOscPadV1, OSC_PAD, PadDocumentStoredSchema, repairPadDocument, upgradePadDocument, type DownstreamFrame, type LockRef, type OscPad, type UpstreamFrame } from '@oscdesk/shared'

import { createPadActiveFile } from '../adapters/pad-active-file'
import { createNamedJsonStore } from '../adapters/named-json-store'
import { createPadManager, type FirePad, type FirePadBundle } from './pad-manager'
import { createPadResendSettings, type PadResendState } from './pad-resend'
import type { PersistedPadValues } from './pad-values'

const PAD: OscPad = {
  format: 'oscdesk-pad',
  version: 1,
  rows: 2,
  columns: 2,
  buttons: [
    { id: 'b1', row: 0, column: 0, label: 'Fire', address: '/fx/fire', args: [{ type: 'i', value: 1 }, { type: 's', value: 'A' }] },
  ],
}

// 一時フォルダのファイルシステムが大文字小文字を区別するか(HID-575)。テストの保管先は
// os.tmpdir() の下に作るので、同じ場所で調べる。区別しない(Windows の NTFS・macOS の既定)と
// `Live.json` と `live.json` が同じファイルになり、区別する前提のテストが成り立たない
function tmpdirIsCaseSensitive(): boolean {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'oscdesk-case-'))
  try {
    fs.writeFileSync(path.join(probe, 'CaseProbe'), '')
    return !fs.existsSync(path.join(probe, 'caseprobe'))
  } finally {
    fs.rmSync(probe, { recursive: true, force: true })
  }
}
const CASE_SENSITIVE_TMPDIR = tmpdirIsCaseSensitive()

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oscdesk-pads-'))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

function setup(fire: FirePad = vi.fn<FirePad>(() => ({ ok: true }))) {
  const publish = vi.fn<(frame: DownstreamFrame, target?: string) => void>()
  const logWarn = vi.fn()
  const store = createNamedJsonStore({ dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: vi.fn() })
  const activeStore = createPadActiveFile({ dir, fs, logWarn })
  // epoch はブリッジの起動ごとに変わる値。create のたびに別の起動として扱う
  let starts = 0
  const create = (epoch = `run${String(++starts)}`) => createPadManager({
    store, activeStore, publish, fire, logWarn, logInfo: vi.fn(), now: () => Date.UTC(2026, 9, 18, 10, 0, 0), epoch,
  })
  return { manager: create(), create, publish, store, fire, logWarn }
}

const types = (publish: ReturnType<typeof setup>['publish']) => publish.mock.calls.map(([frame, target]) => [frame.type, target])
// 採用のたびに配るフレーム(版 2 の全体・一覧・保持値の全量。D-169。版 1 の osc.pad は撤去した。D-175)
const ADOPTED = [['osc.padDocument', undefined], ['osc.padList', undefined], ['osc.padValues', undefined]]

describe('createPadManager', () => {
  it('answers a request with only the list while no pad is adopted', () => {
    const { manager, publish } = setup()
    manager.start()
    expect(manager.handleUiFrame({ v: 1, type: 'osc.padDocumentRequest' }, 'c1')).toBe(true)
    expect(publish.mock.calls).toEqual([[{ v: 1, type: 'osc.padList', names: [], active: null }, 'c1']])
  })

  it('saves, adopts and broadcasts a pad, bumping the revision on each save', () => {
    const { manager, publish } = setup()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
    expect(types(publish)).toEqual([...ADOPTED, ...ADOPTED])
    expect(publish.mock.calls[3][0]).toMatchObject({ type: 'osc.padDocument', name: 'take-01', revision: 2, version: 'run1-2', at: '2026-10-18T10:00:00.000Z', pad: migrateOscPadV1(PAD) })
    expect(publish.mock.calls[4][0]).toEqual({ v: 1, type: 'osc.padList', names: ['take-01'], active: 'take-01' })
    expect(publish.mock.calls[5][0]).toEqual({ v: 1, type: 'osc.padValues', name: 'take-01', version: 'run1-2', full: true, widgets: [], rows: [] })
  })

  it('answers instead of throwing when a pad edit fails unexpectedly', () => {
    const { manager, publish, logWarn } = setup()
    // 想定外の例外(ここでは読むと投げる作業コピー)でブリッジごと落ちないこと
    const draft = { get format(): never { throw new Error('boom') } } as unknown as Record<string, unknown>
    expect(() => manager.handleUiFrame({ v: 1, type: 'osc.padDocumentEdit', requestId: 'p3', draft, edit: { op: 'resize', rows: 1, columns: 1 } } as UpstreamFrame, 'c1')).not.toThrow()
    expect(publish.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'osc.padDocumentEdited', requestId: 'p3', result: { ok: false, detail: '編集できませんでした: boom' } })
    expect(logWarn).toHaveBeenCalled()
  })

  it('keeps the previous pad and tells only the sender why a save was refused', () => {
    const { manager, publish, store } = setup()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
    publish.mockClear()

    const bad = { ...PAD, buttons: [{ ...PAD.buttons[0]!, address: '/sys/ping' }] }
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: bad }, 'c2')
    expect(publish.mock.calls).toHaveLength(1)
    expect(publish.mock.calls[0]).toEqual([expect.objectContaining({ type: 'notice', level: 'error', code: 'pad-rejected' }), 'c2'])
    expect(store.read('take-01')).toMatchObject({ ok: true, value: migrateOscPadV1(PAD) })
  })

  it('loads a stored pad that newer rules reject by removing the parts that do not fit, and tells the requester (D-174)', () => {
    const publish = vi.fn<(frame: DownstreamFrame, target?: string) => void>()
    const logWarn = vi.fn()
    const store = createNamedJsonStore({
      dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: vi.fn(), logWarn,
      repair: (input) => {
        const repaired = repairPadDocument(input)
        return repaired === null ? null : { value: repaired.pad, repairs: repaired.repairs }
      },
    })
    const manager = createPadManager({ store, activeStore: createPadActiveFile({ dir, fs, logWarn }), publish, fire: vi.fn<FirePad>(() => ({ ok: true })), logWarn, logInfo: vi.fn(), epoch: 'run1' })
    // 前の版の規則で保存した、表の行の一覧(keysAddress)が値の部品と重なるパッド(HID-501 より前は保存できた)
    const stored = {
      format: 'oscdesk-pad', version: 2, rows: 2, columns: 2,
      widgets: [
        { id: 'members', kind: 'table', row: 0, column: 0, label: '', address: '/member', rows: { source: 'ui', keys: [{ key: 'a', label: '' }], keysAddress: '/keys' }, columns: [{ id: 'value', kind: 'number', label: '', address: 'value', type: 'i' }] },
        { id: 'n', kind: 'number', row: 1, column: 1, label: '', address: '/keys', type: 'i' },
      ],
    }
    fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify(stored))
    expect(manager.handleUiFrame({ v: 1, type: 'osc.padLoad', name: 'old' }, 'c1')).toBe(true)
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'osc.padDocument', name: 'old' }), undefined)
    expect(publish).toHaveBeenCalledWith({
      v: 1, type: 'notice', level: 'warn', code: 'pad-repaired',
      detail: 'pad "old": removed keysAddress of table "members" (keysAddress of table "members" is the address of widget "n")',
    }, 'c1')
    expect(logWarn).toHaveBeenCalledWith('(WARN, BRIDGE)', expect.stringContaining('Repaired "old" to fit the current rules'))
    // 直したパッドで書き直し、元のファイルは .backups に残す。次の読み込みでは直さない(知らせは 1 回)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'old.json'), 'utf8')).widgets[0].rows).not.toHaveProperty('keysAddress')
    const backups = fs.readdirSync(path.join(dir, '.backups'))
    expect(backups).toHaveLength(1)
    expect(JSON.parse(fs.readFileSync(path.join(dir, '.backups', backups[0]!), 'utf8'))).toEqual(stored)
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padLoad', name: 'old' }, 'c1')
    expect(publish).not.toHaveBeenCalledWith(expect.objectContaining({ code: 'pad-repaired' }), 'c1')

    // 版 1 の上書きの前の確かめの読み込みでは直さない(保存では直さない)
    fs.writeFileSync(path.join(dir, 'other.json'), JSON.stringify(stored))
    logWarn.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'other', pad: PAD }, 'c1')
    expect(logWarn).not.toHaveBeenCalledWith('(WARN, BRIDGE)', expect.stringContaining('Repaired "other"'))
    expect(store.read('other', { repair: false })).toMatchObject({ ok: true, value: migrateOscPadV1(PAD) })
  })

  it('still refuses a stored pad that cannot be repaired', () => {
    const { manager, publish } = setup()
    fs.writeFileSync(path.join(dir, 'broken.json'), JSON.stringify({ format: 'oscdesk-pad', version: 2, rows: 1, columns: 1, widgets: [{ id: 'n', kind: 'number' }] }))
    manager.handleUiFrame({ v: 1, type: 'osc.padLoad', name: 'broken' }, 'c1')
    expect(publish.mock.calls).toEqual([[expect.objectContaining({ type: 'notice', level: 'error', code: 'pad-rejected' }), 'c1']])
  })

  it('restores the last adopted pad after a restart', () => {
    const { manager, create, publish } = setup()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-02', pad: { ...PAD, rows: 3 } }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padLoad', name: 'take-01' }, 'c1')
    publish.mockClear()

    const restarted = create()
    restarted.start()
    publish.mockClear()
    restarted.handleUiFrame({ v: 1, type: 'osc.padDocumentRequest' }, 'c9')
    expect(publish.mock.calls).toEqual([
      [{ v: 1, type: 'osc.padList', names: ['take-01', 'take-02'], active: 'take-01' }, 'c9'],
      [expect.objectContaining({ type: 'osc.padDocument', name: 'take-01', revision: 1, version: 'run2-1', pad: migrateOscPadV1(PAD) }), 'c9'],
      [expect.objectContaining({ type: 'osc.padValues', name: 'take-01', full: true }), 'c9'],
    ])
  })

  it('warns when the selection file exists but cannot be read, and stays silent when it is absent', () => {
    const absent = setup()
    absent.manager.start()
    expect(absent.logWarn).not.toHaveBeenCalled()

    fs.mkdirSync(path.join(dir, '.active.json'))
    const unreadable = setup()
    unreadable.manager.start()
    expect(unreadable.logWarn).toHaveBeenCalledWith('(WARN, BRIDGE)', expect.stringContaining('Failed to read pad selection file'), expect.anything())
  })

  it('starts without a pad when the selection file is broken or names a missing pad', () => {
    fs.writeFileSync(path.join(dir, '.active.json'), '{ broken')
    const broken = setup()
    broken.manager.start()
    expect(broken.logWarn).toHaveBeenCalled()

    fs.writeFileSync(path.join(dir, '.active.json'), JSON.stringify({ format: 'oscdesk-pad-active', active: 'gone' }))
    const missing = setup()
    missing.manager.start()
    expect(missing.logWarn).toHaveBeenCalledWith('(WARN, BRIDGE)', expect.stringContaining('pad "gone" not found'))
    missing.manager.handleUiFrame({ v: 1, type: 'osc.padDocumentRequest' }, 'c1')
    expect(types(missing.publish)).toEqual([['osc.padList', 'c1']])
  })

  it('rejects loading a missing pad', () => {
    const { manager, publish } = setup()
    manager.handleUiFrame({ v: 1, type: 'osc.padLoad', name: 'nope' }, 'c1')
    expect(publish.mock.calls[0]).toEqual([expect.objectContaining({ type: 'notice', code: 'pad-rejected' }), 'c1'])
  })

  it('fires the stored address and arguments of the pressed button', () => {
    const fire = vi.fn<FirePad>(() => ({ ok: true }))
    const { manager, publish } = setup(fire)
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
    publish.mockClear()

    expect(manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'run1-1', button: 'b1' }, 'c1')).toBe(true)
    expect(fire).toHaveBeenCalledWith('/fx/fire', [{ type: 'i', value: 1 }, { type: 's', value: 'A' }], 'pad')
    expect(publish).not.toHaveBeenCalled()
  })

  it('refuses presses from a stale pad, for unknown buttons and when the core refuses to send', () => {
    const fire = vi.fn<FirePad>(() => ({ ok: false, reason: 'internal-address: /fx/fire' }))
    const { manager, publish } = setup(fire)
    manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'run1-1', button: 'b1' }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
    publish.mockClear()

    manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-02', version: 'run1-1', button: 'b1' }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'run1-1', button: 'zz' }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'run1-1', button: 'b1' }, 'c1')
    expect(publish.mock.calls.map(([frame, target]) => [frame.type === 'notice' && frame.detail, target])).toEqual([
      ['stale-pad: take-02@run1-1', 'c1'],
      ['unknown-button: zz', 'c1'],
      ['internal-address: /fx/fire', 'c1'],
    ])
    expect(fire).toHaveBeenCalledTimes(1)
  })

  it('refuses a press from the previous version after the same name was saved over', () => {
    const fire = vi.fn<FirePad>(() => ({ ok: true }))
    const { manager, publish } = setup(fire)
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
    const changed = { ...PAD, buttons: [{ ...PAD.buttons[0]!, address: '/fx/other' }] }
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: changed }, 'c2')
    publish.mockClear()

    manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'run1-1', button: 'b1' }, 'c1')
    expect(fire).not.toHaveBeenCalled()
    expect(publish.mock.calls[0]).toEqual([expect.objectContaining({ code: 'pad-press-rejected', detail: 'stale-pad: take-01@run1-1' }), 'c1'])

    manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'run1-2', button: 'b1' }, 'c1')
    expect(fire).toHaveBeenCalledWith('/fx/other', PAD.buttons[0]!.args, 'pad')
  })

  it('refuses a press from a page drawn before a bridge restart, even though revisions start over', () => {
    const fire = vi.fn<FirePad>(() => ({ ok: true }))
    const { manager, create, publish } = setup(fire)
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
    const before = publish.mock.calls.map(([frame]) => frame).find(frame => frame.type === 'osc.padDocument')
    expect(before).toMatchObject({ revision: 1, version: 'run1-1' })

    // 再起動後に別の内容で上書き保存すると、revision はまた 1 になるが版の印は違う
    const restarted = create()
    restarted.start()
    restarted.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: { ...PAD, buttons: [{ ...PAD.buttons[0]!, address: '/fx/new' }] } }, 'c2')
    publish.mockClear()

    restarted.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'run1-1', button: 'b1' }, 'c1')
    expect(fire).not.toHaveBeenCalled()
    expect(publish.mock.calls[0]).toEqual([expect.objectContaining({ code: 'pad-press-rejected', detail: 'stale-pad: take-01@run1-1' }), 'c1'])
    restarted.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'run2-2', button: 'b1' }, 'c1')
    expect(fire).toHaveBeenCalledWith('/fx/new', PAD.buttons[0]!.args, 'pad')
  })

  it('uses a random epoch per bridge instance by default', () => {
    const versionOfFirstSave = () => {
      const frames: DownstreamFrame[] = []
      const manager = createPadManager({
        store: createNamedJsonStore({ dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: vi.fn() }), activeStore: createPadActiveFile({ dir, fs }),
        publish: frame => frames.push(frame), fire: vi.fn(), logInfo: vi.fn(), logWarn: vi.fn(),
      })
      manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD }, 'c1')
      const frame = frames.find(item => item.type === 'osc.padDocument')
      return frame?.type === 'osc.padDocument' ? frame.version : ''
    }
    const [first, second] = [versionOfFirstSave(), versionOfFirstSave()]
    expect(first).toMatch(/^[0-9a-f]{12}-1$/)
    expect(second).not.toBe(first)
  })
  it('refuses to save a pad whose JSON exceeds the size limit and does not adopt one at startup', () => {
    // 1 つずつは正しい(文字列 1,024 文字 × 16 個、画像は合計 4 MiB まで)ボタンを 144 個並べ、JSON を上限より大きくする
    const image = `data:image/png;base64,${'AAAA'.repeat(Math.floor(OSC_PAD.MAX_IMAGE_BYTES / 3))}`
    const imageCount = OSC_PAD.MAX_TOTAL_IMAGE_BYTES / OSC_PAD.MAX_IMAGE_BYTES
    const big: OscPad = {
      ...PAD,
      rows: 12,
      columns: 12,
      buttons: Array.from({ length: 144 }, (_, index) => ({
        id: `b${String(index)}`, row: Math.floor(index / 12), column: index % 12, label: '', address: '/x',
        ...(index < imageCount ? { image } : {}),
        args: Array.from({ length: OSC_PAD.MAX_ARGS }, () => ({ type: 's' as const, value: 'あ'.repeat(OSC_PAD.MAX_STRING_ARG_CHARS) })),
      })),
    }
    const { manager, create, publish, logWarn } = setup()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'big', pad: big }, 'c1')
    expect(publish.mock.calls).toEqual([[expect.objectContaining({ code: 'pad-rejected', detail: expect.stringContaining('bytes as JSON') }), 'c1']])
    expect(fs.existsSync(path.join(dir, 'big.json'))).toBe(false)

    // 上限の導入前などに保存された大きなパッドが選ばれていても、起動時に採用しない
    fs.writeFileSync(path.join(dir, 'big.json'), JSON.stringify(big))
    fs.writeFileSync(path.join(dir, '.active.json'), JSON.stringify({ format: 'oscdesk-pad-active', active: 'big' }))
    const restarted = create()
    restarted.start()
    expect(logWarn).toHaveBeenCalledWith('(WARN, BRIDGE)', expect.stringContaining('bytes as JSON'))
    publish.mockClear()
    restarted.handleUiFrame({ v: 1, type: 'osc.padDocumentRequest' }, 'c2')
    expect(publish.mock.calls.map(([frame]) => frame.type)).toEqual(['osc.padList'])
  })

  it('leaves other frame types to the caller', () => {
    const { manager } = setup()
    expect(manager.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')).toBe(false)
  })
})

const V2 = {
  format: 'oscdesk-pad', version: 2, rows: 2, columns: 2,
  widgets: [
    { id: 'go', kind: 'button', row: 0, column: 0, label: 'Go', address: '/fx/go', args: [{ type: 'i', value: 1 }] },
    { id: 'level', kind: 'slider', row: 0, column: 1, label: 'Level', address: '/mixer/level', type: 'f', min: 0, max: 1 },
    { id: 'title', kind: 'text', row: 1, column: 0, label: 'Title', address: '/scene/title', type: 's', resend: false },
  ],
}

function setupV2(options: { auto?: boolean; locked?: string | null; lockedFor?: (ref: LockRef) => string | null; widgets?: unknown[]; namespace?: string[] } = {}) {
  const publish = vi.fn<(frame: DownstreamFrame, target?: string) => void>()
  const fire = vi.fn<FirePad>(() => ({ ok: true }))
  const sync = vi.fn()
  const saved = new Map<string, PersistedPadValues>()
  const valuesStore = { load: (name: string) => saved.get(name) ?? null, save: (name: string, values: PersistedPadValues) => saved.set(name, values), delete: (name: string) => { saved.delete(name) } }
  const resend = createPadResendSettings({ publish, logInfo: vi.fn() })
  if (options.auto === true) resend.handleUiFrame({ v: 1, type: 'osc.padResendSet', auto: true }, 'c0')
  const logWarn = vi.fn()
  let clock = Date.UTC(2026, 10, 27, 10, 0, 0)
  const store = createNamedJsonStore({ dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: vi.fn() })
  const create = (epoch: string) => createPadManager({
    store, activeStore: createPadActiveFile({ dir, fs }), publish, fire, valuesStore, resend, sync,
    syncTargets: selection => selection.target === 'nope' ? { ok: false, reason: 'unknown-target: nope' } : { ok: true, targets: [{ name: 'unity', host: '10.0.0.1', port: 9000 }] },
    lockedBy: refs => options.lockedFor?.(refs[0]!) ?? options.locked ?? null,
    ...(options.namespace === undefined ? {} : { namespaceAddresses: () => options.namespace ?? [] }),
    logInfo: vi.fn(), logWarn, now: () => clock, epoch,
  })
  const manager = create('run1')
  manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: options.widgets === undefined ? V2 : { ...V2, rows: 3, widgets: [...V2.widgets, ...options.widgets] } }, 'c1')
  publish.mockClear()
  return { manager, create, publish, fire, sync, saved, logWarn, store, advance: (ms: number) => { clock += ms } }
}

const set = (widget: string, value: unknown, version = 'run1-1') =>
  ({ v: 1, type: 'osc.padSet', name: 'live', version, widget, value } as unknown as UpstreamFrame)
const noticeOf = (publish: ReturnType<typeof setupV2>['publish']) => publish.mock.calls.flatMap(([frame]) => frame.type === 'notice' ? [`${frame.code}: ${frame.detail}`] : [])

describe('pad held values and sync (D-169)', () => {
  it('sends a value widget to every target, holds it and broadcasts the change', () => {
    const { manager, fire, publish, saved } = setupV2()
    manager.handleUiFrame(set('level', 0.5), 'c1')
    expect(fire).toHaveBeenCalledWith('/mixer/level', [{ type: 'f', value: 0.5 }], 'ui')
    expect(publish.mock.calls).toEqual([[{ v: 1, type: 'osc.padValues', name: 'live', version: 'run1-1', full: false, widgets: [{ widget: 'level', value: 0.5 }], rows: [] }, undefined]])
    expect(saved.get('live')).toEqual({ widgets: [{ widget: 'level', address: '/mixer/level', value: 0.5 }], rows: [] })
  })

  it('refuses stale pads, bad values, locked widgets and values the core could not send, without holding them', () => {
    const locked = setupV2({ locked: '192.168.1.5' })
    locked.manager.handleUiFrame(set('level', 0.5), 'c1')
    expect(noticeOf(locked.publish)).toEqual(['locked: locked: level by 192.168.1.5'])
    expect(locked.fire).not.toHaveBeenCalled()

    const { manager, fire, publish, saved } = setupV2()
    manager.handleUiFrame(set('level', 0.5, 'old-1'), 'c1')
    manager.handleUiFrame(set('level', 3), 'c1')
    fire.mockReturnValueOnce({ ok: false, reason: 'option-list-address: /mixer/level' })
    manager.handleUiFrame(set('level', 0.5), 'c1')
    expect(noticeOf(publish)).toEqual([
      'pad-set-rejected: stale-pad: live@old-1',
      'pad-set-rejected: out-of-range: 3 (level)',
      'pad-set-rejected: option-list-address: /mixer/level',
    ])
    expect(saved.get('live')).toBeUndefined()
  })

  it('answers a document request with the list, the v2 pad, the held values and the resend setting', () => {
    const { manager, publish } = setupV2()
    manager.handleUiFrame(set('level', 0.25), 'c1')
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padDocumentRequest' }, 'c2')
    expect(types(publish)).toEqual([['osc.padList', 'c2'], ['osc.padDocument', 'c2'], ['osc.padValues', 'c2'], ['osc.padResend', 'c2']])
    expect(publish.mock.calls[2]?.[0]).toMatchObject({ full: true, widgets: [{ widget: 'level', value: 0.25 }] })
  })

  it('restores the held values of a pad after a bridge restart, and keeps them across a save of the same pad', () => {
    const { manager, create, publish } = setupV2()
    manager.handleUiFrame(set('level', 0.25), 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: V2 }, 'c1')
    expect(publish.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'osc.padValues', full: true, version: 'run1-2', widgets: [{ widget: 'level', value: 0.25 }] })
    const restarted = create('run2')
    publish.mockClear()
    restarted.start()
    expect(publish.mock.calls.find(([frame]) => frame.type === 'osc.padValues')?.[0]).toMatchObject({ full: true, widgets: [{ widget: 'level', value: 0.25 }] })
  })

  it('refuses a save based on an older version, so a later row edit does not undo an earlier one or drop its held values (D-170)', () => {
    const table = {
      id: 'members', kind: 'table', row: 2, column: 0, label: 'M', address: '/member',
      rows: { source: 'ui', keys: [{ key: 'm01', label: 'A' }, { key: 'm02', label: 'B' }] },
      columns: [{ id: 'active', label: 'Active', address: 'active', kind: 'toggle', type: 'T' }],
    }
    const { manager, publish, saved } = setupV2({ widgets: [table] })
    manager.handleUiFrame({ v: 1, type: 'osc.padSetCell', name: 'live', version: 'run1-1', widget: 'members', key: 'm02', column: 'active', value: true } as unknown as UpstreamFrame, 'c1')
    const base = { ...V2, rows: 3, widgets: [...V2.widgets, table] }
    // 画面 A と B が同じ版(run1-1)から編集した。A の行の追加が先に保存される
    const added = { ...base, widgets: [...V2.widgets, { ...table, rows: { source: 'ui', keys: [...table.rows.keys, { key: 'm03', label: 'C' }] } }] }
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: added, baseVersion: 'run1-1' } as unknown as UpstreamFrame, 'c1')
    // B は m02 を消した古い写しを、もとの版を付けて保存しようとする
    const removed = { ...base, widgets: [...V2.widgets, { ...table, rows: { source: 'ui', keys: [table.rows.keys[0]] } }] }
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: removed, baseVersion: 'run1-1' } as unknown as UpstreamFrame, 'c2')
    expect(noticeOf(publish)).toEqual(['pad-rejected: stale-pad: live@run1-1'])
    expect(types(publish)).toEqual([['notice', 'c2']])
    // A の行も、m02 の保持値も残る
    manager.handleUiFrame({ v: 1, type: 'osc.padDocumentRequest' }, 'c2')
    const document = publish.mock.calls.find(([frame]) => frame.type === 'osc.padDocument')?.[0] as { version: string; pad: { widgets: { id: string; rows?: { keys: { key: string }[] } }[] } }
    expect(document.version).toBe('run1-2')
    expect(document.pad.widgets.find(widget => widget.id === 'members')?.rows?.keys.map(row => row.key)).toEqual(['m01', 'm02', 'm03'])
    expect(saved.get('live')?.rows).toEqual([{ widget: 'members', key: 'm02', column: 'active', address: '/member/m02/active', value: true }])
    // 今の版を付ければ保存できる
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: added, baseVersion: 'run1-2' } as unknown as UpstreamFrame, 'c2')
    expect(publish.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'osc.padValues', version: 'run1-3' })
  })

  it('accepts a save from "no pad adopted" only while no pad is adopted, so two first saves do not overwrite each other', () => {
    const { manager, publish } = setup()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'pad', pad: V2, baseVersion: null } as unknown as UpstreamFrame, 'c1')
    expect(publish.mock.calls.some(([frame]) => frame.type === 'osc.padDocument')).toBe(true)
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'pad', pad: { ...V2, rows: 3 }, baseVersion: null } as unknown as UpstreamFrame, 'c2')
    expect(noticeOf(publish)).toEqual(['pad-rejected: stale-pad: pad@none'])
    expect(types(publish)).toEqual([['notice', 'c2']])
  })

  it('drops held values that no longer fit after the pad changes', () => {
    const { manager, saved } = setupV2()
    manager.handleUiFrame(set('level', 0.25), 'c1')
    const moved = { ...V2, widgets: V2.widgets.map(widget => widget.id === 'level' ? { ...widget, address: '/mixer/other' } : widget) }
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: moved }, 'c1')
    expect(saved.get('live')).toEqual({ widgets: [], rows: [] })
  })

  it('syncs the widgets that are resent to the chosen targets and answers with the request id', () => {
    const { manager, sync, publish } = setupV2()
    manager.handleUiFrame(set('level', 0.25), 'c1')
    manager.handleUiFrame(set('title', 'A'), 'c1')
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padSync', target: 'unity', requestId: 'r1' }, 'c1')
    expect(sync).toHaveBeenCalledWith({ name: 'unity', host: '10.0.0.1', port: 9000 }, 'manual', expect.any(Function), expect.any(Function))
    // 値は送る段ごとに今の保持値から取る(同期の途中で操作された値も今の値で送る)
    const current = sync.mock.calls[0]?.[2] as () => unknown
    expect(current()).toEqual([{ address: '/mixer/level', args: [{ type: 'f', value: 0.25 }] }])
    manager.handleUiFrame(set('level', 0.75), 'c1')
    expect(current()).toEqual([{ address: '/mixer/level', args: [{ type: 'f', value: 0.75 }] }])
    expect(publish.mock.calls.filter(([frame]) => frame.type === 'notice')).toEqual([[{ v: 1, type: 'notice', level: 'info', code: 'pad-synced', detail: 'unity (10.0.0.1): 1 value(s)', requestId: 'r1' }, 'c1']])
    manager.handleUiFrame({ v: 1, type: 'osc.padSync', target: 'nope' }, 'c1')
    expect(noticeOf(publish).at(-1)).toBe('pad-sync-rejected: unknown-target: nope')
  })

  it('resends on a target start only while automatic resend is on', () => {
    const off = setupV2()
    off.manager.handleUiFrame(set('level', 0.25), 'c1')
    off.manager.onTargetStarted({ name: 'unity', host: '10.0.0.1', port: 9000 })
    expect(off.sync).not.toHaveBeenCalled()

    const on = setupV2({ auto: true })
    on.manager.handleUiFrame(set('level', 0.25), 'c1')
    on.manager.onTargetStarted({ name: 'unity', host: '10.0.0.1', port: 9000 })
    expect(on.sync).toHaveBeenCalledWith({ name: 'unity', host: '10.0.0.1', port: 9000 }, 'boot', expect.any(Function), expect.any(Function))
    expect((on.sync.mock.calls[0]?.[2] as () => unknown)()).toEqual([{ address: '/mixer/level', args: [{ type: 'f', value: 0.25 }] }])
  })

  it('keeps a startup sync unfinished until it ends, so a bridge restart in the middle retries it once (HID-499)', () => {
    const saved: PadResendState[] = []
    let stored: PadResendState | null = null
    const store = { load: () => stored, save: (state: PadResendState) => { saved.push(state); stored = state } }
    const sync = vi.fn()
    const make = () => {
      const resend = createPadResendSettings({ store, publish: vi.fn(), logInfo: vi.fn() })
      const manager = createPadManager({
        store: createNamedJsonStore({ dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: vi.fn() }),
        activeStore: createPadActiveFile({ dir, fs }), publish: vi.fn(), fire: () => ({ ok: true }), resend, sync, logInfo: vi.fn(), logWarn: vi.fn(),
      })
      return { resend, manager }
    }
    const to = { name: 'unity', host: '10.0.0.1', port: 9000 }
    const first = make()
    first.resend.handleUiFrame({ v: 1, type: 'osc.padResendSet', auto: true }, 'c0')
    expect(first.resend.observeBoot('10.0.0.1:9000', 'boot-1')).toBe(true)
    first.manager.onTargetStarted(to)
    expect(stored).toMatchObject({ unfinished: ['10.0.0.1:9000'] })

    // 送り終える前にブリッジを閉じた: 再起動後、同じ起動 ID の最初の答えで一度だけやり直す
    const second = make()
    expect(second.resend.observeBoot('10.0.0.1:9000', 'boot-1')).toBe(true)
    second.manager.onTargetStarted(to)
    expect(sync).toHaveBeenCalledTimes(2)
    expect(second.resend.observeBoot('10.0.0.1:9000', 'boot-1')).toBe(false)
    // 送り終えたら記録を外す: 次の再起動では送り直さない
    ;(sync.mock.calls[1]?.[3] as () => void)()
    expect(stored).toEqual({ auto: true, boots: [{ target: '10.0.0.1:9000', bootId: 'boot-1' }] })
    const third = make()
    expect(third.resend.observeBoot('10.0.0.1:9000', 'boot-1')).toBe(false)
  })

  it('publishes primary echoes in the widget vocabulary and warns once about a mismatch after the settle time', () => {
    const { manager, publish, logWarn, advance } = setupV2()
    manager.handleUiFrame(set('level', 0.25), 'c1')
    publish.mockClear()
    manager.handleEcho('/mixer/level', [{ type: 'f', value: 0.75 }], { name: 'unity', primary: true })
    expect(logWarn).not.toHaveBeenCalled()
    advance(2_000)
    manager.handleEcho('/mixer/level', [{ type: 'f', value: 0.75 }], { name: 'unity', primary: true })
    manager.handleEcho('/mixer/level', [{ type: 'f', value: 0.75 }], { name: 'unity', primary: true })
    expect(logWarn).toHaveBeenCalledTimes(1)
    manager.handleEcho('/mixer/level', [{ type: 'f', value: 0.75 }], { name: 'backup', primary: false })
    expect(logWarn).toHaveBeenCalledTimes(2)
    expect(types(publish)).toEqual([['osc.padEcho', undefined], ['osc.padEcho', undefined], ['osc.padEcho', undefined]])
    expect(publish.mock.calls[0]?.[0]).toEqual({ v: 1, type: 'osc.padEcho', version: 'run1-1', widgets: [{ widget: 'level', value: 0.75 }], rows: [] })
  })

  it('refuses a v1 save over a pad with value widgets', () => {
    const { manager, publish, store } = setupV2()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: PAD }, 'c1')
    expect(noticeOf(publish).at(-1)).toContain('has widgets that a version 1 pad cannot keep')
    expect(store.read('live')).toMatchObject({ ok: true, value: { version: 2, widgets: [{ id: 'go' }, { id: 'level' }, { id: 'title' }] } })
  })

  it('answers a v2 edit command to the requester only', () => {
    const { manager, publish } = setupV2()
    manager.handleUiFrame({ v: 1, type: 'osc.padDocumentEdit', requestId: 'e1', draft: V2 as unknown as Record<string, unknown>, edit: { op: 'removeWidget', widget: 'title' } } as UpstreamFrame, 'c1')
    expect(publish.mock.calls[0]?.[1]).toBe('c1')
    expect(publish.mock.calls[0]?.[0]).toMatchObject({ type: 'osc.padDocumentEdited', requestId: 'e1', result: { ok: true, pad: { widgets: [{ id: 'go' }, { id: 'level' }] } } })
  })

  it('knows the lock units of the adopted pad', () => {
    const { manager } = setupV2()
    expect(manager.isLockableRef({ widget: 'level' })).toBe(true)
    expect(manager.isLockableRef({ widget: 'go' })).toBe(false)
    expect(manager.isLockableRef({ widget: 'nope' })).toBe(false)
  })
})

describe('pad locks on every route (D-169)', () => {
  const TABLE = {
    id: 'members', kind: 'table', row: 2, column: 0, columnSpan: 2, label: '', address: '/member',
    rows: { source: 'ui', keys: [{ key: 'm01', label: 'A' }, { key: 'm02', label: 'B' }] },
    columns: [{ id: 'active', kind: 'toggle', label: '', address: 'active', type: 'i' }],
    actions: [{ id: 'reset', label: 'Reset', scope: 'all', address: 'reset', args: [{ type: 'i', value: 1 }] }],
  }
  const BUTTON = { id: 'hit', kind: 'button', row: 1, column: 1, label: '', address: '/mixer/level', args: [{ type: 'f', value: 1 }] }

  it('refuses a table action that touches a locked row, without sending to any row', () => {
    const { manager, fire, publish } = setupV2({ widgets: [TABLE], lockedFor: ref => 'key' in ref && ref.key === 'm02' ? 'other' : null })
    manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-1', widget: 'members', action: 'reset' }, 'c1')
    expect(fire).not.toHaveBeenCalled()
    expect(noticeOf(publish)).toEqual(['locked: locked: members[m02] by other'])
  })

  it('sends an all-row action of a target table to the rows found in the OSCQuery namespace too (HID-500)', () => {
    const LIGHTS = {
      id: 'lights', kind: 'table', row: 2, column: 0, columnSpan: 2, label: '', address: '/light', rows: { source: 'target' },
      columns: [{ id: 'on', kind: 'toggle', label: '', address: 'on', type: 'i' }],
      actions: [{ id: 'off', label: 'Off', scope: 'all', address: 'off', args: [{ type: 'i', value: 0 }] }],
    }
    const { manager, fire } = setupV2({ widgets: [LIGHTS], namespace: ['/light/l01/on', '/light/l02/on'] })
    manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-1', widget: 'lights', action: 'off' }, 'c1')
    expect(fire.mock.calls.map(([address]) => address)).toEqual(['/light/l01/off', '/light/l02/off'])
  })

  it('refuses a button press on the address of a locked value widget', () => {
    const { manager, fire, publish } = setupV2({ widgets: [BUTTON], lockedFor: ref => 'widget' in ref && ref.widget === 'level' ? 'other' : null })
    manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'live', version: 'run1-1', button: 'hit' }, 'c1')
    expect(fire).not.toHaveBeenCalled()
    expect(noticeOf(publish)).toEqual(['locked: locked: level by other'])
  })

  it('names the pad lock units an address touches', () => {
    const { manager } = setupV2({ widgets: [TABLE] })
    expect(manager.lockRefsOfAddress('/mixer/level')).toEqual([{ widget: 'level' }])
    expect(manager.lockRefsOfAddress('/member/m01/active')).toEqual([{ widget: 'members', key: 'm01' }])
    expect(manager.lockRefsOfAddress('/other')).toEqual([])
  })
})

describe('sync and pad adoption (D-169)', () => {
  it('gives no values to a running sync once another pad is adopted', () => {
    const { manager, sync } = setupV2()
    manager.handleUiFrame(set('level', 0.25), 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padSync', target: 'unity' }, 'c1')
    const current = sync.mock.calls[0]?.[2] as () => unknown
    expect(current()).toEqual([{ address: '/mixer/level', args: [{ type: 'f', value: 0.25 }] }])
    // 同じパッドの上書き保存でも採用が変わるので打ち切る
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: V2 }, 'c1')
    expect(current()).toBeNull()
  })

})
describe('UI-managed rows reach the target when a pad is saved, and sendValues actions (HID-557)', () => {
  const tablePad = (keys: string[], extra: Record<string, unknown> = {}) => ({
    format: 'oscdesk-pad', version: 2, rows: 2, columns: 2,
    widgets: [{
      id: 'mb', kind: 'table', row: 0, column: 0, columnSpan: 2, label: '', address: '/mb',
      rows: { source: 'ui', keys: keys.map(key => ({ key, label: key })), max: 4, keysAddress: '/mb/keys' },
      columns: [
        { id: 'host', kind: 'text', label: '', address: 'host', type: 's', default: '127.0.0.1' },
        { id: 'port', kind: 'number', label: '', address: 'port', type: 'i', min: 1, max: 65535, default: 7000, resend: false },
        { id: 'on', kind: 'toggle', label: '', address: 'on', type: 'T' },
      ],
      actions: [{ id: 'apply', label: 'Apply', scope: 'all', address: 'apply', args: [{ type: 'T' }], sendValues: true }],
      ...extra,
    }],
  })

  function setupRows(lockedFor: (ref: LockRef) => string | null = () => null) {
    const publish = vi.fn<(frame: DownstreamFrame, target?: string) => void>()
    const fire = vi.fn<FirePad>(() => ({ ok: true }))
    const fireBundle = vi.fn<FirePadBundle>(() => ({ ok: true }))
    const saved = new Map<string, PersistedPadValues>()
    const valuesStore = { load: (name: string) => saved.get(name) ?? null, save: (name: string, values: PersistedPadValues) => saved.set(name, values), delete: (name: string) => { saved.delete(name) } }
    const store = createNamedJsonStore({ dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: vi.fn() })
    const manager = createPadManager({
      store, activeStore: createPadActiveFile({ dir, fs }), publish, fire, fireBundle, valuesStore, logInfo: vi.fn(), logWarn: vi.fn(), epoch: 'run1',
      lockedBy: refs => lockedFor(refs[0]!),
    })
    const save = (pad: unknown, name = 'live') => manager.handleUiFrame({ v: 1, type: 'osc.padSave', name, pad } as UpstreamFrame, 'c1')
    return { manager, publish, fire, fireBundle, saved, save }
  }
  const sentTo = (fire: ReturnType<typeof setupRows>['fire']) => fire.mock.calls.map(([address, args]) => [address, args])

  it('does not send anything when a pad is first adopted (switching pads is not adding rows)', () => {
    const { fire, save } = setupRows()
    save(tablePad(['a']))
    expect(fire).not.toHaveBeenCalled()
  })

  it('sends the new key list and the defaults of an added row right after the save, and holds the defaults', () => {
    const { fire, save, saved, publish } = setupRows()
    save(tablePad(['a']))
    publish.mockClear()
    save(tablePad(['a', 'b']))
    expect(sentTo(fire)).toEqual([
      ['/mb/keys', [{ type: 's', value: 'a' }, { type: 's', value: 'b' }]],
      ['/mb/b/host', [{ type: 's', value: '127.0.0.1' }]],
      ['/mb/b/port', [{ type: 'i', value: 7000 }]],
    ])
    expect(saved.get('live')?.rows).toEqual([
      { widget: 'mb', key: 'b', column: 'host', address: '/mb/b/host', value: '127.0.0.1' },
      { widget: 'mb', key: 'b', column: 'port', address: '/mb/b/port', value: 7000 },
    ])
    // 送れた初めの値は、新しい版の全量の後に差分として画面へ配る(HID-564)
    const frames = publish.mock.calls.map(([frame]) => frame).filter(frame => frame.type === 'osc.padValues')
    expect(frames.map(frame => (frame as { full: boolean }).full)).toEqual([true, false])
    expect(frames[1]).toMatchObject({ rows: [{ widget: 'mb', key: 'b', column: 'host', value: '127.0.0.1' }, { widget: 'mb', key: 'b', column: 'port', value: 7000 }] })
  })

  it('sends only the key list when a row is removed or the rows are reordered, and nothing for a label change', () => {
    const { fire, save } = setupRows()
    save(tablePad(['a', 'b']))
    save(tablePad(['b']))
    save(tablePad(['b', 'c']))
    fire.mockClear()
    save(tablePad(['c', 'b']))
    expect(sentTo(fire)).toEqual([['/mb/keys', [{ type: 's', value: 'c' }, { type: 's', value: 'b' }]]])
    fire.mockClear()
    const relabeled = tablePad(['c', 'b'])
    relabeled.widgets[0]!.rows.keys[0]!.label = 'renamed'
    save(relabeled)
    expect(fire).not.toHaveBeenCalled()
  })

  it('does not overwrite a value kept from target-owned rows with the default when the table switches to UI-managed rows', () => {
    const { manager, fire, save, saved } = setupRows()
    const targetPad = tablePad([])
    targetPad.widgets[0]!.rows = { source: 'target' } as never
    save(targetPad)
    manager.handleUiFrame({ v: 1, type: 'osc.padSetCell', name: 'live', version: 'run1-1', widget: 'mb', key: 'a', column: 'port', value: 9000 } as UpstreamFrame, 'c1')
    fire.mockClear()
    save(tablePad(['a']))
    expect(sentTo(fire)).toEqual([
      ['/mb/keys', [{ type: 's', value: 'a' }]],
      ['/mb/a/host', [{ type: 's', value: '127.0.0.1' }]],
    ])
    expect(saved.get('live')?.rows.find(row => row.column === 'port')?.value).toBe(9000)
  })

  it('does not send defaults to a row another browser holds the lock of', () => {
    const { fire, save, saved } = setupRows(ref => 'key' in ref && ref.key === 'b' ? 'other' : null)
    save(tablePad(['a']))
    save(tablePad(['a', 'b', 'c']))
    expect(sentTo(fire).map(([address]) => address)).toEqual(['/mb/keys', '/mb/c/host', '/mb/c/port'])
    expect(saved.get('live')?.rows.map(row => row.key)).toEqual(['c', 'c'])
  })

  it('does not treat the key list address as a row when checking the locks of a sendValues action', () => {
    // 行のキー "keys" は keysAddress(/mb/keys)と同じ段に当たるが、一覧は行のマスではない
    const { manager, fireBundle, save, publish } = setupRows(ref => 'key' in ref && ref.key === 'keys' ? 'other' : null)
    save(tablePad([]))
    save(tablePad(['a', 'keys']))
    const row = { ...tablePad(['a', 'keys']).widgets[0]!.actions[0]!, id: 'one', scope: 'row' }
    const pad = tablePad(['a', 'keys'])
    pad.widgets[0]!.actions = [row] as typeof pad.widgets[0]['actions']
    save(pad)
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-3', widget: 'mb', action: 'one', key: 'a' }, 'c1')
    expect(publish.mock.calls.map(([frame]) => frame.type)).not.toContain('notice')
    expect(fireBundle).toHaveBeenCalledTimes(1)
  })

  it('still checks the row lock of a trigger whose address equals the key list address', () => {
    const { manager, fire, fireBundle, save, publish } = setupRows(ref => 'key' in ref && ref.key === 'a' ? 'other' : null)
    const pad = tablePad(['a'])
    pad.widgets[0]!.rows.keysAddress = '/mb/a/apply'
    pad.widgets[0]!.actions = [{ id: 'one', label: '', scope: 'row', address: 'apply', args: [{ type: 'T' }] }] as typeof pad.widgets[0]['actions']
    save(pad)
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-1', widget: 'mb', action: 'one', key: 'a' }, 'c1')
    expect(fire).not.toHaveBeenCalled()
    expect(fireBundle).not.toHaveBeenCalled()
    expect(publish.mock.calls.map(([frame]) => frame.type)).toContain('notice')
  })

  describe('one paced queue per pad (HID-564)', () => {
    const many = (count: number, actions: unknown[] = []) => {
      const pad = tablePad(Array.from({ length: count }, (_, index) => `k${String(index)}`))
      const table = pad.widgets[0]!
      table.rows.max = 1000
      if (actions.length > 0) table.actions = actions as typeof table.actions
      return pad
    }
    function setupPaced() {
      const publish = vi.fn<(frame: DownstreamFrame, target?: string) => void>()
      const fire = vi.fn<FirePad>(() => ({ ok: true }))
      const fireBundle = vi.fn<FirePadBundle>(() => ({ ok: true }))
      const logWarn = vi.fn()
      const timers: (() => void)[] = []
      const sync = vi.fn()
      let lockedKey: string | null = null
      const saved = new Map<string, PersistedPadValues>()
      const valuesStore = { load: (name: string) => saved.get(name) ?? null, save: (name: string, values: PersistedPadValues) => saved.set(name, values), delete: (name: string) => { saved.delete(name) } }
      const store = createNamedJsonStore({ dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: vi.fn() })
      const manager = createPadManager({
        store, activeStore: createPadActiveFile({ dir, fs }), publish, fire, fireBundle, valuesStore, logInfo: vi.fn(), logWarn, epoch: 'run1',
        setTimeoutFn: callback => { timers.push(callback) },
        sync, syncTargets: () => ({ ok: true, targets: [{ name: 'other-pc', host: '10.0.0.9', port: 9000 }] }),
        lockedBy: refs => refs.some(ref => 'key' in ref && ref.key === lockedKey) ? 'other' : null,
      })
      const save = (pad: unknown, name = 'live') => manager.handleUiFrame({ v: 1, type: 'osc.padSave', name, pad } as UpstreamFrame, 'c1')
      const drain = () => {
        while (timers.length > 0) timers.shift()!()
      }
      return { manager, publish, fire, fireBundle, logWarn, timers, saved, save, drain, sync, lock: (key: string | null) => { lockedKey = key } }
    }

    it('sends the first step at once and the rest later, holding only the defaults it has sent', () => {
      const { fire, timers, saved, save, drain } = setupPaced()
      save(many(0))
      save(many(40))
      // 一覧 1 件と初めの値 31 件
      expect(fire).toHaveBeenCalledTimes(32)
      expect(timers).toHaveLength(1)
      expect(saved.get('live')?.rows).toHaveLength(31)
      drain()
      expect(fire).toHaveBeenCalledTimes(81)
      expect(saved.get('live')?.rows).toHaveLength(80)
    })

    it('keeps one queue across saves: no parallel sends, no default sent twice, unsent defaults kept', () => {
      const { fire, timers, save, drain } = setupPaced()
      save(many(0))
      save(many(40))
      save(many(41))
      // 2 度目の保存は待ち行列に足すだけ(新しい列を作らない)
      expect(timers).toHaveLength(1)
      drain()
      const addresses = fire.mock.calls.map(([address]) => address)
      expect(addresses.filter(address => address === '/mb/keys')).toHaveLength(2)
      const cells = addresses.filter(address => address !== '/mb/keys')
      expect(cells).toHaveLength(82)
      expect(new Set(cells).size).toBe(82)
    })

    it('sends the value operated before its turn as operated, not the default', () => {
      const { manager, fire, save, drain } = setupPaced()
      save(many(0))
      save(many(40))
      manager.handleUiFrame({ v: 1, type: 'osc.padSetCell', name: 'live', version: 'run1-2', widget: 'mb', key: 'k39', column: 'port', value: 9000 } as UpstreamFrame, 'c1')
      drain()
      expect(fire.mock.calls.filter(([address]) => address === '/mb/k39/port').map(([, args]) => args)).toEqual([[{ type: 'i', value: 9000 }]])
    })

    it('drops the queue when a project is imported under the same name or another pad is adopted', () => {
      const { manager, fire, save, drain } = setupPaced()
      save(many(0))
      save(many(40))
      manager.importProject('live', PadDocumentStoredSchema.parse(many(40)) as never, { widgets: [], rows: [] })
      fire.mockClear()
      drain()
      expect(fire).not.toHaveBeenCalled()
      save(many(0), 'other')
      save(many(40), 'other')
      save(many(0), 'third')
      fire.mockClear()
      drain()
      expect(fire).not.toHaveBeenCalled()
    })

    it('puts the unsent defaults of the row before the trigger of a sendValues action', () => {
      const one = { id: 'one', label: '', scope: 'row', address: 'apply', args: [{ type: 'T' }], sendValues: true }
      const { manager, fireBundle, saved, save, drain, fire } = setupPaced()
      save(many(0, [one]))
      save(many(40, [one]))
      manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-2', widget: 'mb', action: 'one', key: 'k39' }, 'c1')
      expect(fireBundle.mock.calls[0]![0]).toEqual([
        { address: '/mb/keys', args: expect.any(Array) },
        { address: '/mb/k39/host', args: [{ type: 's', value: '127.0.0.1' }] },
        { address: '/mb/k39/port', args: [{ type: 'i', value: 7000 }] },
        { address: '/mb/k39/apply', args: [{ type: 'T' }] },
      ])
      expect(saved.get('live')?.rows.filter(row => row.key === 'k39')).toHaveLength(2)
      drain()
      expect(fire.mock.calls.filter(([address]) => address.startsWith('/mb/k39/'))).toHaveLength(0)
    })

    it('includes the unsent resend defaults in a sync started while the queue is still sending (PR #196 review)', () => {
      const { manager, save, sync } = setupPaced()
      save(many(0))
      save(many(40))
      manager.handleUiFrame({ v: 1, type: 'osc.padSync', target: 'other-pc' }, 'c1')
      const current = sync.mock.calls[0]![2] as () => { address: string }[]
      const addresses = current().map(message => message.address)
      // host は「送り直す」、port は外した欄。送信待ちを含めて 40 行の host がそろう
      expect(addresses.filter(address => address.endsWith('/host'))).toHaveLength(40)
      expect(addresses.filter(address => address.endsWith('/port'))).toHaveLength(0)
    })

    it('sends the new key list before the pending defaults it reroutes when the table root moves (PR #196 review)', () => {
      const { fire, save, drain } = setupPaced()
      save(many(0))
      save(many(40))
      const moved = many(40)
      moved.widgets[0]!.address = '/new'
      moved.widgets[0]!.rows.keysAddress = '/new/keys'
      fire.mockClear()
      save(moved)
      drain()
      const addresses = fire.mock.calls.map(([address]) => address)
      expect(addresses[0]).toBe('/new/keys')
      expect(addresses.slice(1).every(address => address.startsWith('/new/k'))).toBe(true)
    })

    it('drops pending defaults of removed rows before counting the room left (PR #196 review)', () => {
      const { fire, save, drain } = setupPaced()
      save(many(0))
      save(many(40))
      // 送り終える前に 40 行を消し、別のキーの 40 行に置き換える
      const replaced = tablePad(Array.from({ length: 40 }, (_, index) => `n${String(index)}`))
      replaced.widgets[0]!.rows.max = 1000
      fire.mockClear()
      save(replaced)
      drain()
      expect(fire.mock.calls.filter(([address]) => /^\/mb\/k\d/.test(address))).toHaveLength(0)
      expect(fire.mock.calls.filter(([address]) => /^\/mb\/n\d/.test(address))).toHaveLength(80)
    })

    it('sends the pending key list of the table before a cell operation on it (PR #196 review)', () => {
      const { manager, fire, save } = setupPaced()
      save(many(0))
      save(many(40))
      save(many(41))
      fire.mockClear()
      manager.handleUiFrame({ v: 1, type: 'osc.padSetCell', name: 'live', version: 'run1-3', widget: 'mb', key: 'k40', column: 'host', value: '10.0.0.5' } as UpstreamFrame, 'c1')
      expect(fire.mock.calls.map(([address]) => address)).toEqual(['/mb/keys', '/mb/k40/host'])
    })

    it('still sends an all-row action without sendValues to more rows than a bundle holds (PR #196 review)', () => {
      const all = { id: 'all', label: '', scope: 'all', address: 'apply', args: [{ type: 'T' }] }
      const { manager, fire, save, drain } = setupPaced()
      save(many(513, [all]))
      drain()
      fire.mockClear()
      manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-1', widget: 'mb', action: 'all' }, 'c1')
      expect(fire.mock.calls.filter(([address]) => address.endsWith('/apply'))).toHaveLength(513)
    })

    it('refuses a sendValues action whose unsent defaults overflow the bundle without expanding them all (PR #196 security review)', () => {
      const apply = { id: 'apply', label: '', scope: 'all', address: 'apply', args: [{ type: 'T' }], sendValues: true }
      const { manager, fireBundle, publish, save } = setupPaced()
      save(many(0, [apply]))
      save(many(300, [apply]))
      publish.mockClear()
      manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-2', widget: 'mb', action: 'apply' }, 'c1')
      expect(fireBundle).not.toHaveBeenCalled()
      expect(publish.mock.calls.map(([frame]) => frame)).toContainEqual(expect.objectContaining({ type: 'notice', code: 'pad-action-rejected' }))
    })

    it('sends the pending key list before the trigger of an action without sendValues (PR #196 review)', () => {
      const one = { id: 'one', label: '', scope: 'row', address: 'apply', args: [{ type: 'T' }] }
      const { manager, fire, save } = setupPaced()
      save(many(0, [one]))
      save(many(40, [one]))
      save(many(41, [one]))
      fire.mockClear()
      manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-3', widget: 'mb', action: 'one', key: 'k40' }, 'c1')
      expect(fire.mock.calls.map(([address]) => address)).toEqual(['/mb/keys', '/mb/k40/apply'])
    })

    it('still sends and holds a default queued before its row was locked (PR #196 review)', () => {
      const { save, drain, saved, lock } = setupPaced()
      save(many(0))
      save(many(40))
      lock('k39')
      drain()
      expect(saved.get('live')?.rows.filter(row => row.key === 'k39')).toHaveLength(2)
    })

    it('stops sending on stop, and the unsent defaults are not held', () => {
      const { manager, fire, saved, save, drain } = setupPaced()
      save(many(0))
      save(many(40))
      manager.stop()
      fire.mockClear()
      drain()
      expect(fire).not.toHaveBeenCalled()
      expect(saved.get('live')?.rows).toHaveLength(31)
    })

    it('stops looking for defaults at the held value limit and warns once', () => {
      const { logWarn, fire, save } = setupPaced()
      const big = (count: number) => {
        const columns = Array.from({ length: 16 }, (_, index) => ({ id: `c${String(index)}`, kind: 'text', label: '', address: `c${String(index)}`, type: 's', default: 'x' }))
        const table = (id: string, row: number) => ({
          id, kind: 'table', row, column: 0, columnSpan: 2, label: '', address: `/${id}`,
          rows: { source: 'ui', keys: Array.from({ length: count }, (_, index) => ({ key: `k${String(index)}`, label: '' })), max: 1000, keysAddress: `/${id}/keys` },
          columns,
        })
        return { format: 'oscdesk-pad', version: 2, rows: 2, columns: 2, widgets: [table('mb', 0), table('mc', 1)] }
      }
      save(big(0))
      save(big(1000))
      expect(logWarn.mock.calls.filter(([, message]) => String(message).includes('held value limit'))).toHaveLength(1)
      expect(fire).toHaveBeenCalledTimes(32)
    })
  })

  it('keeps an existing pad without defaults as it was: added rows get no values', () => {
    const { fire, save, saved } = setupRows()
    const plain = (keys: string[]) => {
      const pad = tablePad(keys)
      pad.widgets[0]!.columns = pad.widgets[0]!.columns.map(({ default: _default, ...column }) => column) as typeof pad.widgets[0]['columns']
      return pad
    }
    save(plain(['a']))
    save(plain(['a', 'b']))
    expect(sentTo(fire)).toEqual([['/mb/keys', [{ type: 's', value: 'a' }, { type: 's', value: 'b' }]]])
    expect(saved.get('live')?.rows ?? []).toEqual([])
  })

  it('sends the held resend values and then the fixed values of a sendValues action as one bundle', () => {
    const { manager, fire, fireBundle, save } = setupRows()
    save(tablePad([]))
    save(tablePad(['a']))
    manager.handleUiFrame({ v: 1, type: 'osc.padSetCell', name: 'live', version: 'run1-2', widget: 'mb', key: 'a', column: 'on', value: true } as UpstreamFrame, 'c1')
    fire.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padAction', name: 'live', version: 'run1-2', widget: 'mb', action: 'apply' }, 'c1')
    expect(fire).not.toHaveBeenCalled()
    expect(fireBundle.mock.calls).toEqual([[[
      { address: '/mb/keys', args: [{ type: 's', value: 'a' }] },
      { address: '/mb/a/host', args: [{ type: 's', value: '127.0.0.1' }] },
      { address: '/mb/a/on', args: [{ type: 'T' }] },
      { address: '/mb/a/apply', args: [{ type: 'T' }] },
    ], 'pad']])
  })
})

describe('deleting a saved pad (HID-568・D-185)', () => {
  it('deletes a pad that is not adopted, keeps the adopted one and broadcasts the list', () => {
    const { manager, publish, store, saved } = setupV2()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'spare', pad: V2 }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padLoad', name: 'live' }, 'c1')
    manager.handleUiFrame(set('level', 0.5, 'run1-3'), 'c1')
    saved.set('spare', { widgets: [{ widget: 'level', address: '/mixer/level', value: 0.25 }], rows: [] })
    publish.mockClear()

    manager.handleUiFrame({ v: 1, type: 'osc.padDelete', name: 'spare' }, 'c2')
    expect(store.list()).toEqual(['live'])
    expect(saved.has('spare')).toBe(false)
    expect(saved.has('live')).toBe(true)
    expect(publish.mock.calls).toEqual([
      [{ v: 1, type: 'osc.padList', names: ['live'], active: 'live' }],
      [{ v: 1, type: 'notice', level: 'info', code: 'pad-deleted', detail: 'pad "spare" deleted' }, 'c2'],
    ])
    // 採用中のパッドはそのまま操作できる
    manager.handleUiFrame(set('level', 0.75, 'run1-3'), 'c1')
    expect(noticeOf(publish).filter(notice => !notice.startsWith('pad-deleted'))).toEqual([])
    // 文書は .backups へ退避してある(手で戻せる)
    expect(fs.readdirSync(path.join(dir, '.backups')).some(file => file.startsWith('spare.'))).toBe(true)
  })

  it('un-adopts the adopted pad it deletes, forgets its values and stops its sync', () => {
    const { manager, create, publish, fire, sync, saved, store } = setupV2()
    manager.handleUiFrame(set('level', 0.5), 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padSync' }, 'c1')
    const current = sync.mock.calls[0]?.[2] as () => unknown
    expect(current()).not.toBeNull()
    publish.mockClear()
    fire.mockClear()

    manager.handleUiFrame({ v: 1, type: 'osc.padDelete', name: 'live' }, 'c1')
    expect(store.list()).toEqual([])
    expect(saved.has('live')).toBe(false)
    expect(publish.mock.calls[0]).toEqual([{ v: 1, type: 'osc.padList', names: [], active: null }])
    // 同期の途中なら次の段で打ち切る(消したパッドの値を送り続けない)
    expect(current()).toBeNull()
    // 採用なしなので、古い版の操作・押下・ロックの単位は通らず、書き出すものも無い
    manager.handleUiFrame(set('level', 0.75), 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padPress', name: 'live', version: 'run1-1', button: 'go' }, 'c1')
    expect(fire).not.toHaveBeenCalled()
    expect(manager.isLockableRef({ widget: 'level' })).toBe(false)
    expect(manager.exportProject()).toBeNull()
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padDocumentRequest' }, 'c3')
    expect(publish.mock.calls.map(([frame]) => frame.type)).toEqual(['osc.padList', 'osc.padResend'])
    // 再起動しても消したパッドを復元しに行かない(.active.json を消した)
    expect(fs.existsSync(path.join(dir, '.active.json'))).toBe(false)
    publish.mockClear()
    const restarted = create('run2')
    restarted.start()
    expect(publish).not.toHaveBeenCalled()
  })

  it('does not bring old held values back when a pad with the same name is saved again', () => {
    const { manager, publish } = setupV2()
    manager.handleUiFrame(set('level', 0.5), 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padDelete', name: 'live' }, 'c1')
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: V2 }, 'c1')
    expect(publish.mock.calls.find(([frame]) => frame.type === 'osc.padValues')?.[0]).toMatchObject({ full: true, widgets: [], rows: [] })
  })

  it('deletes only a listed name with the same case, so a case-insensitive file system cannot drop the adopted pad\'s file', () => {
    const { manager, publish, store } = setupV2()
    manager.handleUiFrame({ v: 1, type: 'osc.padDelete', name: 'LIVE' }, 'c2')
    expect(noticeOf(publish)).toEqual(['pad-delete-rejected: pad "LIVE" not found'])
    expect(store.list()).toEqual(['live'])
  })

  it('un-adopts a pad adopted under another case of the deleted file name (case-insensitive file systems, PR #201)', () => {
    // 大文字小文字を区別しないファイルシステムを模す: 名前を小文字にして保管する
    const real = createNamedJsonStore({ dir, schema: PadDocumentStoredSchema, upgrade: upgradePadDocument, logInfo: vi.fn() })
    const store = { ...real, read: (name: string, options?: { repair?: boolean }) => real.read(name.toLowerCase(), options), save: (name: string, input: unknown) => real.save(name.toLowerCase(), input) }
    const publish = vi.fn<(frame: DownstreamFrame, target?: string) => void>()
    const saved = new Map<string, PersistedPadValues>()
    const valuesStore = { load: (name: string) => saved.get(name) ?? null, save: (name: string, values: PersistedPadValues) => saved.set(name, values), delete: (name: string) => { saved.delete(name) } }
    const manager = createPadManager({ store, activeStore: createPadActiveFile({ dir, fs }), publish, fire: () => ({ ok: true }), valuesStore, logInfo: vi.fn(), logWarn: vi.fn(), epoch: 'run1' })
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'live', pad: V2 }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padLoad', name: 'LIVE' }, 'c1')
    manager.handleUiFrame({ v: 1, type: 'osc.padSet', name: 'LIVE', version: 'run1-2', widget: 'level', value: 0.5 } as unknown as UpstreamFrame, 'c1')
    expect(saved.has('LIVE')).toBe(true)
    publish.mockClear()

    manager.handleUiFrame({ v: 1, type: 'osc.padDelete', name: 'live' }, 'c1')
    expect(publish.mock.calls[0]).toEqual([{ v: 1, type: 'osc.padList', names: [], active: null }])
    expect(saved.has('LIVE')).toBe(false)
    expect(manager.exportProject()).toBeNull()
  })

  // 区別しないファイルシステムでは `live` を消すと `Live` のファイルも消える。その場合の
  // 正しい結果(採用を外す)は上の PR #201 のテストが小文字にする保管先で確かめている
  it.skipIf(!CASE_SENSITIVE_TMPDIR)('keeps a pad with another case adopted when it has its own file (case-sensitive file systems)', () => {
    const { manager, publish, store } = setupV2()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'Live', pad: V2 }, 'c1')
    publish.mockClear()
    manager.handleUiFrame({ v: 1, type: 'osc.padDelete', name: 'live' }, 'c1')
    expect(publish.mock.calls[0]).toEqual([{ v: 1, type: 'osc.padList', names: ['Live'], active: 'Live' }])
    expect(store.list()).toEqual(['Live'])
  })

  it('clears a selection file that points at the deleted pad even when its restore failed', () => {
    const { manager, publish, create } = setupV2()
    manager.handleUiFrame({ v: 1, type: 'osc.padSave', name: 'broken', pad: V2 }, 'c1')
    // 復元できないファイルにする(採用なしのまま .active.json は broken を指す)
    fs.writeFileSync(path.join(dir, 'broken.json'), '{ not json')
    const restarted = create('run2')
    restarted.start()
    expect(fs.readFileSync(path.join(dir, '.active.json'), 'utf8')).toContain('broken')
    publish.mockClear()
    restarted.handleUiFrame({ v: 1, type: 'osc.padDelete', name: 'broken' }, 'c1')
    expect(noticeOf(publish)).toEqual(['pad-deleted: pad "broken" deleted'])
    expect(fs.existsSync(path.join(dir, '.active.json'))).toBe(false)
  })

  it('tells only the sender when the pad does not exist and changes nothing', () => {
    const { manager, publish, store } = setupV2()
    manager.handleUiFrame({ v: 1, type: 'osc.padDelete', name: 'missing' }, 'c2')
    expect(publish.mock.calls).toEqual([[{ v: 1, type: 'notice', level: 'error', code: 'pad-delete-rejected', detail: 'pad "missing" not found' }, 'c2']])
    expect(store.list()).toEqual(['live'])
  })
})
