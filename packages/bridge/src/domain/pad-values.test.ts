import { describe, expect, it } from 'vitest'

import { PAD_DOCUMENT, PadDocumentSchema, type PadDocument } from '@oscdesk/shared'

import { createPadValues, holderArgs, MAX_HELD_CELLS, padArgsToOsc, uiRowChanges, withAddresses } from './pad-values'

const pad = (widgets: unknown[], rows = 4, columns = 4): PadDocument =>
  PadDocumentSchema.parse({ format: 'oscdesk-pad', version: 2, rows, columns, widgets })

const SLIDER = { id: 'level', kind: 'slider', row: 0, column: 0, label: 'Level', address: '/mixer/level', type: 'f', min: 0, max: 1 }
const NUMBER = { id: 'levelNumber', kind: 'number', row: 0, column: 1, label: 'Level', address: '/mixer/level', type: 'i', min: 0, max: 10 }
const TOGGLE = { id: 'mute', kind: 'toggle', row: 0, column: 2, label: 'Mute', address: '/mixer/mute', type: 'i', resend: false }
const TOGGLE_T = { id: 'live', kind: 'toggle', row: 0, column: 3, label: 'Live', address: '/scene/live', type: 'T' }
const SELECT = { id: 'scene', kind: 'select', row: 1, column: 0, label: 'Scene', address: '/scene/name', type: 's', options: [{ value: 'a' }, { value: 'b' }] }
const COMPOSITE = {
  id: 'pose', kind: 'composite', row: 1, column: 1, label: 'Pose', address: '/cam/pose',
  fields: [{ id: 'x', kind: 'number', label: 'x', type: 'f' }, { id: 'name', kind: 'text', label: 'n', type: 's', maxLength: 4 }],
}
const COLOR = { id: 'tint', kind: 'color', row: 1, column: 2, label: 'Tint', address: '/light/tint', type: 'ffff' }
const READ_ONLY = { id: 'meter', kind: 'number', row: 1, column: 3, label: 'Meter', address: '/meter', type: 'f', readOnly: true }
const TABLE = {
  id: 'members', kind: 'table', row: 2, column: 0, columnSpan: 4, label: 'Members', address: '/member',
  rows: { source: 'ui', keys: [{ key: 'm01', label: 'A' }, { key: 'm02', label: 'B' }], keysAddress: '/member/keys' },
  columns: [
    { id: 'active', kind: 'toggle', label: 'Active', address: 'active', type: 'i' },
    { id: 'slot', kind: 'number', label: 'Slot', address: 'slot', type: 'i', resend: false },
  ],
  actions: [{ id: 'reset', label: 'Reset', scope: 'all', address: 'reset', args: [{ type: 'i', value: 1 }] }],
}
const TARGET_TABLE = {
  id: 'lights', kind: 'table', row: 3, column: 0, label: 'Lights', address: '/light',
  rows: { source: 'target' }, columns: [{ id: 'on', kind: 'toggle', label: 'On', address: 'on', type: 'i' }],
}

const ALL = pad([SLIDER, NUMBER, TOGGLE, TOGGLE_T, SELECT, COMPOSITE, COLOR, READ_ONLY, TABLE, TARGET_TABLE])

function adopted(document = ALL) {
  const values = createPadValues()
  values.adopt(document, { widgets: [], rows: [] })
  return values
}

const commit = (result: ReturnType<ReturnType<typeof createPadValues>['set']>) => {
  if (!result.ok) throw new Error(result.reason)
  return { address: result.address, args: result.args, ...result.commit() }
}

