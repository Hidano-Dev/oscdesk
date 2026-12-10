// @vitest-environment happy-dom
// パッドの主画面(D-170)の画面との結線。main.tsx と同じ組み立てで描き、部品を押した・動かした・打ったときに送るフレーム、
// 保持値・エコーの映り方(版の照合・操作中の保護)、編集(空きマスへの追加・パレットからの配置・Inspector)、同期のタブを確かめる
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PadDocumentSchema, type PadWidget } from '@oscdesk/shared'

import { App } from './app'
import { PAD_NAME, PAD_VERSION, STAGE_PAD, padDocumentFrame, padListFrame, padValuesFrame } from './pad-test-support'
import { createAppStores } from './stores'
import { createTestLink, wireSample } from './test-support'
import { MIN_SEND_INTERVAL_MS } from './value-channel'

function mount() {
  const test = createTestLink()
  const stores = createAppStores({
    link: test.link, notices: test.notices, now: test.timers.now, setTimer: test.timers.setTimer, clearTimer: test.timers.clearTimer,
    holder: 'pad-test', randomId: () => 'r',
  })
  const container = document.createElement('div')
  document.body.append(container)
  act(() => render(<App link={test.link} notices={test.notices} {...stores} />, container))
  const receive = (frame: unknown) => act(() => test.socket().receive(frame))
  const panel = (id: string) => container.querySelector<HTMLElement>(`#panel-${id}`)!
  const widget = (id: string) => panel('pad').querySelector<HTMLElement>(`[data-widget="${id}"]`)
  const sent = (type: string) => test.socket().ofType(type)
  const input = (element: HTMLInputElement | null | undefined, value: string) => act(() => {
    if (element === null || element === undefined) throw new Error('no input')
    element.focus()
    element.value = value
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const advance = (ms: number) => act(() => {
    test.timers.advance(ms)
    stores.pad.tick()
  })
  receive(wireSample('downstream-hello'))
  receive(padListFrame())
  receive(padDocumentFrame())
  return { ...test, stores, container, receive, panel, widget, sent, input, advance }
}

const switchOf = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[aria-label="パッドを編集"]')!

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('pad main screen: run (happy-dom)', () => {
  it('draws every widget kind on the grid and sends each operation with the drawn version', () => {
    const { widget, sent } = mount()
    expect(widget('level')?.style.gridColumn).toBe('3 / span 2')

    act(() => { widget('fire')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    expect(sent('osc.padPress').at(-1)).toEqual({ v: 1, type: 'osc.padPress', name: PAD_NAME, version: PAD_VERSION, button: 'fire' })
    // 右クリックでは送らない
    act(() => { widget('fire')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 })) })
    expect(sent('osc.padPress')).toHaveLength(1)

    act(() => widget('mute')?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click())
    expect(sent('osc.padSet').at(-1)).toEqual({ v: 1, type: 'osc.padSet', name: PAD_NAME, version: PAD_VERSION, widget: 'mute', value: true, holder: 'pad-test' })

    const select = widget('mode')?.querySelector<HTMLSelectElement>('select')
    act(() => {
      select!.value = 'string:b'
      select!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(sent('osc.padSet').at(-1)).toMatchObject({ widget: 'mode', value: 'b' })
  })

  it('throttles a slider while it is held, sends the last value on release and locks the widget meanwhile', () => {
    const { widget, sent, advance } = mount()
    const slider = widget('level')?.querySelector<HTMLInputElement>('input[type="range"]')
    if (slider === null || slider === undefined) throw new Error('no slider')
    act(() => { slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    expect(sent('lock').at(-1)).toMatchObject({ ref: { widget: 'level' }, holder: 'pad-test' })
    for (const value of ['0.1', '0.2', '0.3']) {
      act(() => {
        slider.value = value
        slider.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    // 最初の値だけがすぐに出て、残りは間引く
    expect(sent('osc.padSet').map((frame) => frame.value)).toEqual([0.1])
    advance(MIN_SEND_INTERVAL_MS + 1)
    expect(sent('osc.padSet').map((frame) => frame.value)).toEqual([0.1, 0.3])
    act(() => { slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })) })
    expect(sent('unlock').at(-1)).toMatchObject({ ref: { widget: 'level' } })
  })

  it('shows held values and echoes of the drawn version only, and keeps a held control from jumping', () => {
    const { widget, receive } = mount()
    const shownLevel = () => widget('level')?.querySelector('.s-field-head .caption:last-child')?.textContent
    receive(padValuesFrame([{ widget: 'level', value: 0.5 }, { widget: 'pose', value: [1.5, true] }], [{ widget: 'members', key: 'm02', column: 'active', value: true }]))
    expect(shownLevel()).toBe('0.5')
    expect(widget('pose')?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true)
    expect(widget('members')?.querySelector<HTMLInputElement>('[data-row="m02"] input[type="checkbox"]')?.checked).toBe(true)

    // 別の版(別の端末が上書きした直後の旧い版など)の値・エコーは当てない
    receive(padValuesFrame([{ widget: 'level', value: 0.9 }], [], { version: 'epoch-0', full: false }))
    receive({ v: 1, type: 'osc.padEcho', version: 'epoch-0', widgets: [{ widget: 'level', value: 0.8 }], rows: [] })
    expect(shownLevel()).toBe('0.5')

    // 操作中はエコーで動かさない(離したら届いた値に戻る)
    const slider = widget('level')!.querySelector<HTMLInputElement>('input[type="range"]')!
    act(() => { slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    receive({ v: 1, type: 'osc.padEcho', version: PAD_VERSION, widgets: [{ widget: 'level', value: 0.25 }], rows: [] })
    expect(shownLevel()).toBe('0.5')
    act(() => { slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })) })
    expect(shownLevel()).toBe('0.25')
  })

  it('keeps an input being typed in when the same pad is adopted again, and drops it when the pad changes', () => {
    const { widget, receive, input, sent } = mount()
    const count = () => widget('count')!.querySelector<HTMLInputElement>('input')!
    input(count(), '7')
    // 同じ内容の再採用(版だけが進む)では作り直さない。続く確定は新しい版で送る
    receive(padDocumentFrame(STAGE_PAD, { version: 'epoch-2', revision: 2 }))
    expect(count().value).toBe('7')
    act(() => { count().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(sent('osc.padSet').at(-1)).toMatchObject({ widget: 'count', value: 7, version: 'epoch-2' })

    // 範囲の外は送らずに理由を出す
    input(count(), '11')
    act(() => { count().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(sent('osc.padSet')).toHaveLength(1)
    expect(widget('count')?.textContent).toContain('10 以下にしてください')

    // 内容の違うパッドに替わったら作り直す(旧い部品の打ちかけを新しい部品へ持ち込まない)
    const changed = { ...STAGE_PAD, widgets: STAGE_PAD.widgets.filter((item) => item.id !== 'count') }
    receive(padDocumentFrame(changed, { version: 'epoch-3', revision: 3 }))
    expect(widget('count')).toBeNull()
  })

  it('drops an input being typed in when a project import replaces the values of the same pad (PR #187 review)', () => {
    const { widget, receive, input, sent } = mount()
    const count = () => widget('count')!.querySelector<HTMLInputElement>('input')!
    const before = count()
    input(before, '7')
    // 同じ内容のパッドの取り込み: 版だけが進む再採用と、置き換えた保持値の全量
    receive({ ...padDocumentFrame(STAGE_PAD, { version: 'epoch-2', revision: 2 }), replaced: true })
    // 文書を採用した時点で部品を作り直す。値の全量が届く前の blur でも、前の欄の打ちかけの文字は送らない
    expect(count()).not.toBe(before)
    act(() => { before.dispatchEvent(new FocusEvent('blur')) })
    act(() => { count().dispatchEvent(new FocusEvent('blur')) })
    receive(padValuesFrame([{ widget: 'count', value: 3 }], [], { version: 'epoch-2' }))
    expect(count().value).toBe('3')
    act(() => { count().dispatchEvent(new FocusEvent('blur')) })
    expect(sent('osc.padSet')).toEqual([])
  })

  it('names the rows of a target table by the DESCRIPTION of the row node, and falls back to the key (D-179)', () => {
    const { widget, receive } = mount()
    const members = STAGE_PAD.widgets.find((item) => item.id === 'members')!
    receive(padDocumentFrame({ ...STAGE_PAD, widgets: STAGE_PAD.widgets.map((item) => item === members ? { ...item, rows: { source: 'target' } } as PadWidget : item) }, { version: 'v2' }))
    const frame = wireSample('downstream-osc-query-targets')
    if (frame.type !== 'osc.queryTargets') throw new Error('not targets')
    const first = frame.targets[0]!
    const cell = (address: string, description: string | null = null) => ({ ...first.palette[0]!, address, description })
    receive({
      ...frame,
      targets: [{
        ...first,
        // m07 は入れ物の行のノードの説明、m09 は行のノード自体が書ける項目でその説明、m08 は説明なし
        palette: [cell('/member/m07/active', '有効'), cell('/member/m08/active'), cell('/member/m09'), cell('/member/m09/active')].map((item, index) => index === 2 ? { ...item, description: '鈴木' } : item),
        descriptions: [{ address: '/member', description: 'メンバー' }, { address: '/member/m07', description: '山田' }],
      }],
    })
    const name = (key: string) => widget('members')?.querySelector(`[data-row="${key}"] .pad-row-name`)?.textContent
    expect(name('m07')).toBe('山田')
    expect(name('m09')).toBe('鈴木')
    expect(name('m08')).toBe('m08')
    // 説明を出すときはキーも添える(同じ名前の行を見分けられるように)
    expect(widget('members')?.querySelector('[data-row="m07"] .caption')?.textContent).toBe('m07')
    // 説明の無い古いブリッジのフレームでもキーで出す
    receive({ ...frame, targets: [{ ...first, palette: [cell('/member/m07/active')], descriptions: undefined }] })
    expect(name('m07')).toBe('m07')
  })

  it('sends table cells, row actions, the bulk toggle and UI row edits', () => {
    const { widget, sent, receive, container } = mount()
    const table = widget('members')!
    act(() => table.querySelector<HTMLInputElement>('[data-row="m01"] input[type="checkbox"]')?.click())
    expect(sent('osc.padSetCell').at(-1)).toEqual({ v: 1, type: 'osc.padSetCell', name: PAD_NAME, version: PAD_VERSION, widget: 'members', key: 'm01', column: 'active', value: true, holder: 'pad-test' })

    act(() => [...table.querySelectorAll<HTMLButtonElement>('[data-row="m02"] button')].find((button) => button.textContent === 'Reset')?.click())
    expect(sent('osc.padAction').at(-1)).toMatchObject({ widget: 'members', action: 'reset', key: 'm02' })
    act(() => [...table.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'All off')?.click())
    expect(sent('osc.padAction').at(-1)).toEqual({ v: 1, type: 'osc.padAction', name: PAD_NAME, version: PAD_VERSION, widget: 'members', action: 'all' })

    act(() => table.querySelector<HTMLInputElement>('[data-mark="bulk"] input[type="checkbox"]')?.click())
    expect(sent('osc.padSetCell').slice(-2).map((frame) => [frame.key, frame.value])).toEqual([['m01', true], ['m02', true]])

    // UI で管理する行の追加は、採用中のパッドを編集して(答えを待って)保存する
    const key = table.querySelector<HTMLInputElement>('input[aria-label="追加する行の ID"]')!
    act(() => {
      key.value = 'm03'
      key.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => [...table.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '行を追加')?.click())
    const edit = sent('osc.padDocumentEdit').at(-1) as { requestId: string; edit: Record<string, unknown> }
    expect(edit.edit).toEqual({ op: 'addRow', widget: 'members', key: 'm03', label: 'm03' })
    const members = STAGE_PAD.widgets.find((item) => item.id === 'members')!
    const added = { ...STAGE_PAD, widgets: STAGE_PAD.widgets.map((item) => item === members && item.kind === 'table' && item.rows.source === 'ui' ? { ...item, rows: { ...item.rows, keys: [...item.rows.keys, { key: 'm03', label: 'm03' }] } } : item) }
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: edit.requestId, result: { ok: true, pad: added } })
    // もとにした版を付けて保存する(同じ版から別の端末が先に保存していればブリッジが断る。D-170)
    expect(sent('osc.padSave').at(-1)).toMatchObject({ name: PAD_NAME, pad: added, baseVersion: PAD_VERSION })

    // 断られたら今のパッドを取り直して知らせる
    const requests = sent('osc.padDocumentRequest').length
    receive({ v: 1, type: 'notice', level: 'error', code: 'pad-rejected', detail: `stale-pad: ${PAD_NAME}@${PAD_VERSION}` })
    expect(sent('osc.padDocumentRequest')).toHaveLength(requests + 1)
    expect(container.querySelector('.notices')?.textContent).toContain('別の端末がパッドを変えていたため、保存しませんでした')
  })

  it('tells that a stored pad was loaded after removing the parts that no longer fit (D-174)', () => {
    const { receive, notices } = mount()
    receive({ v: 1, type: 'notice', level: 'warn', code: 'pad-repaired', detail: 'pad "old": removed widget "n" (widget "n" overlaps another widget)' })
    expect(notices.history.value.at(-1)?.text).toContain('パッドの一部が今の規則に合わないため外して読み込みました')
    expect(notices.history.value.at(-1)?.text).toContain('removed widget "n"')
  })

  it('does not save a row edit when the pad was replaced while waiting for the answer', () => {
    const { widget, sent, receive, notices } = mount()
    const table = widget('members')!
    act(() => [...table.querySelectorAll<HTMLButtonElement>('[aria-label^="行 Alice を削除"]')][0]?.click())
    act(() => [...table.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '「Alice」を削除')?.click())
    const edit = sent('osc.padDocumentEdit').at(-1) as { requestId: string }
    receive(padDocumentFrame(STAGE_PAD, { version: 'epoch-9', revision: 9 }))
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: edit.requestId, result: { ok: true, pad: STAGE_PAD } })
    expect(sent('osc.padSave')).toHaveLength(0)
    expect(notices.history.value.at(-1)?.text).toContain('保存しませんでした')
  })

  it('reloads the held values when the bridge refuses a value', () => {
    const { receive, sent } = mount()
    const before = sent('osc.padDocumentRequest').length
    receive({ v: 1, type: 'notice', level: 'error', code: 'pad-set-rejected', detail: 'out-of-range: count' })
    expect(sent('osc.padDocumentRequest')).toHaveLength(before + 1)
  })
})

describe('select options from the target VALS (D-181, happy-dom)', () => {
  const TARGET_PAD = PadDocumentSchema.parse({
    format: 'oscdesk-pad', version: 2, rows: 2, columns: 2,
    widgets: [
      { id: 'mic', kind: 'select', row: 0, column: 0, label: 'Mic', address: '/lip/mic', type: 's', options: [{ value: 'none', label: 'なし' }], optionsFromTarget: true },
      { id: 'vp', kind: 'table', row: 1, column: 0, columnSpan: 2, label: 'Members', address: '/vp/member', rows: { source: 'ui', keys: [{ key: 'm1', label: 'M1' }] },
        columns: [{ id: 'seg', label: 'Segment', address: 'segment', kind: 'select', type: 's', options: [], optionsFromTarget: true }] },
    ],
  })
  const targets = (...vals: [string, string[]][]) => ({
    v: 1, type: 'osc.queryTargets', mdns: 'running',
    targets: [{
      id: 'u', source: 'mdns', name: 'Unity', host: '192.168.1.20', httpPort: 9100, oscPort: 7090, bootId: null, pathEvents: true,
      status: 'ready', error: null, fetchedAt: null, unsupported: [], dropped: 0,
      palette: vals.map(([address, values]) => ({ address, type: 's', access: 3, description: null, extendedType: null, range: [{ min: null, max: null, vals: values }], kind: 'select', hold: true })),
    }],
  })
  const optionTexts = (select: HTMLSelectElement | null | undefined) => [...(select?.options ?? [])].map(option => option.textContent)

  it('lists the fixed options first, then the current VALS, and follows the target without re-editing', () => {
    const { receive, widget, sent } = mount()
    receive(padDocumentFrame(TARGET_PAD, { revision: 2 }))
    const mic = () => widget('mic')?.querySelector<HTMLSelectElement>('select')
    const segment = () => widget('vp')?.querySelector<HTMLSelectElement>('[data-row="m1"] select')
    expect(optionTexts(mic())).toEqual(['—', 'なし'])
    receive(targets(['/lip/mic', ['usb', 'none']], ['/vp/member/m1/segment', ['walk']]))
    expect(optionTexts(mic())).toEqual(['—', 'なし', 'usb'])
    expect(optionTexts(segment())).toEqual(['—', 'walk'])
    receive(targets(['/lip/mic', ['bt']]))
    expect(optionTexts(mic())).toEqual(['—', 'なし', 'bt'])
    act(() => {
      mic()!.value = 'string:bt'
      mic()!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(sent('osc.padSet').at(-1)).toMatchObject({ widget: 'mic', value: 'bt' })
    // 候補は値で選ぶ(候補の並びが変わっても、選んだ値を送る)
    receive(targets(['/lip/mic', ['line', 'bt', 'usb']]))
    act(() => {
      mic()!.value = 'string:usb'
      mic()!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(sent('osc.padSet').at(-1)).toMatchObject({ widget: 'mic', value: 'usb' })
  })
})

describe('pad main screen: edit and palette (happy-dom)', () => {
  it('adds a widget on an empty cell and edits it in the inspector on the right column', () => {
    const { container, panel, sent, receive } = mount()
    act(() => switchOf(container).click())
    const cell = panel('pad').querySelector<HTMLButtonElement>('[data-cell="2,0"]')
    // 表が 3 行目を占めているので空きマスではない
    expect(cell).toBeNull()
    const empty = panel('pad').querySelector<HTMLButtonElement>('[data-cell="1,3"]')!
    act(() => empty.click())
    // 広い画面では Inspector が右の列(送信先の場所)を借りる
    const aside = container.querySelector<HTMLElement>('#panel-destinations')!
    const kind = aside.querySelector<HTMLSelectElement>('select[aria-label="足す部品の種類"]')!
    act(() => {
      kind.value = 'slider'
      kind.dispatchEvent(new Event('change', { bubbles: true }))
    })
    act(() => [...aside.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '部品を足す')?.click())
    const edit = sent('osc.padDocumentEdit').at(-1) as { requestId: string; edit: Record<string, unknown>; draft: unknown }
    expect(edit.edit).toEqual({ op: 'addWidget', kind: 'slider', row: 1, column: 3 })
    expect(edit.draft).toEqual(STAGE_PAD)

    const withSlider = { ...STAGE_PAD, widgets: [...STAGE_PAD.widgets, { id: 'w1', kind: 'slider', row: 1, column: 3, label: 'w1', address: '/pad/w1', type: 'f', min: 0, max: 1, resend: true }] }
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: edit.requestId, result: { ok: true, pad: withSlider } })
    // 足した部品が選ばれ、Inspector に出る
    const inspector = aside.querySelector<HTMLElement>('[aria-label="パッドの部品"]')!
    expect(inspector.textContent).toContain('スライダー (w1)')
    act(() => inspector.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click())
    expect((sent('osc.padDocumentEdit').at(-1) as { edit: unknown }).edit).toEqual({ op: 'setResend', widget: 'w1', resend: false })
  })

  it('edits column defaults and the sendValues of table actions in the inspector (HID-561)', () => {
    const { container, panel, sent, receive, input } = mount()
    act(() => switchOf(container).click())
    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="members"]')?.click())
    const aside = container.querySelector<HTMLElement>('#panel-destinations')!
    const lastEdit = () => sent('osc.padDocumentEdit').at(-1) as { requestId: string; edit: unknown }
    // トグルの欄は選ぶ欄(なし / オン / オフ)
    const toggleDefault = aside.querySelector<HTMLSelectElement>('select[aria-label="欄 active の初めの値"]')!
    expect(toggleDefault.value).toBe('')
    act(() => {
      toggleDefault.value = '0'
      toggleDefault.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(lastEdit().edit).toEqual({ op: 'setColumnDefault', widget: 'members', column: 'active', raw: 'true' })

    // 答えの作業コピーで欄を作り直す。数の欄は打つ欄で、空にすると外す
    const members = STAGE_PAD.widgets.find((item) => item.id === 'members') as Extract<PadWidget, { kind: 'table' }>
    const edited = { ...STAGE_PAD, widgets: STAGE_PAD.widgets.map((item) => item !== members ? item : {
      ...members,
      columns: [{ ...members.columns[0]!, default: true }, { id: 'port', label: 'Port', address: 'port', kind: 'number', type: 'i', min: 1, max: 65535, resend: true }],
    }) } as typeof STAGE_PAD
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: lastEdit().requestId, result: { ok: true, pad: edited } })
    expect(aside.querySelector<HTMLSelectElement>('select[aria-label="欄 active の初めの値"]')!.value).toBe('0')
    const portDefault = aside.querySelector<HTMLInputElement>('input[aria-label="欄 port の初めの値"]')!
    input(portDefault, '7000')
    expect(lastEdit().edit).toEqual({ op: 'setColumnDefault', widget: 'members', column: 'port', raw: '7000' })
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: lastEdit().requestId, result: { ok: false, detail: '初めの値が範囲(1〜65535)の外です' } })
    expect(aside.textContent).toContain('初めの値が範囲(1〜65535)の外です')
    input(portDefault, '')
    expect(lastEdit().edit).toEqual({ op: 'setColumnDefault', widget: 'members', column: 'port', raw: null })
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: lastEdit().requestId, result: { ok: true, pad: edited } })

    // アクションの「保持値を送ってからトリガ」
    const sendValues = [...aside.querySelectorAll<HTMLLabelElement>('label.check')].filter((label) => label.textContent?.includes('保持値を送ってからトリガ'))
    expect(sendValues).toHaveLength(2)
    act(() => sendValues[0]!.querySelector('input')!.click())
    expect(lastEdit().edit).toEqual({ op: 'setActionSendValues', widget: 'members', action: 'reset', sendValues: true })
  })

  it('places a palette candidate with addWidgetFromNode, lists the unsupported nodes and refreshes', () => {
    const { container, panel, sent, receive } = mount()
    receive(wireSample('downstream-osc-query-targets'))
    act(() => switchOf(container).click())
    const palette = panel('pad').querySelector<HTMLElement>('section[aria-label="パレット"]')!
    expect(palette.textContent).toContain('/scene/level')
    expect(palette.querySelector('[data-unsupported="/scene/stamp"]')?.textContent).toContain('部品にできない型')

    act(() => palette.querySelector<HTMLButtonElement>('[data-address="/scene/level"] button')?.click())
    expect((sent('osc.padDocumentEdit').at(-1) as { edit: unknown }).edit).toEqual({
      op: 'addWidgetFromNode', row: 1, column: 3,
      node: { address: '/scene/level', type: 'f', access: 3, description: '音量', range: [{ MIN: 0, MAX: 1 }] },
    })

    act(() => [...palette.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '再読み込み')?.click())
    expect(sent('osc.queryRefresh')).toHaveLength(1)
  })

  it('keeps the exact option value when only its label is edited (no display rounding in edit commands)', () => {
    const { container, panel, sent, receive } = mount()
    const ratio = { id: 'ratio', kind: 'select', row: 1, column: 3, label: 'Ratio', address: '/mix/ratio', type: 'f', options: [{ value: 0.123456 }, { value: 1e-7 }], resend: true } satisfies PadWidget
    receive(padDocumentFrame({ ...STAGE_PAD, widgets: [...STAGE_PAD.widgets, ratio] }, { version: 'v2' }))
    act(() => switchOf(container).click())
    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="ratio"]')?.click())
    const aside = container.querySelector<HTMLElement>('#panel-destinations')!
    expect(aside.querySelector<HTMLInputElement>('input[aria-label="候補 1 の値"]')?.value).toBe('0.123456')
    const label = aside.querySelector<HTMLInputElement>('input[aria-label="候補 2 の表示名"]')!
    act(() => {
      label.value = 'tiny'
      label.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect((sent('osc.padDocumentEdit').at(-1) as { edit: unknown }).edit).toEqual({ op: 'setOption', widget: 'ratio', index: 1, raw: '1e-7', label: 'tiny' })
  })

  it('ends the hold of a focused input that disappears without a blur (switching to edit)', () => {
    const { container, widget, sent } = mount()
    const count = widget('count')!.querySelector<HTMLInputElement>('input')!
    act(() => { count.dispatchEvent(new FocusEvent('focus')) })
    expect(sent('lock').at(-1)).toMatchObject({ ref: { widget: 'count' } })
    const unlocks = sent('unlock').length
    act(() => switchOf(container).click())
    expect(sent('unlock')).toHaveLength(unlocks + 1)
    expect(sent('unlock').at(-1)).toMatchObject({ ref: { widget: 'count' } })
  })

  it('asks before reselecting while a refused input is unapplied, and keeps it when cancelled (HID-503)', () => {
    const { container, panel, sent, receive, input } = mount()
    act(() => switchOf(container).click())
    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="fire"]')?.click())
    const aside = container.querySelector<HTMLElement>('#panel-destinations')!
    input(aside.querySelector<HTMLInputElement>('input[aria-label="アドレス"]'), '')
    const edit = sent('osc.padDocumentEdit').at(-1) as { requestId: string; edit: unknown }
    expect(edit.edit).toEqual({ op: 'setAddress', widget: 'fire', address: '' })
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: edit.requestId, result: { ok: false, detail: 'アドレスが空です' } })
    expect(aside.textContent).toContain('アドレスが空です')

    // 別の部品を選ぶと確かめる。やめれば打った文字と理由はそのまま
    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="mute"]')?.click())
    const dialog = () => container.querySelector<HTMLElement>('[role="alertdialog"]')
    expect(dialog()?.textContent).toContain('反映されていない入力があります')
    act(() => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'やめる')?.click())
    expect(dialog()).toBeNull()
    expect(aside.querySelector('[aria-label="パッドの部品"]')?.textContent).toContain('(fire)')
    expect(aside.querySelector<HTMLInputElement>('input[aria-label="アドレス"]')?.value).toBe('')
    expect(aside.textContent).toContain('アドレスが空です')

    // 構造の変更(パレットからの配置など)も、答えで欄を作り直すので先に確かめる。やめれば送らない
    receive(wireSample('downstream-osc-query-targets'))
    const edits = sent('osc.padDocumentEdit').length
    act(() => panel('pad').querySelector<HTMLButtonElement>('section[aria-label="パレット"] [data-address="/scene/level"] button')?.click())
    expect(dialog()?.textContent).toContain('反映されていない入力があります')
    act(() => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'やめる')?.click())
    expect(sent('osc.padDocumentEdit')).toHaveLength(edits)
    expect(aside.textContent).toContain('アドレスが空です')

    // 閉じるときも確かめ、破棄すれば選び直す
    act(() => aside.querySelector<HTMLButtonElement>('button[aria-label="閉じる"]')?.click())
    expect(dialog()?.textContent).toContain('反映されていない入力があります')
    act(() => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '破棄する')?.click())
    expect(aside.querySelector('[aria-label="パッドの部品"]')).toBeNull()
    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="fire"]')?.click())
    expect(aside.querySelector<HTMLInputElement>('input[aria-label="アドレス"]')?.value).toBe('/fx/fire')
    expect(aside.textContent).not.toContain('アドレスが空です')
  })

  it('drops the refusal of a field edit whose inspector was closed while waiting for the answer', () => {
    const { container, panel, sent, receive, input } = mount()
    act(() => switchOf(container).click())
    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="fire"]')?.click())
    const aside = container.querySelector<HTMLElement>('#panel-destinations')!
    input(aside.querySelector<HTMLInputElement>('input[aria-label="アドレス"]'), '')
    const edit = sent('osc.padDocumentEdit').at(-1) as { requestId: string }
    act(() => aside.querySelector<HTMLButtonElement>('button[aria-label="閉じる"]')?.click())
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: edit.requestId, result: { ok: false, detail: 'アドレスが空です' } })
    // 見えない欄の理由で未保存にしない(編集を終えるときに見えない変更の破棄を確かめない)
    expect(panel('pad').textContent).not.toContain('未保存の変更があります')
    act(() => switchOf(container).click())
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
  })

  it('keeps the text typed into the add fields of the right-column inspector across tab switches (HID-503)', () => {
    const { container, panel, input, sent, receive } = mount()
    act(() => switchOf(container).click())
    const aside = container.querySelector<HTMLElement>('#panel-destinations')!
    const tab =(id: string) => act(() => container.querySelector<HTMLButtonElement>(`#tab-${id}`)?.click())

    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="mode"]')?.click())
    input(aside.querySelector<HTMLInputElement>('input[aria-label="足す候補の値"]'), 'c')
    tab('sync')
    // ほかのタブの間は送信先を出し、Inspector は隠す
    expect(aside.querySelector<HTMLElement>('[aria-label="パッドの部品"]')?.closest('[hidden]')).not.toBeNull()
    expect(aside.querySelector<HTMLElement>('.aside-view:not([hidden])')).not.toBeNull()
    tab('pad')
    expect(aside.querySelector<HTMLInputElement>('input[aria-label="足す候補の値"]')?.value).toBe('c')
    // 足すのを断られたら打った値を残す
    act(() => [...aside.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '候補を足す')?.click())
    const addOption = sent('osc.padDocumentEdit').at(-1) as { requestId: string; edit: unknown }
    expect(addOption.edit).toEqual({ op: 'addOption', widget: 'mode', raw: 'c' })
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: addOption.requestId, result: { ok: false, detail: '候補が多すぎます' } })
    expect(aside.querySelector<HTMLInputElement>('input[aria-label="足す候補の値"]')?.value).toBe('c')

    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="members"]')?.click())
    input(aside.querySelector<HTMLInputElement>('input[aria-label="足す行の ID"]'), 'm9')
    input(aside.querySelector<HTMLInputElement>('input[aria-label="足す行の名前"]'), 'Nine')
    tab('network')
    tab('pad')
    expect(aside.querySelector<HTMLInputElement>('input[aria-label="足す行の ID"]')?.value).toBe('m9')
    expect(aside.querySelector<HTMLInputElement>('input[aria-label="足す行の名前"]')?.value).toBe('Nine')
    // 格子の下に 2 つ目の Inspector を描かない
    expect(panel('pad').querySelector('[aria-label="パッドの部品"]')).toBeNull()
  })

  it('asks before discarding unsaved changes and saves the working copy as a version 2 pad', () => {
    const { container, panel, sent, receive } = mount()
    act(() => switchOf(container).click())
    act(() => panel('pad').querySelector<HTMLElement>('[data-widget="fire"]')?.click())
    const aside = container.querySelector<HTMLElement>('#panel-destinations')!
    act(() => [...aside.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '削除')?.click())
    const edit = sent('osc.padDocumentEdit').at(-1) as { requestId: string }
    const without = { ...STAGE_PAD, widgets: STAGE_PAD.widgets.filter((item) => item.id !== 'fire') }
    receive({ v: 1, type: 'osc.padDocumentEdited', requestId: edit.requestId, result: { ok: true, pad: without } })
    expect(panel('pad').textContent).toContain('未保存の変更があります')

    act(() => [...panel('pad').querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === '保存')?.click())
    expect(sent('osc.padSave').at(-1)).toMatchObject({ name: PAD_NAME, pad: without })

    // 編集を終えるときは、まだ保存の採用が届いていないので破棄を確かめる
    act(() => switchOf(container).click())
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain('保存していない変更があります')
  })
})

