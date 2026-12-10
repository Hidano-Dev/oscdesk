import { describe, expect, it } from 'vitest'

import { type PadDocument, type PadDocumentEdit, type PadWidget } from '@oscdesk/shared'

import { applyPadDocumentEdit, relativeAddressProblem } from './pad-document-editor'

// パッドの文書の版 2(D-167)の編集の規則の検査。UI は命令を送って答えを描くだけ

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const newPad = (rows = 4, columns = 4): PadDocument => ({ format: 'oscdesk-pad', version: 2, rows, columns, widgets: [] })

function edit(pad: PadDocument, ...commands: PadDocumentEdit[]): PadDocument {
  return commands.reduce((current, command) => {
    const result = applyPadDocumentEdit(current, command)
    if (!result.ok) throw new Error(`refused ${command.op}: ${result.detail}`)
    return result.pad
  }, pad)
}

function refusal(pad: PadDocument, command: PadDocumentEdit): string {
  const result = applyPadDocumentEdit(pad, command)
  if (result.ok) throw new Error(`accepted ${command.op}`)
  return result.detail
}

const find = (pad: PadDocument, id: string): PadWidget => {
  const widget = pad.widgets.find(candidate => candidate.id === id)
  if (widget === undefined) throw new Error(`no widget ${id}`)
  return widget
}