describe('pad held values (D-169)', () => {
  it('converts each value widget by its type and range, and refuses what does not fit', () => {
    const values = adopted()
    expect(commit(values.set('level', 0.5))).toMatchObject({ address: '/mixer/level', args: [{ type: 'f', value: 0.5 }], changed: true })
    expect(commit(values.set('mute', true))).toMatchObject({ args: [{ type: 'i', value: 1 }] })
    expect(commit(values.set('scene', 'b'))).toMatchObject({ args: [{ type: 's', value: 'b' }] })
    expect(commit(values.set('pose', [1.5, 'ab']))).toMatchObject({ args: [{ type: 'f', value: 1.5 }, { type: 's', value: 'ab' }] })
    expect(commit(values.set('tint', [1, 0.5, 0, 1]))).toMatchObject({ args: [{ type: 'f', value: 1 }, { type: 'f', value: 0.5 }, { type: 'f', value: 0 }, { type: 'f', value: 1 }] })
    expect(values.set('level', 2)).toEqual({ ok: false, reason: 'out-of-range: 2 (level)' })
    expect(values.set('level', 'x')).toMatchObject({ ok: false })
    expect(values.set('scene', 'c')).toEqual({ ok: false, reason: 'not-an-option (scene)' })
    expect(values.set('pose', [1, 'toolong'])).toEqual({ ok: false, reason: 'invalid-text (pose.name)' })
    expect(values.set('pose', [1])).toMatchObject({ ok: false })
    expect(values.set('tint', [2, 0, 0, 0])).toMatchObject({ ok: false })
    // T のトグルは OSC 1.0 の T / F の型タグで送る(D-167・HID-492)
    expect(commit(values.set('live', true))).toMatchObject({ address: '/scene/live', args: [{ type: 'T' }] })
    expect(commit(values.set('live', false))).toMatchObject({ args: [{ type: 'F' }] })
    expect(values.set('meter', 1)).toEqual({ ok: false, reason: 'read-only: meter' })
    expect(values.set('members', 1)).toEqual({ ok: false, reason: 'not-a-value-widget: members' })
    expect(values.set('ghost', 1)).toEqual({ ok: false, reason: 'unknown-widget: ghost' })
  })

  it('does not hold a value until it is committed', () => {
    const values = adopted()
    const prepared = values.set('level', 0.5)
    expect(prepared.ok).toBe(true)
    expect(values.snapshot().widgets).toEqual([])
    if (prepared.ok) prepared.commit()
    expect(values.snapshot().widgets).toEqual([{ widget: 'level', address: '/mixer/level', value: 0.5 }])
    expect(commit(values.set('level', 0.5)).changed).toBe(false)
  })

  it('lets the widget placed first own an address shared by two value widgets', () => {
    const values = adopted()
    // 後の部品(i の数値)の操作は自分の値域で確かめ、持ち主(f のスライダー)の型で送って持ち主の値にする
    const sent = commit(values.set('levelNumber', 1))
    expect(sent.args).toEqual([{ type: 'f', value: 1 }])
    expect(sent.entries.widgets).toEqual([{ widget: 'level', value: 1 }, { widget: 'levelNumber', value: 1 }])
    expect(values.snapshot().widgets).toEqual([{ widget: 'level', address: '/mixer/level', value: 1 }])
    // 持ち主の値域に入らない値は通さない
    expect(values.set('levelNumber', 5)).toMatchObject({ ok: false, reason: expect.stringContaining('owner-mismatch: level') })
    expect(values.lockWidgetsOf('levelNumber')).toEqual(['levelNumber', 'level'])
    expect(values.lockWidgetsOf('level')).toEqual(['level', 'levelNumber'])
    expect(values.lockWidgetsOf('mute')).toEqual(['mute'])
  })

  it('keeps the owner value of a shared address on import even when a non-owner value comes first (PR #187 review)', () => {
    // プロジェクトファイルの並びが「持ち主でない部品 → 持ち主」でも、持ち主の値が残る
    const located = withAddresses(ALL, {
      widgets: [{ widget: 'levelNumber', value: 1 }, { widget: 'level', value: 0.9 }],
      rows: [
        { widget: 'members', key: 'm01', column: 'ghost', value: true },
        { widget: 'members', key: 'm01', column: 'active', value: true },
      ],
    })
    expect(located.widgets).toEqual([{ widget: 'level', address: '/mixer/level', value: 0.9 }])
    expect(located.rows).toEqual([{ widget: 'members', key: 'm01', column: 'active', address: '/member/m01/active', value: true }])
    const values = createPadValues()
    expect(values.adopt(ALL, located)).toBe(0)
    expect(values.snapshot().widgets).toEqual([{ widget: 'level', address: '/mixer/level', value: 0.9 }])
    // 保存値でアドレスから持ち主へ読み替える値が先に並んでも、持ち主の id の値を先に入れる
    const restored = createPadValues()
    expect(restored.adopt(ALL, {
      widgets: [{ widget: 'levelNumber', address: '/mixer/level', value: 1 }, { widget: 'level', address: '/mixer/level', value: 0.9 }],
      rows: [],
    })).toBe(1)
    expect(restored.snapshot().widgets).toEqual([{ widget: 'level', address: '/mixer/level', value: 0.9 }])
  })

  it('holds table cells per row and column, only for known rows', () => {
    const values = adopted()
    expect(commit(values.setCell('members', 'm01', 'active', true))).toMatchObject({ address: '/member/m01/active', args: [{ type: 'i', value: 1 }] })
    expect(values.setCell('members', 'm09', 'active', true)).toEqual({ ok: false, reason: 'unknown-row: members[m09]' })
    expect(values.setCell('members', 'm01', 'ghost', true)).toEqual({ ok: false, reason: 'unknown-column: members.ghost' })
    // ターゲットが持つ行のキーは形だけを見る
    expect(commit(values.setCell('lights', 'L1', 'on', false))).toMatchObject({ address: '/light/L1/on' })
    expect(values.setCell('lights', 'bad key', 'on', false)).toMatchObject({ ok: false })
    expect(values.isLockable('members', 'm01')).toBe(true)
    expect(values.isLockable('members', 'm09')).toBe(false)
    expect(values.isLockable('level')).toBe(true)
    expect(values.isLockable('members')).toBe(false)
  })

  it('refuses new target rows beyond the per-table limit and new cells beyond the held cell limit', () => {
    const values = adopted(pad([TARGET_TABLE]))
    for (let index = 0; index < PAD_DOCUMENT.MAX_TABLE_ROWS; index += 1) commit(values.setCell('lights', `k${String(index)}`, 'on', true))
    expect(values.setCell('lights', 'extra', 'on', true)).toMatchObject({ ok: false, reason: expect.stringContaining('per table') })
    // 持っている行の書き換えは通す
    expect(values.setCell('lights', 'k0', 'on', false).ok).toBe(true)

    // 全体の上限: 16 欄の表を 2 つ並べ、合計のマスを上限まで埋める
    const columns = Array.from({ length: 16 }, (_, index) => ({ id: `c${String(index)}`, kind: 'toggle', label: '', address: `c${String(index)}`, type: 'i' }))
    const wide = (id: string, row: number) => ({ id, kind: 'table', row, column: 0, label: '', address: `/${id}`, rows: { source: 'target' }, columns })
    const many = adopted(pad([wide('a', 0), wide('b', 1)]))
    let filled = 0
    for (const table of ['a', 'b']) {
      for (let row = 0; row < PAD_DOCUMENT.MAX_TABLE_ROWS && filled < MAX_HELD_CELLS; row += 1) {
        for (let column = 0; column < 16 && filled < MAX_HELD_CELLS; column += 1) {
          commit(many.setCell(table, `r${String(row)}`, `c${String(column)}`, true))
          filled += 1
        }
      }
    }
    expect(many.setCell('b', 'r999', 'c15', true)).toMatchObject({ ok: false, reason: `too-many-rows: limit ${String(MAX_HELD_CELLS)}` })
  })

  it('resends the key list first and then only the widgets and columns that are resent', () => {
    const values = adopted()
    commit(values.set('level', 0.25))
    commit(values.set('mute', true))
    commit(values.setCell('members', 'm01', 'active', true))
    commit(values.setCell('members', 'm01', 'slot', 3))
    expect(values.resendMessages()).toEqual([
      { address: '/member/keys', args: [{ type: 's', value: 'm01' }, { type: 's', value: 'm02' }] },
      { address: '/mixer/level', args: [{ type: 'f', value: 0.25 }] },
      { address: '/member/m01/active', args: [{ type: 'i', value: 1 }] },
    ])
  })

  it('restores only values that still fit the adopted pad', () => {
    const values = createPadValues()
    const dropped = values.adopt(ALL, {
      widgets: [
        { widget: 'level', address: '/mixer/level', value: 0.5 },
        // 持ち主の部品の id が変わっていても、アドレスの持ち主の型で読めれば戻す
        { widget: 'old', address: '/scene/name', value: 'a' },
        { widget: 'gone', address: '/gone', value: 1 },
        { widget: 'scene', address: '/scene/name', value: 'b' },
        { widget: 'mute', address: '/mixer/mute', value: 3 },
      ],
      rows: [
        { widget: 'members', key: 'm01', column: 'active', address: '/member/m01/active', value: true },
        { widget: 'members', key: 'm09', column: 'active', address: '/member/m09/active', value: true },
        { widget: 'members', key: 'm02', column: 'active', address: '/other/m02/active', value: true },
      ],
    })
    expect(dropped).toBe(5)
    expect(values.snapshot()).toEqual({
      // 同じアドレスに持ち主の id の値('b')があれば、そちらを先に入れる(読み替えた 'old' の値は重なりとして落とす)
      widgets: [{ widget: 'level', address: '/mixer/level', value: 0.5 }, { widget: 'scene', address: '/scene/name', value: 'b' }],
      rows: [{ widget: 'members', key: 'm01', column: 'active', address: '/member/m01/active', value: true }],
    })
    // 持ち主の id の値が無ければ、id の変わった値をアドレスの持ち主の値として戻す
    const renamed = createPadValues()
    expect(renamed.adopt(ALL, { widgets: [{ widget: 'old', address: '/scene/name', value: 'a' }], rows: [] })).toBe(0)
    expect(renamed.snapshot().widgets).toEqual([{ widget: 'scene', address: '/scene/name', value: 'a' }])
  })

  it('reads echoes in the widget vocabulary and tells whether they differ from the held value', () => {
    const values = adopted()
    commit(values.set('level', 0.5))
    expect(values.echo('/mixer/level', [{ type: 'f', value: 0.5 }])).toEqual({
      widgets: [{ widget: 'level', value: 0.5 }, { widget: 'levelNumber', value: 0.5 }],
      rows: [],
      checked: [{ unit: 'level', mismatch: false }],
    })
    expect(values.echo('/mixer/level', [{ type: 'f', value: 0.75 }]).checked).toEqual([{ unit: 'level', mismatch: true }])
    // 部品の型として読めないエコーは値を付けない
    expect(values.echo('/mixer/level', [{ type: 's', value: 'x' }]).widgets).toEqual([{ widget: 'level' }, { widget: 'levelNumber' }])
    commit(values.setCell('members', 'm01', 'active', true))
    expect(values.echo('/member/m01/active', [{ type: 'i', value: 0 }])).toEqual({
      widgets: [],
      rows: [{ widget: 'members', key: 'm01', column: 'active', value: false }],
      checked: [{ unit: 'members[m01].active', mismatch: true }],
    })
    expect(values.echo('/unknown', [])).toEqual({ widgets: [], rows: [], checked: [] })
  })

  it('reads T / F echoes for a T toggle and compares them with the held value', () => {
    const values = adopted()
    commit(values.set('live', true))
    expect(values.echo('/scene/live', [{ type: 'T' }])).toEqual({ widgets: [{ widget: 'live', value: true }], rows: [], checked: [{ unit: 'live', mismatch: false }] })
    expect(values.echo('/scene/live', [{ type: 'F' }])).toMatchObject({ widgets: [{ widget: 'live', value: false }], checked: [{ unit: 'live', mismatch: true }] })
    expect(values.resendMessages()).toContainEqual({ address: '/scene/live', args: [{ type: 'T' }] })
  })

  // Unity の受け口は T / F をエコーで i の 0 / 1 に直して返す(NormalizeForEcho。D-172)
  it('reads i 0 / 1 echoes of a T toggle as T / F, and nothing else', () => {
    const values = adopted()
    commit(values.set('live', true))
    expect(values.echo('/scene/live', [{ type: 'i', value: 1 }])).toEqual({ widgets: [{ widget: 'live', value: true }], rows: [], checked: [{ unit: 'live', mismatch: false }] })
    expect(values.echo('/scene/live', [{ type: 'i', value: 0 }])).toMatchObject({ widgets: [{ widget: 'live', value: false }], checked: [{ unit: 'live', mismatch: true }] })
    // 0 / 1 以外の i・f の 1 は読まず、食い違いとして数える
    expect(values.echo('/scene/live', [{ type: 'i', value: 2 }])).toMatchObject({ widgets: [{ widget: 'live' }], checked: [{ unit: 'live', mismatch: true }] })
    expect(values.echo('/scene/live', [{ type: 'f', value: 1 }])).toMatchObject({ widgets: [{ widget: 'live' }], checked: [{ unit: 'live', mismatch: true }] })
    // i のトグルは T / F のエコーを読まない(直すのは T のトグルだけ)
    commit(values.set('mute', true))
    expect(values.echo('/mixer/mute', [{ type: 'T' }])).toMatchObject({ widgets: [{ widget: 'mute' }], checked: [{ unit: 'mute', mismatch: true }] })
  })

  it('reads i 0 / 1 echoes as T / F in T fields of a composite and T columns of a table', () => {
    const values = adopted(pad([
      { id: 'pair', kind: 'composite', row: 0, column: 0, label: 'Pair', address: '/pair', fields: [{ id: 'on', kind: 'toggle', label: 'on', type: 'T' }, { id: 'n', kind: 'number', label: 'n', type: 'i' }] },
      { id: 'rows', kind: 'table', row: 1, column: 0, label: 'Rows', address: '/row', rows: { source: 'ui', keys: [{ key: 'a', label: 'A' }] }, columns: [{ id: 'on', kind: 'toggle', label: 'On', address: 'on', type: 'T' }] },
    ]))
    commit(values.set('pair', [true, 1]))
    expect(values.echo('/pair', [{ type: 'i', value: 1 }, { type: 'i', value: 1 }])).toEqual({ widgets: [{ widget: 'pair', value: [true, 1] }], rows: [], checked: [{ unit: 'pair', mismatch: false }] })
    // 数の欄の i は直さない
    expect(values.echo('/pair', [{ type: 'T' }, { type: 'i', value: 1 }]).checked).toEqual([{ unit: 'pair', mismatch: false }])
    commit(values.setCell('rows', 'a', 'on', false))
    expect(values.echo('/row/a/on', [{ type: 'i', value: 0 }])).toEqual({ widgets: [], rows: [{ widget: 'rows', key: 'a', column: 'on', value: false }], checked: [{ unit: 'rows[a].on', mismatch: false }] })
  })

  it('passes T / F through in fixed values', () => {
    expect(padArgsToOsc([{ type: 'T' }, { type: 'F' }, { type: 'i', value: 1 }])).toEqual({ ok: true, args: [{ type: 'T' }, { type: 'F' }, { type: 'i', value: 1 }] })
  })

  it('plans table actions for one row or for every row', () => {
    const values = adopted()
    expect(values.actionMessages('members', 'reset', undefined)).toEqual({
      ok: true,
      messages: [
        { address: '/member/m01/reset', args: [{ type: 'i', value: 1 }] },
        { address: '/member/m02/reset', args: [{ type: 'i', value: 1 }] },
      ],
      bundle: false,
      keyList: false,
    })
    expect(values.actionMessages('members', 'ghost', undefined)).toEqual({ ok: false, reason: 'unknown-action: members.ghost' })
  })

  it('sends an all-row action of a target table to held rows and to rows found in the namespace (HID-500)', () => {
    const lights = { ...TARGET_TABLE, actions: [{ id: 'off', label: 'Off', scope: 'all', address: 'off', args: [{ type: 'i', value: 0 }] }] }
    const values = adopted(pad([lights]))
    commit(values.setCell('lights', 'l09', 'on', true))
    const namespace = ['/light/l01/on', '/light/l09/on', '/light/l02/on', '/light/bad key/on', '/light/l03', '/other/l04/on']
    expect(values.actionMessages('lights', 'off', undefined, () => namespace)).toEqual({
      ok: true,
      messages: ['l09', 'l01', 'l02'].map(key => ({ address: `/light/${key}/off`, args: [{ type: 'i', value: 0 }] })),
      bundle: false,
      keyList: false,
    })
    // 名前空間を渡さなければ保持値にある行だけ
    expect(values.actionMessages('lights', 'off', undefined)).toMatchObject({ ok: true, messages: [{ address: '/light/l09/off' }] })
    // 全行は UI で管理する行と同じ数まで
    const many = Array.from({ length: PAD_DOCUMENT.MAX_TABLE_ROWS + 10 }, (_, index) => `/light/k${String(index)}/on`)
    const planned = values.actionMessages('lights', 'off', undefined, () => many)
    expect(planned.ok && planned.messages.length).toBe(PAD_DOCUMENT.MAX_TABLE_ROWS)
  })

  it('converts a value for a widget without a pad (used by the owner check)', () => {
    expect(holderArgs(PadDocumentSchema.parse({ format: 'oscdesk-pad', version: 2, rows: 1, columns: 1, widgets: [SLIDER] }).widgets[0] as never, 0.1))
      .toEqual({ ok: true, args: [{ type: 'f', value: 0.1 }] })
  })
})