describe('deleting a saved pad (HID-568, happy-dom)', () => {
  it('asks before deleting the chosen pad, and drops the pad on every screen when the open one is deleted', () => {
    const { container, panel, sent, receive, notices } = mount()
    receive(padListFrame(PAD_NAME, [PAD_NAME, 'spare']))
    act(() => switchOf(container).click())
    const choose = (name: string) => act(() => {
      const select = panel('pad').querySelector<HTMLSelectElement>('select[aria-label="保存済み"]')!
      select.value = name
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const remove = () => act(() => [...panel('pad').querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'パッドを削除')?.click())
    const dialog = () => container.querySelector<HTMLElement>('[role="alertdialog"]')
    const answer = (label: string) => act(() => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === label)?.click())

    // 選んでいなければ送らない
    remove()
    expect(dialog()).toBeNull()
    expect(notices.history.value.at(-1)?.text).toContain('削除するパッドを選んでください')

    // 取り消せないので確かめる。やめれば送らない
    choose('spare')
    remove()
    expect(dialog()?.textContent).toContain('パッド spare を削除しますか?')
    expect(dialog()?.textContent).not.toContain('すべての画面でパッドが外れます')
    answer('やめる')
    expect(sent('osc.padDelete')).toHaveLength(0)
    remove()
    answer('削除する')
    expect(sent('osc.padDelete')).toEqual([{ v: 1, type: 'osc.padDelete', name: 'spare' }])
    receive(padListFrame(PAD_NAME, [PAD_NAME]))
    receive({ v: 1, type: 'notice', level: 'info', code: 'pad-deleted', detail: 'pad "spare" deleted' })
    expect([...panel('pad').querySelectorAll('select[aria-label="保存済み"] option')].map((option) => option.textContent)).toEqual(['保存済み…', PAD_NAME])
    expect(notices.history.value.at(-1)?.text).toContain('パッドを削除しました')

    // 開いているパッドは、すべての画面で外れることを添えて確かめる
    choose(PAD_NAME)
    remove()
    expect(dialog()?.textContent).toContain('すべての画面でパッドが外れます')
    answer('削除する')
    expect(sent('osc.padDelete').at(-1)).toEqual({ v: 1, type: 'osc.padDelete', name: PAD_NAME })
    receive(padListFrame(null, []))
    act(() => switchOf(container).click())
    expect(panel('pad').querySelector('[data-mark="no-pad"]')).not.toBeNull()
    expect(panel('pad').querySelector('[data-widget="fire"]')).toBeNull()

    receive({ v: 1, type: 'notice', level: 'error', code: 'pad-delete-rejected', detail: 'pad "gone" not found' })
    expect(notices.history.value.at(-1)?.text).toContain('パッドを削除できませんでした')
  })
})

describe('sync tab (happy-dom)', () => {
  it('toggles the automatic resend and syncs to a chosen PC', () => {
    const { container, panel, sent, receive, notices } = mount()
    act(() => [...container.querySelectorAll<HTMLButtonElement>('.app-tabs [role="tab"]')].find((item) => item.textContent === '同期')?.click())
    const sync = panel('sync')
    const auto = sync.querySelector<HTMLInputElement>('input[aria-label="自動の再送"]')!
    // 設定が届くまでは入り切りできない
    expect(auto.disabled).toBe(true)
    receive({ v: 1, type: 'osc.padResend', auto: false })
    act(() => auto.click())
    expect(sent('osc.padResendSet').at(-1)).toEqual({ v: 1, type: 'osc.padResendSet', auto: true })
    // 見た目はブリッジの答えで変わる
    expect(auto.checked).toBe(false)
    receive({ v: 1, type: 'osc.padResend', auto: true })
    expect(auto.checked).toBe(true)

    expect(sync.querySelector('[data-mark="resend-summary"]')?.textContent).toContain('送り直す部品: 5 / 値を持つ部品 6')
    receive(wireSample('downstream-osc-query-targets'))
    act(() => sync.querySelector<HTMLButtonElement>('[data-sync="192.168.1.20:7090"] button')?.click())
    const request = sent('osc.padSync').at(-1) as { requestId: string }
    expect(request).toMatchObject({ host: '192.168.1.20', port: 7090 })
    receive({ v: 1, type: 'notice', level: 'info', code: 'pad-synced', detail: 'Unity (192.168.1.20): 4 value(s)', requestId: request.requestId })
    expect(notices.history.value.at(-1)?.text).toBe('「Unity (192.168.1.20:7090)」へ同期しました: Unity (192.168.1.20): 4 value(s)')

    act(() => sync.querySelector<HTMLButtonElement>('[data-sync="all"] button')?.click())
    expect(sent('osc.padSync').at(-1)).toEqual({ v: 1, type: 'osc.padSync', requestId: 'padsync-2-r' })
  })
})