describe('applyPadDocumentEdit: 部品を置く・動かす', () => {
  it('adds a valid placeholder of every kind and does not change the draft', () => {
    const pad = newPad(3, 3)
    const kinds = ['button', 'toggle', 'slider', 'select', 'number', 'text', 'color', 'composite', 'table'] as const
    const filled = edit(pad, ...kinds.map((kind, index): PadDocumentEdit => ({ op: 'addWidget', kind, row: Math.floor(index / 3), column: index % 3 })))
    expect(pad.widgets).toEqual([])
    expect(filled.widgets.map(widget => [widget.id, widget.kind])).toEqual(kinds.map((kind, index) => [`w${String(index + 1)}`, kind]))
    expect(find(filled, 'w2')).toEqual({ id: 'w2', kind: 'toggle', row: 0, column: 1, label: 'w2', address: '/pad/w2', type: 'T', resend: true })
    expect(refusal(filled, { op: 'addWidget', kind: 'button', row: 0, column: 0 })).toContain('と重なります')
    expect(refusal(filled, { op: 'addWidget', kind: 'button', row: 3, column: 0 })).toBe('格子の外には置けません')
  })

  it('adds a widget from an OSCQuery node with the overrides', () => {
    const pad = edit(newPad(), { op: 'addWidgetFromNode', row: 1, column: 2, node: { address: '/volume', type: 'f', range: [{ MIN: 0, MAX: 1 }], access: 2 } })
    expect(find(pad, 'w1')).toEqual({ id: 'w1', kind: 'slider', row: 1, column: 2, label: 'volume', address: '/volume', type: 'f', min: 0, max: 1, resend: false })
    const overridden = edit(newPad(), { op: 'addWidgetFromNode', row: 0, column: 0, node: { address: '/volume', type: 'f', range: [{ MIN: 0, MAX: 1 }], access: 2 }, kind: 'number', resend: true })
    expect(find(overridden, 'w1')).toMatchObject({ kind: 'number', resend: true })
    expect(refusal(newPad(), { op: 'addWidgetFromNode', row: 0, column: 0, node: { address: '/big', type: 'h' } })).toBe('型 h の部品はありません')
  })

  it('moves and spans a widget without overlapping others', () => {
    let pad = edit(newPad(3, 3), { op: 'addWidget', kind: 'slider', row: 0, column: 0 }, { op: 'addWidget', kind: 'button', row: 2, column: 2 })
    pad = edit(pad, { op: 'spanWidget', widget: 'w1', rowSpan: 1, columnSpan: 3 })
    expect(find(pad, 'w1')).toMatchObject({ row: 0, column: 0, columnSpan: 3 })
    expect(find(pad, 'w1')).not.toHaveProperty('rowSpan')
    expect(refusal(pad, { op: 'spanWidget', widget: 'w1', rowSpan: 3, columnSpan: 3 })).toContain('と重なります')
    expect(refusal(pad, { op: 'moveWidget', widget: 'w1', row: 0, column: 1 })).toBe('格子の外には置けません')
    pad = edit(pad, { op: 'moveWidget', widget: 'w1', row: 1, column: 0 })
    expect(find(pad, 'w1')).toMatchObject({ row: 1, column: 0 })
    expect(refusal(pad, { op: 'resize', rows: 3, columns: 2 })).toContain('格子の外に出る部品があります')
    expect(edit(pad, { op: 'removeWidget', widget: 'w2' }, { op: 'resize', rows: 2, columns: 3 })).toMatchObject({ rows: 2, columns: 3 })
  })

  it('changes the kind, keeping the place, label, color, address and resend', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'toggle', row: 0, column: 0 })
    pad = edit(pad, { op: 'setLabel', widget: 'w1', label: 'Light' }, { op: 'setColor', widget: 'w1', color: '#ff0000' }, { op: 'setAddress', widget: 'w1', address: '/light' }, { op: 'setResend', widget: 'w1', resend: false })
    const slider = edit(pad, { op: 'setKind', widget: 'w1', kind: 'slider' })
    expect(find(slider, 'w1')).toEqual({ id: 'w1', kind: 'slider', row: 0, column: 0, label: 'Light', color: '#FF0000', address: '/light', type: 'f', min: 0, max: 1, resend: false })
    expect(find(edit(slider, { op: 'setKind', widget: 'w1', kind: 'button' }), 'w1')).toEqual({ id: 'w1', kind: 'button', row: 0, column: 0, label: 'Light', color: '#FF0000', address: '/light', args: [] })
  })

  it('keeps a read-only widget read-only when its kind changes (PR #172 のレビュー)', () => {
    const pad = edit(newPad(), { op: 'addWidgetFromNode', row: 0, column: 0, node: { address: '/stats/level', type: 'f', range: [{ MIN: 0, MAX: 1 }], access: 1 } })
    expect(find(pad, 'w1')).toMatchObject({ kind: 'slider', readOnly: true, resend: false })
    const number = edit(pad, { op: 'setKind', widget: 'w1', kind: 'number' })
    expect(find(number, 'w1')).toMatchObject({ kind: 'number', address: '/stats/level', readOnly: true, resend: false })
    expect(find(edit(number, { op: 'setKind', widget: 'w1', kind: 'composite' }), 'w1')).toMatchObject({ kind: 'composite', readOnly: true, resend: false })
    // 表示だけにできないボタンへ変えると外れる(ボタンは送るだけの部品)
    expect(find(edit(number, { op: 'setKind', widget: 'w1', kind: 'button' }), 'w1')).not.toHaveProperty('readOnly')
  })

  it('pastes copied settings, keeping the id and place', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'button', row: 0, column: 0 }, { op: 'addWidget', kind: 'button', row: 1, column: 1 })
    pad = edit(pad, { op: 'pasteSettings', widget: 'w2', settings: { id: 'zz', row: 3, column: 3, kind: 'toggle', label: 'L', address: '/l', type: 'i' } })
    expect(find(pad, 'w2')).toEqual({ id: 'w2', row: 1, column: 1, kind: 'toggle', label: 'L', address: '/l', type: 'i', resend: true })
    expect(refusal(pad, { op: 'pasteSettings', widget: 'w2', settings: { kind: 'toggle', label: 'L', address: '/l', type: 'f' } })).toMatch(/^パッドとして不正です/)
  })
})