describe('UI-managed rows and values sent with a table action (HID-557)', () => {
  it('refuses a sendValues action whose messages exceed the bundle message limit', () => {
    const keys = Array.from({ length: 300 }, (_, index) => `k${String(index)}`)
    const values = adopted(pad([{ ...TABLE, rows: { source: 'ui', keys: keys.map(key => ({ key, label: '' })) }, actions: [{ id: 'all', label: '', scope: 'all', address: 'go', args: [], sendValues: true }] }]))
    for (const key of keys) commit(values.setCell('members', key, 'active', true))
    expect(values.actionMessages('members', 'all', undefined)).toEqual({ ok: false, reason: 'too-many-messages: 600 (limit 512)' })
  })

  const withRows = (keys: string[], extra: Record<string, unknown> = {}) => pad([{ ...TABLE, rows: { ...TABLE.rows, keys: keys.map(key => ({ key, label: key })) }, ...extra }])
  const keyList = (...keys: string[]) => ({ address: '/member/keys', args: keys.map(value => ({ type: 's', value })) })

  it('reports the key list and the added rows when the UI-managed rows change', () => {
    expect(uiRowChanges(withRows(['m01', 'm02']), withRows(['m01', 'm03']))).toEqual({ keyLists: [keyList('m01', 'm03')], added: [{ widget: 'members', key: 'm03' }] })
    // 削除と並べ替えは一覧だけ
    expect(uiRowChanges(withRows(['m01', 'm02']), withRows(['m02']))).toEqual({ keyLists: [keyList('m02')], added: [] })
    expect(uiRowChanges(withRows(['m01', 'm02']), withRows(['m02', 'm01']))).toEqual({ keyLists: [keyList('m02', 'm01')], added: [] })
    // 行の名前だけを変えた保存では何も送らない
    const relabeled = withRows(['m01', 'm02'])
    ;(relabeled.widgets[0] as { rows: { keys: { label: string }[] } }).rows.keys[0]!.label = 'renamed'
    expect(uiRowChanges(withRows(['m01', 'm02']), relabeled)).toEqual({ keyLists: [], added: [] })
  })

  it('treats every row of a table whose root address changed as added (its held values were dropped)', () => {
    const moved = pad([{ ...TABLE, address: '/member2', rows: { ...TABLE.rows, keys: [{ key: 'm01', label: 'm01' }] } }])
    expect(uiRowChanges(withRows(['m01']), moved)).toEqual({ keyLists: [keyList('m01')], added: [{ widget: 'members', key: 'm01' }] })
  })

  it('sends a new table list only when it has rows, and never for target-owned rows', () => {
    const empty = pad([])
    expect(uiRowChanges(empty, withRows(['m01']))).toEqual({ keyLists: [keyList('m01')], added: [{ widget: 'members', key: 'm01' }] })
    expect(uiRowChanges(empty, withRows([]))).toEqual({ keyLists: [], added: [] })
    expect(uiRowChanges(empty, pad([TARGET_TABLE]))).toEqual({ keyLists: [], added: [] })
    // keysAddress の無い表も行は足す(初めの値は送る)が一覧は送らない
    const noList = (keys: string[]) => pad([{ ...TABLE, rows: { source: 'ui', keys: keys.map(key => ({ key, label: key })) } }])
    expect(uiRowChanges(noList(['m01']), noList(['m01', 'm02']))).toEqual({ keyLists: [], added: [{ widget: 'members', key: 'm02' }] })
  })

  it('puts the key list and the held resend values of the row before the fixed values of a sendValues action', () => {
    const actions = [
      { id: 'commit', label: 'Commit', scope: 'row', address: 'commit', args: [{ type: 'i', value: 1 }], sendValues: true },
      { id: 'commitAll', label: 'All', scope: 'all', address: 'commitAll', args: [], sendValues: true },
    ]
    const values = adopted(withRows(['m01', 'm02'], { actions }))
    commit(values.setCell('members', 'm01', 'active', true))
    commit(values.setCell('members', 'm01', 'slot', 3))
    commit(values.setCell('members', 'm02', 'active', false))
    expect(values.actionMessages('members', 'commit', 'm01')).toEqual({
      ok: true,
      bundle: true,
      keyList: true,
      // slot は「送り直す」が切なので載せない
      messages: [keyList('m01', 'm02'), { address: '/member/m01/active', args: [{ type: 'i', value: 1 }] }, { address: '/member/m01/commit', args: [{ type: 'i', value: 1 }] }],
    })
    expect(values.actionMessages('members', 'commitAll', undefined)).toEqual({
      ok: true,
      bundle: true,
      keyList: true,
      messages: [
        keyList('m01', 'm02'),
        { address: '/member/m01/active', args: [{ type: 'i', value: 1 }] },
        { address: '/member/m02/active', args: [{ type: 'i', value: 0 }] },
        { address: '/member/m01/commitAll', args: [] },
        { address: '/member/m02/commitAll', args: [] },
      ],
    })
  })
})