describe('applyPadDocumentEdit: ボタンとアドレス', () => {
  it('edits the fixed values of a button, including T / F', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'button', row: 0, column: 0 })
    pad = edit(pad, { op: 'addArg', widget: 'w1', type: 'i' }, { op: 'addArg', widget: 'w1', type: 'T' }, { op: 'setArgValue', widget: 'w1', index: 0, raw: '42' })
    expect(find(pad, 'w1')).toMatchObject({ args: [{ type: 'i', value: 42 }, { type: 'T' }] })
    expect(refusal(pad, { op: 'setArgValue', widget: 'w1', index: 1, raw: '1' })).toContain('値を持ちません')
    pad = edit(pad, { op: 'setArgType', widget: 'w1', index: 0, type: 'f' }, { op: 'setArgType', widget: 'w1', index: 1, type: 'F' }, { op: 'moveArg', widget: 'w1', index: 0, delta: 1 })
    expect(find(pad, 'w1')).toMatchObject({ args: [{ type: 'F' }, { type: 'f', value: 42 }] })
    expect(refusal(pad, { op: 'setArgValue', widget: 'w1', index: 1, raw: '1e300' })).toContain('float32')
    expect(refusal(edit(pad, { op: 'addWidget', kind: 'toggle', row: 1, column: 0 }), { op: 'addArg', widget: 'w2', type: 'i' })).toContain('ボタンと表のアクションだけ')
  })

  it('sets an image only on a button', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'button', row: 0, column: 0 }, { op: 'addWidget', kind: 'toggle', row: 0, column: 1 })
    pad = edit(pad, { op: 'setImage', widget: 'w1', data: PNG_1PX })
    expect(find(pad, 'w1')).toMatchObject({ image: `data:image/png;base64,${PNG_1PX}` })
    expect(refusal(pad, { op: 'setImage', widget: 'w2', data: PNG_1PX })).toBe('画像はボタンだけに付けられます')
    expect(refusal(pad, { op: 'setImage', widget: 'w1', data: 'PHN2Zy8+' })).toContain('PNG / JPEG / GIF / WebP')
  })

  it('checks absolute and relative addresses', () => {
    const pad = edit(newPad(), { op: 'addWidget', kind: 'toggle', row: 0, column: 0 })
    expect(refusal(pad, { op: 'setAddress', widget: 'w1', address: '/sys/ping' })).toBe('/sys と /oscdesk は予約されています')
    expect(relativeAddressProblem('active')).toBeNull()
    expect(relativeAddressProblem('audio/gain')).toBeNull()
    expect(relativeAddressProblem('/active')).toContain('/ で始めません')
    expect(relativeAddressProblem('a/')).toContain('末尾の /')
    expect(relativeAddressProblem('a*')).toContain('*')
  })
})

describe('applyPadDocumentEdit: 値を持つ部品', () => {
  it('reads ranges and steps typed by the widget and refuses an empty slider range', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'slider', row: 0, column: 0 })
    pad = edit(pad, { op: 'setRange', widget: 'w1', min: '-1.5', max: '2' }, { op: 'setStep', widget: 'w1', step: '0.5' })
    expect(find(pad, 'w1')).toMatchObject({ type: 'f', min: -1.5, max: 2, step: 0.5 })
    expect(refusal(pad, { op: 'setRange', widget: 'w1', min: '1', max: '1' })).toBe('最大は最小より大きくしてください')
    expect(refusal(pad, { op: 'setRange', widget: 'w1', min: null, max: '1' })).toContain('両方が要ります')
    expect(refusal(pad, { op: 'setStep', widget: 'w1', step: '0' })).toContain('0 より大きい')
    // 型を i にすると、範囲は整数へ丸め、整数でない刻みは外す
    const int = edit(pad, { op: 'setValueType', widget: 'w1', type: 'i' })
    expect(find(int, 'w1')).toEqual({ id: 'w1', kind: 'slider', row: 0, column: 0, label: 'w1', address: '/pad/w1', type: 'i', min: -1, max: 2, resend: true })
    expect(refusal(int, { op: 'setValueType', widget: 'w1', type: 's' })).toBe('スライダー の型は i / f です')
    expect(refusal(int, { op: 'setRange', widget: 'w1', min: '0.5', max: '3' })).toBe('整数を入力してください')
  })

  it('keeps the values each new type can represent when the type changes (PR #172 のレビュー)', () => {
    // f の整数の候補は i へ直してもラベルごと残り、表せない 0.5 だけが落ちる
    let select = edit(newPad(), { op: 'addWidget', kind: 'select', row: 0, column: 0 }, { op: 'setValueType', widget: 'w1', type: 'f' })
    select = edit(select,
      { op: 'setOption', widget: 'w1', index: 0, raw: '1', label: 'One' },
      { op: 'addOption', widget: 'w1', raw: '2', label: 'Two' },
      { op: 'addOption', widget: 'w1', raw: '0.5' })
    const int = edit(select, { op: 'setValueType', widget: 'w1', type: 'i' })
    expect(find(int, 'w1')).toMatchObject({ type: 'i', options: [{ value: 1, label: 'One' }, { value: 2, label: 'Two' }] })
    // i → f → s → i と戻しても値とラベルは残る
    const back = edit(int, { op: 'setValueType', widget: 'w1', type: 'f' }, { op: 'setValueType', widget: 'w1', type: 's' }, { op: 'setValueType', widget: 'w1', type: 'i' })
    expect(find(back, 'w1')).toMatchObject({ type: 'i', options: [{ value: 1, label: 'One' }, { value: 2, label: 'Two' }] })

    // 数値の入力の範囲と刻み: f の整数は i で残り、i で表せない値だけ外れる
    let number = edit(newPad(), { op: 'addWidget', kind: 'number', row: 0, column: 0 })
    number = edit(number, { op: 'setRange', widget: 'w1', min: '1', max: '1e10' }, { op: 'setStep', widget: 'w1', step: '2' })
    expect(find(edit(number, { op: 'setValueType', widget: 'w1', type: 'i' }), 'w1')).toMatchObject({ type: 'i', min: 1, step: 2 })
    expect(find(edit(number, { op: 'setValueType', widget: 'w1', type: 'i' }), 'w1')).not.toHaveProperty('max')

    // スライダーの範囲は内側の整数へ丸める
    let slider = edit(newPad(), { op: 'addWidget', kind: 'slider', row: 0, column: 0 })
    slider = edit(slider, { op: 'setRange', widget: 'w1', min: '0.5', max: '10.5' }, { op: 'setValueType', widget: 'w1', type: 'i' })
    expect(find(slider, 'w1')).toMatchObject({ type: 'i', min: 1, max: 10 })

    // ボタンの引数も値で直す(f の 1 は i の 1)
    let button = edit(newPad(), { op: 'addWidget', kind: 'button', row: 0, column: 0 })
    button = edit(button, { op: 'addArg', widget: 'w1', type: 'f' }, { op: 'setArgValue', widget: 'w1', index: 0, raw: '3' }, { op: 'setArgType', widget: 'w1', index: 0, type: 'i' })
    expect(find(button, 'w1')).toMatchObject({ args: [{ type: 'i', value: 3 }] })
    expect(find(edit(button, { op: 'setArgType', widget: 'w1', index: 0, type: 's' }), 'w1')).toMatchObject({ args: [{ type: 's', value: '3' }] })
  })

  it('allows a one-sided range on a number input', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'number', row: 0, column: 0 })
    pad = edit(pad, { op: 'setRange', widget: 'w1', min: '0', max: null })
    expect(find(pad, 'w1')).toMatchObject({ min: 0 })
    expect(find(pad, 'w1')).not.toHaveProperty('max')
    expect(refusal(pad, { op: 'setRange', widget: 'w1', min: '2', max: '1' })).toBe('最大は最小以上にしてください')
  })

  it('edits the options of a select and converts them with the type', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'select', row: 0, column: 0 })
    pad = edit(pad, { op: 'setOption', widget: 'w1', index: 0, raw: '1', label: 'One' }, { op: 'addOption', widget: 'w1', raw: 'two' }, { op: 'addOption', widget: 'w1', raw: '3' })
    expect(refusal(pad, { op: 'addOption', widget: 'w1', raw: 'two' })).toBe('候補 two は既にあります')
    const int = edit(pad, { op: 'setValueType', widget: 'w1', type: 'i' })
    expect(find(int, 'w1')).toMatchObject({ type: 'i', options: [{ value: 1, label: 'One' }, { value: 3 }] })
    const moved = edit(int, { op: 'moveOption', widget: 'w1', index: 0, delta: 1 }, { op: 'removeOption', widget: 'w1', index: 1 })
    expect(find(moved, 'w1')).toMatchObject({ options: [{ value: 3 }] })
    expect(refusal(moved, { op: 'removeOption', widget: 'w1', index: 0 })).toBe('候補は 1 つ以上要ります')
  })

  it('takes the options of a select from the target VALS, which may leave the fixed options empty (D-181)', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'select', row: 0, column: 0 })
    pad = edit(pad, { op: 'setOptionsFromTarget', widget: 'w1', optionsFromTarget: true }, { op: 'removeOption', widget: 'w1', index: 0 })
    expect(find(pad, 'w1')).toMatchObject({ options: [], optionsFromTarget: true })
    // 型を変えても固定の候補を足さない
    expect(find(edit(pad, { op: 'setValueType', widget: 'w1', type: 'i' }), 'w1')).toMatchObject({ type: 'i', options: [] })
    expect(refusal(pad, { op: 'setOptionsFromTarget', widget: 'w1', optionsFromTarget: false })).toContain('先に候補を足してください')
    const off = edit(pad, { op: 'addOption', widget: 'w1', raw: 'a' }, { op: 'setOptionsFromTarget', widget: 'w1', optionsFromTarget: false })
    expect(find(off, 'w1')).not.toHaveProperty('optionsFromTarget')
    const slider = edit(newPad(), { op: 'addWidget', kind: 'slider', row: 0, column: 0 })
    expect(refusal(slider, { op: 'setOptionsFromTarget', widget: 'w1', optionsFromTarget: true })).toContain('選択だけ')
    // 表の欄にも付けられる
    let table = edit(newPad(), { op: 'addWidget', kind: 'table', row: 0, column: 0 })
    const column = (find(table, 'w1') as Extract<PadWidget, { kind: 'table' }>).columns[0]!.id
    table = edit(table, { op: 'setKind', widget: 'w1', part: { column }, kind: 'select' }, { op: 'setOptionsFromTarget', widget: 'w1', part: { column }, optionsFromTarget: true })
    expect((find(table, 'w1') as Extract<PadWidget, { kind: 'table' }>).columns[0]).toMatchObject({ kind: 'select', optionsFromTarget: true })
  })

  it('makes a widget read-only, which never resends', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'number', row: 0, column: 0 })
    pad = edit(pad, { op: 'setReadOnly', widget: 'w1', readOnly: true })
    expect(find(pad, 'w1')).toMatchObject({ readOnly: true, resend: false })
    expect(find(edit(pad, { op: 'setReadOnly', widget: 'w1', readOnly: false }), 'w1')).not.toHaveProperty('readOnly')
    const button = edit(newPad(), { op: 'addWidget', kind: 'button', row: 0, column: 0 })
    expect(refusal(button, { op: 'setResend', widget: 'w1', resend: true })).toContain('送り直しません')
  })

  it('edits the fields of a composite', () => {
    let pad = edit(newPad(), { op: 'addWidget', kind: 'composite', row: 0, column: 0 })
    pad = edit(pad,
      { op: 'addField', widget: 'w1', kind: 'toggle' },
      { op: 'setKind', widget: 'w1', part: { field: 0 }, kind: 'slider' },
      { op: 'setLabel', widget: 'w1', part: { field: 0 }, label: 'X' },
      { op: 'setValueType', widget: 'w1', part: { field: 1 }, type: 'i' },
      { op: 'moveField', widget: 'w1', index: 0, delta: 1 })
    expect(find(pad, 'w1')).toMatchObject({ fields: [{ id: 'a2', label: 'a2', kind: 'toggle', type: 'i' }, { id: 'a1', label: 'X', kind: 'slider', type: 'f', min: 0, max: 1 }] })
    expect(refusal(pad, { op: 'setKind', widget: 'w1', part: { field: 0 }, kind: 'color' })).toContain('置けません')
    expect(refusal(pad, { op: 'setAddress', widget: 'w1', part: { field: 0 }, address: 'x' })).toContain('アドレスを持ちません')
    expect(refusal(pad, { op: 'setValueType', widget: 'w1', type: 'f' })).toContain('引数・欄を選んでください')
    expect(refusal(edit(pad, { op: 'removeField', widget: 'w1', index: 0 }), { op: 'removeField', widget: 'w1', index: 0 })).toContain('1 つ以上要ります')
  })
})