describe('select options from the target VALS (D-181)', () => {
  const MIC = { id: 'mic', kind: 'select', row: 0, column: 0, label: 'Mic', address: '/lip/mic', type: 's', options: [{ value: 'none' }], optionsFromTarget: true }
  const PAIR = { id: 'pair', kind: 'composite', row: 0, column: 1, label: 'Pair', address: '/pair', fields: [{ id: 'a', kind: 'number', label: 'a', type: 'i' }, { id: 'b', kind: 'select', label: 'b', type: 'i', options: [], optionsFromTarget: true }] }
  const MEMBERS = {
    id: 'members', kind: 'table', row: 1, column: 0, label: 'Members', address: '/member',
    rows: { source: 'target' }, columns: [{ id: 'seg', kind: 'select', label: 'Seg', address: 'segment', type: 's', options: [], optionsFromTarget: true }],
  }
  const document = pad([MIC, PAIR, MEMBERS])
  const range = (...vals: (number | string | boolean)[][]) => vals.map(values => ({ min: null, max: null, vals: values }))

  it('accepts a value from the current VALS of any target and refuses one that no target offers', () => {
    let palette = [{ address: '/lip/mic', range: range(['usb']) }, { address: '/lip/mic', range: range(['line']) }]
    const values = createPadValues({ targetPalette: () => palette })
    values.adopt(document, { widgets: [], rows: [] })
    expect(commit(values.set('mic', 'none'))).toMatchObject({ args: [{ type: 's', value: 'none' }] })
    expect(commit(values.set('mic', 'line'))).toMatchObject({ args: [{ type: 's', value: 'line' }] })
    expect(values.set('mic', 'bt')).toEqual({ ok: false, reason: 'not-an-option (mic)' })
    // ターゲットが VALS を変えると、編集し直さずに新しい候補を送れる
    palette = [{ address: '/lip/mic', range: range(['bt']) }]
    expect(commit(values.set('mic', 'bt'))).toMatchObject({ args: [{ type: 's', value: 'bt' }] })
    expect(values.set('mic', 'usb')).toEqual({ ok: false, reason: 'not-an-option (mic)' })
  })

  it('reads the VALS by argument position for a composite, and by the cell address for a table column', () => {
    const palette = [{ address: '/pair', range: [null, { min: null, max: null, vals: [7, 8] }] }, { address: '/member/m01/segment', range: range(['walk']) }]
    const values = createPadValues({ targetPalette: () => palette })
    values.adopt(document, { widgets: [], rows: [] })
    expect(commit(values.set('pair', [1, 8]))).toMatchObject({ args: [{ type: 'i', value: 1 }, { type: 'i', value: 8 }] })
    expect(values.set('pair', [1, 9])).toEqual({ ok: false, reason: 'not-an-option (pair.b)' })
    expect(commit(values.setCell('members', 'm01', 'seg', 'walk'))).toMatchObject({ address: '/member/m01/segment' })
    expect(values.setCell('members', 'm02', 'seg', 'walk')).toEqual({ ok: false, reason: 'not-an-option (seg)' })
  })

  it('keeps and resends a held value that the targets no longer offer, and reads its echo', () => {
    const values = createPadValues({ targetPalette: () => [] })
    // 起動直後(ターゲットの名前空間をまだ読んでいない)に保存した値を捨てない
    expect(values.adopt(document, { widgets: [{ widget: 'mic', address: '/lip/mic', value: 'usb' }], rows: [{ widget: 'members', key: 'm01', column: 'seg', address: '/member/m01/segment', value: 'walk' }] })).toBe(0)
    expect(values.resendMessages()).toEqual([
      { address: '/lip/mic', args: [{ type: 's', value: 'usb' }] },
      { address: '/member/m01/segment', args: [{ type: 's', value: 'walk' }] },
    ])
    expect(values.echo('/lip/mic', [{ type: 's', value: 'line' }])).toMatchObject({ widgets: [{ widget: 'mic', value: 'line' }], checked: [{ unit: 'mic', mismatch: true }] })
    // 型の合わない値は保持値に入れない
    expect(values.adopt(document, { widgets: [{ widget: 'mic', address: '/lip/mic', value: 3 }], rows: [] })).toBe(1)
  })

  it('still refuses values that do not fit the type when it does not check the target options', () => {
    const values = createPadValues({ targetPalette: () => [] })
    // i は int32 の整数、s は OSC の文字列だけ(保存した値・プロジェクトファイルから送れない値を通さない)
    expect(values.adopt(document, { widgets: [
      { widget: 'pair', address: '/pair', value: [1, 1.5] },
      { widget: 'mic', address: '/lip/mic', value: 'a\u0000b' },
    ], rows: [] })).toBe(2)
    expect(values.adopt(document, { widgets: [{ widget: 'pair', address: '/pair', value: [1, 2 ** 31] }], rows: [] })).toBe(1)
    expect(values.resendMessages()).toEqual([])
  })

  it('lets a composite change one stale target option while another stale one stays as held', () => {
    const TWO = { id: 'two', kind: 'composite', row: 0, column: 0, label: 'Two', address: '/two', fields: [
      { id: 'a', kind: 'select', label: 'a', type: 's', options: [], optionsFromTarget: true },
      { id: 'b', kind: 'select', label: 'b', type: 's', options: [], optionsFromTarget: true },
    ] }
    let palette = [{ address: '/two', range: range(['x'], ['y']) }]
    const values = createPadValues({ targetPalette: () => palette })
    values.adopt(pad([TWO]), { widgets: [], rows: [] })
    commit(values.set('two', ['x', 'y']))
    // 両方の値がターゲットの候補から消える
    palette = [{ address: '/two', range: range(['p'], ['q']) }]
    expect(commit(values.set('two', ['p', 'y']))).toMatchObject({ args: [{ type: 's', value: 'p' }, { type: 's', value: 'y' }] })
    expect(commit(values.set('two', ['p', 'q']))).toMatchObject({ args: [{ type: 's', value: 'p' }, { type: 's', value: 'q' }] })
    // 触った引数は今の候補で確かめる
    expect(values.set('two', ['x', 'q'])).toEqual({ ok: false, reason: 'not-an-option (two.a)' })
  })

  it('treats an untouched f field echoed through float32 as unchanged', () => {
    const MIX = { id: 'mix', kind: 'composite', row: 0, column: 0, label: 'Mix', address: '/mix', fields: [
      { id: 'n', kind: 'number', label: 'n', type: 'i' },
      { id: 'g', kind: 'select', label: 'g', type: 'f', options: [], optionsFromTarget: true },
    ] }
    let palette = [{ address: '/mix', range: [null, { min: null, max: null, vals: [0.1] }] }]
    const values = createPadValues({ targetPalette: () => palette })
    values.adopt(pad([MIX]), { widgets: [], rows: [] })
    commit(values.set('mix', [1, 0.1]))
    palette = [{ address: '/mix', range: [null, { min: null, max: null, vals: [0.5] }] }]
    // 画面はエコーの float32 の値(0.10000000149…)を触っていない引数に使う
    expect(commit(values.set('mix', [2, Math.fround(0.1)]))).toMatchObject({ args: [{ type: 'i', value: 2 }, { type: 'f' }] })
  })

  it('reads an f echo as the VALS candidate it rounds to', () => {
    const F_SELECT = { id: 'gain', kind: 'select', row: 0, column: 0, label: 'Gain', address: '/gain', type: 'f', options: [], optionsFromTarget: true }
    const values = createPadValues({ targetPalette: () => [{ address: '/gain', range: range([0.1, 0.2]) }] })
    values.adopt(pad([F_SELECT]), { widgets: [], rows: [] })
    expect(values.echo('/gain', [{ type: 'f', value: Math.fround(0.1) }]).widgets).toEqual([{ widget: 'gain', value: 0.1 }])
  })
})