describe('applyPadDocumentEdit: 表', () => {
  const tablePad = () => edit(newPad(), { op: 'addWidget', kind: 'table', row: 0, column: 0 }, { op: 'setAddress', widget: 'w1', address: '/member' })

  it('manages UI rows with ASCII keys and display labels', () => {
    let pad = edit(tablePad(), { op: 'addRow', widget: 'w1', key: 'A1', label: 'メンバーA' }, { op: 'addRow', widget: 'w1', key: 'B2', label: '' })
    expect(refusal(pad, { op: 'addRow', widget: 'w1', key: 'メンバー', label: '' })).toContain('英数字と _ -')
    expect(refusal(pad, { op: 'addRow', widget: 'w1', key: 'A1', label: '' })).toBe('行 A1 は既にあります')
    pad = edit(pad, { op: 'moveRow', widget: 'w1', key: 'B2', delta: -1 }, { op: 'setRowLabel', widget: 'w1', key: 'B2', label: 'メンバーB' })
    expect(find(pad, 'w1')).toMatchObject({ rows: { source: 'ui', keys: [{ key: 'B2', label: 'メンバーB' }, { key: 'A1', label: 'メンバーA' }] } })
    expect(refusal(pad, { op: 'setRowSource', widget: 'w1', source: 'target' })).toContain('先に行を消してください')
    pad = edit(pad, { op: 'removeRow', widget: 'w1', key: 'A1' }, { op: 'removeRow', widget: 'w1', key: 'B2' }, { op: 'setRowSource', widget: 'w1', source: 'target' })
    expect(find(pad, 'w1')).toMatchObject({ rows: { source: 'target' } })
    expect(refusal(pad, { op: 'addRow', widget: 'w1', key: 'A', label: '' })).toContain('ターゲットが持つ行は編集できません')
  })

  it('edits columns with relative addresses, resend and bulk toggles', () => {
    let pad = edit(tablePad(),
      { op: 'addColumn', widget: 'w1', kind: 'slider' },
      { op: 'setAddress', widget: 'w1', part: { column: 'c2' }, address: 'audio/gain' },
      { op: 'setResend', widget: 'w1', part: { column: 'c2' }, resend: false },
      { op: 'setColumnBulk', widget: 'w1', column: 'c1', bulk: true },
      { op: 'setRange', widget: 'w1', part: { column: 'c2' }, min: '0', max: '2' })
    expect(find(pad, 'w1')).toMatchObject({ columns: [
      { id: 'c1', address: 'c1', kind: 'toggle', type: 'T', resend: true, bulk: true },
      { id: 'c2', address: 'audio/gain', kind: 'slider', type: 'f', min: 0, max: 2, resend: false },
    ] })
    expect(refusal(pad, { op: 'setColumnBulk', widget: 'w1', column: 'c2', bulk: true })).toContain('トグルの欄だけ')
    expect(refusal(pad, { op: 'setAddress', widget: 'w1', part: { column: 'c2' }, address: 'c1' })).toContain('ほかの欄かアクションが使っています')
    pad = edit(pad, { op: 'moveColumn', widget: 'w1', column: 'c2', delta: -1 }, { op: 'removeColumn', widget: 'w1', column: 'c1' })
    expect(find(pad, 'w1')).toMatchObject({ columns: [{ id: 'c2' }] })
    expect(refusal(pad, { op: 'removeColumn', widget: 'w1', column: 'c2' })).toContain('1 つ以上要ります')
  })

  it('edits row and all-rows actions and their fixed values', () => {
    let pad = edit(tablePad(), { op: 'addAction', widget: 'w1', scope: 'row' }, { op: 'addAction', widget: 'w1', scope: 'all' })
    pad = edit(pad,
      { op: 'setAddress', widget: 'w1', part: { action: 'act1' }, address: 'reset' },
      { op: 'setLabel', widget: 'w1', part: { action: 'act1' }, label: 'Reset' },
      { op: 'addArg', widget: 'w1', part: { action: 'act1' }, type: 's' },
      { op: 'setArgValue', widget: 'w1', part: { action: 'act1' }, index: 0, raw: 'now' },
      { op: 'setActionScope', widget: 'w1', action: 'act2', scope: 'row' })
    expect(find(pad, 'w1')).toMatchObject({ actions: [
      { id: 'act1', label: 'Reset', scope: 'row', address: 'reset', args: [{ type: 's', value: 'now' }] },
      { id: 'act2', label: 'act2', scope: 'row', address: 'act2', args: [] },
    ] })
    expect(refusal(pad, { op: 'setAddress', widget: 'w1', part: { action: 'act2' }, address: 'c1' })).toContain('ほかの欄かアクションが使っています')
    pad = edit(pad, { op: 'removeAction', widget: 'w1', action: 'act1' }, { op: 'removeAction', widget: 'w1', action: 'act2' })
    expect(find(pad, 'w1')).not.toHaveProperty('actions')
  })
})

describe('applyPadDocumentEdit: 作業コピー', () => {
  it('refuses a draft with dimensions beyond the limits quickly (PR #172 のレビュー)', () => {
    const huge = 1_000_000
    const draft = { format: 'oscdesk-pad', version: 2, rows: huge, columns: huge, widgets: [{ id: 'w1', kind: 'button', row: 0, column: 0, rowSpan: huge, columnSpan: huge, label: '', address: '/x', args: [] }] }
    const started = performance.now()
    expect(applyPadDocumentEdit(draft, { op: 'resize', rows: 2, columns: 2 }).ok).toBe(false)
    expect(applyPadDocumentEdit(draft, { op: 'spanWidget', widget: 'w1', rowSpan: 1000, columnSpan: 1000 }).ok).toBe(false)
    expect(performance.now() - started).toBeLessThan(1000)
    // 上限を超える広がり・格子の大きさの命令は、走査せずに理由を返す
    const pad = edit(newPad(), { op: 'addWidget', kind: 'button', row: 0, column: 0 })
    expect(refusal(pad, { op: 'spanWidget', widget: 'w1', rowSpan: 1000, columnSpan: 1000 })).toBe('格子の外には置けません')
    expect(refusal(pad, { op: 'resize', rows: 1000, columns: 1000 })).toContain('行数は 1〜12')
  })

  it('refuses an invalid draft and a version 1 draft', () => {
    expect(applyPadDocumentEdit({ format: 'oscdesk-pad', version: 1, rows: 1, columns: 1, buttons: [] }, { op: 'resize', rows: 2, columns: 2 }).ok).toBe(false)
    expect(refusal(newPad(), { op: 'removeWidget', widget: 'nope' })).toBe('部品 nope がありません')
  })
})

describe('column defaults while editing (HID-557)', () => {
  const withDefault: PadDocument = {
    format: 'oscdesk-pad', version: 2, rows: 1, columns: 1,
    widgets: [{
      id: 'mb', kind: 'table', row: 0, column: 0, label: '', address: '/mb', rows: { source: 'ui', keys: [] },
      columns: [{ id: 'port', kind: 'number', label: '', address: 'port', type: 'i', min: 1, max: 65535, default: 7000, resend: true }],
    }],
  }
  const column = (pad: PadDocument) => (pad.widgets[0] as Extract<PadWidget, { kind: 'table' }>).columns[0]!

  it('refuses a pasted column default that does not fit instead of dropping it silently', () => {
    const pasted = { ...withDefault.widgets[0]!, columns: [{ ...column(withDefault), id: 'p2', address: 'p2', default: 0 }] } as unknown as Record<string, unknown>
    expect(refusal(withDefault, { op: 'pasteSettings', widget: 'mb', settings: pasted })).toContain('default is out of range')
  })

  it('refuses pasted settings whose default no longer fits, even when the default value is unchanged', () => {
    const pasted = { ...withDefault.widgets[0]!, columns: [{ ...column(withDefault), max: 10 }] } as unknown as Record<string, unknown>
    expect(refusal(withDefault, { op: 'pasteSettings', widget: 'mb', settings: pasted })).toContain('default is out of range')
  })

  it('keeps a default that still fits and drops one a structural edit made stale, instead of refusing the edit', () => {
    expect(column(edit(withDefault, { op: 'setRange', widget: 'mb', part: { column: 'port' }, min: '1', max: '9000' })).default).toBe(7000)
    const select: PadDocument = { ...withDefault, widgets: [{ ...withDefault.widgets[0]!, columns: [{ id: 'kind', kind: 'select', label: '', address: 'kind', type: 's', options: [{ value: 'a' }, { value: '1' }], default: 'a', resend: true }] } as PadWidget] }
    const retyped = edit(select, { op: 'setValueType', widget: 'mb', part: { column: 'kind' }, type: 'i' })
    expect(column(retyped)).toMatchObject({ type: 'i', options: [{ value: 1 }] })
    expect(column(retyped)).not.toHaveProperty('default')
  })

  it('refuses a range or option keystroke that would make the default stale instead of dropping it (HID-561)', () => {
    // 最大を 70000 にしようと 7 を打った途中の 1 打で初めの値を消さない
    expect(refusal(withDefault, { op: 'setRange', widget: 'mb', part: { column: 'port' }, min: '1', max: '7' })).toBe('欄 port の初めの値(7000)が合わなくなります。先に初めの値を直すか外してください')
    expect(column(edit(withDefault, { op: 'setRange', widget: 'mb', part: { column: 'port' }, min: '1', max: '70000' })).default).toBe(7000)
    const select: PadDocument = { ...withDefault, widgets: [{ ...withDefault.widgets[0]!, columns: [{ id: 'kind', kind: 'select', label: '', address: 'kind', type: 's', options: [{ value: 'a' }, { value: 'b' }], default: 'a', resend: true }] } as PadWidget] }
    expect(refusal(select, { op: 'setOption', widget: 'mb', part: { column: 'kind' }, index: 0, raw: 'ab' })).toContain('欄 kind の初めの値(a)が合わなくなります')
    expect(column(edit(select, { op: 'setOption', widget: 'mb', part: { column: 'kind' }, index: 1, raw: 'c' })).default).toBe('a')
  })
})

describe('column defaults and sendValues from the Inspector (HID-561)', () => {
  const tableWith = (columns: unknown[], actions?: unknown[]): PadDocument => ({
    format: 'oscdesk-pad', version: 2, rows: 1, columns: 1,
    widgets: [{
      id: 'mb', kind: 'table', row: 0, column: 0, label: '', address: '/mb', rows: { source: 'ui', keys: [] },
      columns, ...(actions === undefined ? {} : { actions }),
    } as PadWidget],
  })
  const table = (pad: PadDocument) => pad.widgets[0] as Extract<PadWidget, { kind: 'table' }>
  const pad = tableWith([
    { id: 'on', kind: 'toggle', label: '', address: 'on', type: 'T', resend: true },
    { id: 'port', kind: 'number', label: '', address: 'port', type: 'i', min: 1, max: 65535, resend: true },
    { id: 'gain', kind: 'slider', label: '', address: 'gain', type: 'f', min: 0, max: 1, resend: true },
    { id: 'kind', kind: 'select', label: '', address: 'kind', type: 's', options: [{ value: 'a' }, { value: 'b' }], resend: true },
    { id: 'ip', kind: 'text', label: '', address: 'ip', type: 's', maxLength: 15, resend: true },
  ], [{ id: 'act1', label: '', scope: 'row', address: 'update', args: [] }])

  it('reads the typed text as the column type and stores the default', () => {
    const edited = edit(pad,
      { op: 'setColumnDefault', widget: 'mb', column: 'on', raw: 'true' },
      { op: 'setColumnDefault', widget: 'mb', column: 'port', raw: ' 7000 ' },
      { op: 'setColumnDefault', widget: 'mb', column: 'gain', raw: '0.5' },
      { op: 'setColumnDefault', widget: 'mb', column: 'kind', raw: 'b' },
      { op: 'setColumnDefault', widget: 'mb', column: 'ip', raw: '127.0.0.1' })
    expect(table(edited).columns.map(column => column.default)).toEqual([true, 7000, 0.5, 'b', '127.0.0.1'])
    expect(table(edit(edited, { op: 'setColumnDefault', widget: 'mb', column: 'on', raw: 'false' })).columns[0]!.default).toBe(false)
  })

  it('removes the default with null', () => {
    const edited = edit(pad, { op: 'setColumnDefault', widget: 'mb', column: 'port', raw: '7000' }, { op: 'setColumnDefault', widget: 'mb', column: 'port', raw: null })
    expect(table(edited).columns[1]).not.toHaveProperty('default')
  })

  it('refuses a default that does not fit the column', () => {
    expect(refusal(pad, { op: 'setColumnDefault', widget: 'mb', column: 'on', raw: 'yes' })).toContain('true か false')
    expect(refusal(pad, { op: 'setColumnDefault', widget: 'mb', column: 'port', raw: '1.5' })).toBe('整数を入力してください')
    expect(refusal(pad, { op: 'setColumnDefault', widget: 'mb', column: 'port', raw: '0' })).toContain('範囲(1〜65535)の外')
    expect(refusal(pad, { op: 'setColumnDefault', widget: 'mb', column: 'gain', raw: '2' })).toContain('範囲(0〜1)の外')
    expect(refusal(pad, { op: 'setColumnDefault', widget: 'mb', column: 'kind', raw: 'c' })).toContain('候補のどれか')
    expect(refusal(pad, { op: 'setColumnDefault', widget: 'mb', column: 'ip', raw: '1234567890123456' })).toContain('15 文字まで')
    expect(refusal(pad, { op: 'setColumnDefault', widget: 'mb', column: 'nope', raw: '1' })).toBe('欄 nope がありません')
  })

  it('switches sendValues on an action and omits it when off', () => {
    const on = edit(pad, { op: 'setActionSendValues', widget: 'mb', action: 'act1', sendValues: true })
    expect(table(on).actions![0]).toMatchObject({ sendValues: true })
    const off = edit(on, { op: 'setActionSendValues', widget: 'mb', action: 'act1', sendValues: false })
    expect(table(off).actions![0]).not.toHaveProperty('sendValues')
    expect(refusal(pad, { op: 'setActionSendValues', widget: 'mb', action: 'nope', sendValues: true })).toBe('アクション nope がありません')
  })
})
