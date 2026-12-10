import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import type { DownstreamFrame } from '../../packages/shared/src'

import { frameWithin, startStack, type Stack } from './helpers/stack'

// OSC パッド(D-080・版 2 は D-167)。保存・採用・押下・編集命令を版 2 のフレーム(osc.padDocument*)で確かめる
const PAD = {
  format: 'oscdesk-pad',
  version: 2,
  rows: 2,
  columns: 2,
  widgets: [
    { id: 'fire', kind: 'button', row: 0, column: 0, label: 'Fire', color: '#E53935', address: '/pad/fire', args: [{ type: 'i', value: 7 }, { type: 'f', value: 0.25 }, { type: 's', value: 'メンバーA' }] },
    { id: 'next', kind: 'button', row: 1, column: 1, label: 'Next', address: '/pad/next', args: [] },
  ],
}

// 版 1 の文書(osc.padSave は版 1 も受けて版 2 で保管する)
const PAD_V1 = {
  format: 'oscdesk-pad',
  version: 1,
  rows: 1,
  columns: 1,
  buttons: [{ id: 'go', row: 0, column: 0, label: 'Go', address: '/pad/go', args: [{ type: 'i', value: 1 }] }],
}

const echoOf = (address: string) => (frame: DownstreamFrame) => frame.type === 'osc.message' && frame.address === address
const versionOf = (frame: DownstreamFrame) => (frame.type === 'osc.padDocument' ? frame.version : '')

describe('OSC pad (D-080・D-167)', () => {
  let workDir: string
  let stack: Stack | undefined

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oscdesk-e2e-pad-'))
  })

  afterEach(async () => {
    await stack?.stop().catch(() => undefined)
    stack = undefined
    fs.rmSync(workDir, { recursive: true, force: true })
  })

  test('a saved pad survives a bridge restart, a press reaches Unity, and presses drawn before the restart are refused', async () => {
    const surfacesDir = path.join(workDir, 'surfaces')
    stack = await startStack({ configOverrides: { surfaces: { dir: surfacesDir } } })

    stack.client.send({ v: 1, type: 'osc.padDocumentRequest' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'osc.padList')).toEqual({ v: 1, type: 'osc.padList', names: [], active: null })

    stack.client.send({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD })
    const adopted = await stack.client.waitForFrame(frame => frame.type === 'osc.padDocument')
    expect(adopted).toMatchObject({ type: 'osc.padDocument', name: 'take-01', revision: 1, pad: PAD })
    const before = versionOf(adopted)
    // 既定の保管先は <surfaces.dir>/pads
    expect(fs.existsSync(path.join(surfacesDir, 'pads', 'take-01.json'))).toBe(true)

    stack.client.send({ v: 1, type: 'osc.padPress', name: 'take-01', version: before, button: 'fire' })
    const echo = await stack.client.waitForFrame(echoOf('/pad/fire'), 10_000)
    expect(echo).toMatchObject({ args: [{ type: 'i', value: 7 }, { type: 'f', value: 0.25 }, { type: 's', value: 'メンバーA' }] })
    const logged = await stack.client.waitForFrame(frame => frame.type === 'osc.sentLog' && frame.records.some(record => record.origin === 'pad'))
    expect(logged.type === 'osc.sentLog' && logged.records.find(record => record.origin === 'pad')).toMatchObject({ address: '/pad/fire', count: 1, batch: null })

    // 押下は保持値に載らないので、ブリッジの再起動後に再送されない
    await stack.restartBridge()
    const { client } = stack
    client.send({ v: 1, type: 'osc.padDocumentRequest' })
    expect(await client.waitForFrame(frame => frame.type === 'osc.padList')).toEqual({ v: 1, type: 'osc.padList', names: ['take-01'], active: 'take-01' })
    const restored = await client.waitForFrame(frame => frame.type === 'osc.padDocument')
    // revision は再起動で 1 から数え直すが、版の印は再起動の前と重ならない
    expect(restored).toMatchObject({ name: 'take-01', revision: 1, pad: PAD })
    expect(versionOf(restored)).not.toBe(before)
    expect(await frameWithin(client, echoOf('/pad/fire'), 3_000)).toBeNull()

    // 再起動前に描いた画面からの押下は断る(同じ名前・同じ revision でも)
    client.send({ v: 1, type: 'osc.padPress', name: 'take-01', version: before, button: 'next' })
    expect(await client.waitForFrame(frame => frame.type === 'notice')).toMatchObject({ code: 'pad-press-rejected', detail: `stale-pad: take-01@${before}` })
    expect(await frameWithin(client, echoOf('/pad/next'), 1_500)).toBeNull()

    client.send({ v: 1, type: 'osc.padPress', name: 'take-01', version: versionOf(restored), button: 'next' })
    expect(await client.waitForFrame(echoOf('/pad/next'), 10_000)).toMatchObject({ args: [] })
  }, 90_000)

  test('deleting a saved pad removes its document and held values, and deleting the adopted one leaves no pad after a restart (HID-568)', async () => {
    const surfacesDir = path.join(workDir, 'surfaces')
    const padsDir = path.join(surfacesDir, 'pads')
    const valuesDir = path.join(surfacesDir, '.values')
    stack = await startStack({ configOverrides: { surfaces: { dir: surfacesDir } } })
    const withLevel = { ...PAD, widgets: [...PAD.widgets, { id: 'level', kind: 'slider', row: 0, column: 1, label: 'Level', address: '/pad/level', type: 'f', min: 0, max: 1 }] }

    stack.client.send({ v: 1, type: 'osc.padSave', name: 'spare', pad: PAD })
    await stack.client.waitForFrame(frame => frame.type === 'osc.padDocument' && frame.name === 'spare')
    stack.client.send({ v: 1, type: 'osc.padSave', name: 'live', pad: withLevel })
    const adopted = await stack.client.waitForFrame(frame => frame.type === 'osc.padDocument' && frame.name === 'live')
    stack.client.send({ v: 1, type: 'osc.padSet', name: 'live', version: versionOf(adopted), widget: 'level', value: 0.5 })
    await stack.client.waitForFrame(frame => frame.type === 'osc.padValues' && !frame.full)
    const valuesFile = path.join(valuesDir, 'live.pad-values.json')
    await expect.poll(() => fs.existsSync(valuesFile), { timeout: 5_000 }).toBe(true)

    // 採用していないパッドを消しても、採用中のパッドはそのまま
    stack.client.send({ v: 1, type: 'osc.padDelete', name: 'spare' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'osc.padList' && !frame.names.includes('spare'))).toEqual({ v: 1, type: 'osc.padList', names: ['live'], active: 'live' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'notice')).toMatchObject({ level: 'info', code: 'pad-deleted' })
    expect(fs.existsSync(path.join(padsDir, 'spare.json'))).toBe(false)

    // 採用中のパッドを消すと採用なしになり、保持値と採用の記録も消える
    stack.client.send({ v: 1, type: 'osc.padDelete', name: 'live' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'osc.padList' && frame.names.length === 0)).toEqual({ v: 1, type: 'osc.padList', names: [], active: null })
    expect(fs.existsSync(path.join(padsDir, 'live.json'))).toBe(false)
    expect(fs.existsSync(valuesFile)).toBe(false)
    expect(fs.existsSync(path.join(padsDir, '.active.json'))).toBe(false)
    // 消した文書は .backups に残る(手で戻せる)
    expect(fs.readdirSync(path.join(padsDir, '.backups')).filter(file => file.startsWith('live.') || file.startsWith('spare.')).length).toBeGreaterThanOrEqual(2)

    // 無いパッドは断る
    stack.client.send({ v: 1, type: 'osc.padDelete', name: 'live' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'notice' && frame.code !== 'pad-deleted')).toMatchObject({ level: 'error', code: 'pad-delete-rejected', detail: 'pad "live" not found' })

    await stack.restartBridge()
    stack.client.send({ v: 1, type: 'osc.padDocumentRequest' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'osc.padList')).toEqual({ v: 1, type: 'osc.padList', names: [], active: null })
    expect(await frameWithin(stack.client, frame => frame.type === 'osc.padDocument', 1_500)).toBeNull()
    expect(fs.existsSync(valuesFile)).toBe(false)
  }, 90_000)

  test('a stored pad that newer rules reject is loaded after removing the parts that no longer fit (D-174)', async () => {
    const padsDir = path.join(workDir, 'surfaces', 'pads')
    fs.mkdirSync(padsDir, { recursive: true })
    // 前の版の規則で保存した、表の行の一覧(keysAddress)が値の部品と重なるパッド(HID-501 より前は保存できた)
    const stored = {
      format: 'oscdesk-pad', version: 2, rows: 2, columns: 2,
      widgets: [
        { id: 'members', kind: 'table', row: 0, column: 0, label: '', address: '/member', rows: { source: 'ui', keys: [{ key: 'a', label: '' }], keysAddress: '/keys' }, columns: [{ id: 'value', kind: 'number', label: '', address: 'value', type: 'i' }] },
        { id: 'n', kind: 'number', row: 1, column: 1, label: '', address: '/keys', type: 'i' },
      ],
    }
    fs.writeFileSync(path.join(padsDir, 'old.json'), JSON.stringify(stored))
    stack = await startStack({ configOverrides: { surfaces: { dir: path.join(workDir, 'surfaces') } } })

    stack.client.send({ v: 1, type: 'osc.padLoad', name: 'old' })
    const adopted = await stack.client.waitForFrame(frame => frame.type === 'osc.padDocument') as { name: string; pad: { widgets: { id: string; rows?: unknown }[] } }
    expect(adopted.name).toBe('old')
    expect(adopted.pad.widgets.map(widget => widget.id)).toEqual(['members', 'n'])
    expect(adopted.pad.widgets[0]!.rows).toEqual({ source: 'ui', keys: [{ key: 'a', label: '' }] })
    expect(await stack.client.waitForFrame(frame => frame.type === 'notice')).toMatchObject({ level: 'warn', code: 'pad-repaired' })
    // 直したパッドで書き直し、元のファイルは .backups に残る
    expect(JSON.parse(fs.readFileSync(path.join(padsDir, 'old.json'), 'utf8')).widgets[0].rows).not.toHaveProperty('keysAddress')
    expect(fs.readdirSync(path.join(padsDir, '.backups'))).toHaveLength(1)
  }, 60_000)

  test('an invalid pad and a press from a stale pad are refused only to the sender', async () => {
    stack = await startStack({ configOverrides: { surfaces: { dir: path.join(workDir, 'surfaces') } } })
    const bad = { ...PAD, widgets: [{ ...PAD.widgets[0], address: '/oscdesk/status' }] }
    stack.client.send({ v: 1, type: 'osc.padSave', name: 'take-01', pad: bad })
    expect(await stack.client.waitForFrame(frame => frame.type === 'notice')).toMatchObject({ level: 'error', code: 'pad-rejected' })

    stack.client.send({ v: 1, type: 'osc.padPress', name: 'take-01', version: 'none-1', button: 'fire' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'notice')).toMatchObject({ code: 'pad-press-rejected', detail: 'stale-pad: take-01@none-1' })

    // 同じ名前で上書き保存された後は、古い版の押下を断り、新しい版の押下だけを送る
    stack.client.send({ v: 1, type: 'osc.padSave', name: 'take-01', pad: PAD })
    const first = versionOf(await stack.client.waitForFrame(frame => frame.type === 'osc.padDocument' && frame.revision === 1))
    const moved = { ...PAD, widgets: [{ ...PAD.widgets[0], address: '/pad/moved' }, PAD.widgets[1]] }
    stack.client.send({ v: 1, type: 'osc.padSave', name: 'take-01', pad: moved })
    const second = versionOf(await stack.client.waitForFrame(frame => frame.type === 'osc.padDocument' && frame.revision === 2))
    stack.client.send({ v: 1, type: 'osc.padPress', name: 'take-01', version: first, button: 'fire' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'notice')).toMatchObject({ code: 'pad-press-rejected', detail: `stale-pad: take-01@${first}` })
    expect(await frameWithin(stack.client, echoOf('/pad/fire'), 1_500)).toBeNull()
    stack.client.send({ v: 1, type: 'osc.padPress', name: 'take-01', version: second, button: 'fire' })
    expect(await stack.client.waitForFrame(echoOf('/pad/moved'), 10_000)).toBeDefined()
  }, 60_000)

  test('a version 1 pad is saved as version 2 and its buttons still press', async () => {
    const surfacesDir = path.join(workDir, 'surfaces')
    stack = await startStack({ configOverrides: { surfaces: { dir: surfacesDir } } })
    stack.client.send({ v: 1, type: 'osc.padSave', name: 'old', pad: PAD_V1 })
    const adopted = await stack.client.waitForFrame(frame => frame.type === 'osc.padDocument')
    expect(adopted).toMatchObject({ name: 'old', pad: { format: 'oscdesk-pad', version: 2, widgets: [{ id: 'go', kind: 'button', address: '/pad/go' }] } })
    const saved = JSON.parse(fs.readFileSync(path.join(surfacesDir, 'pads', 'old.json'), 'utf8')) as { version: number }
    expect(saved.version).toBe(2)
    stack.client.send({ v: 1, type: 'osc.padPress', name: 'old', version: versionOf(adopted), button: 'go' })
    expect(await stack.client.waitForFrame(echoOf('/pad/go'), 10_000)).toMatchObject({ args: [{ type: 'i', value: 1 }] })
  }, 60_000)

  test('an edit command is answered to the sender with the edited draft, without saving (D-126)', async () => {
    stack = await startStack({ configOverrides: { surfaces: { dir: path.join(workDir, 'surfaces') } } })
    stack.client.send({ v: 1, type: 'osc.padDocumentEdit', requestId: 'padedit-1', draft: PAD, edit: { op: 'setAddress', widget: 'fire', address: '/sys/ping' } })
    expect(await stack.client.waitForFrame(frame => frame.type === 'osc.padDocumentEdited')).toEqual({
      v: 1, type: 'osc.padDocumentEdited', requestId: 'padedit-1', result: { ok: false, detail: '/sys と /oscdesk は予約されています' },
    })
    stack.client.send({ v: 1, type: 'osc.padDocumentEdit', requestId: 'padedit-2', draft: PAD, edit: { op: 'setLabel', widget: 'fire', label: 'Go' } })
    const answered = await stack.client.waitForFrame(frame => frame.type === 'osc.padDocumentEdited' && frame.requestId === 'padedit-2')
    expect(answered.type === 'osc.padDocumentEdited' && answered.result.ok).toBe(true)
    if (answered.type === 'osc.padDocumentEdited' && answered.result.ok) {
      expect(answered.result.pad.widgets.find(widget => widget.id === 'fire')).toMatchObject({ label: 'Go' })
    }
    // 編集は保存も採用もしない
    stack.client.send({ v: 1, type: 'osc.padDocumentRequest' })
    expect(await stack.client.waitForFrame(frame => frame.type === 'osc.padList')).toEqual({ v: 1, type: 'osc.padList', names: [], active: null })
  }, 60_000)
  test('saving added UI rows sends the key list and the row defaults, and a sendValues action sends values then trigger in one bundle (HID-557)', async () => {
    stack = await startStack({ configOverrides: { surfaces: { dir: path.join(workDir, 'surfaces') } } })
    const tablePad = (keys: string[]) => ({
      format: 'oscdesk-pad', version: 2, rows: 1, columns: 1,
      widgets: [{
        id: 'mb', kind: 'table', row: 0, column: 0, label: 'MB', address: '/mb',
        rows: { source: 'ui', keys: keys.map(key => ({ key, label: key })), keysAddress: '/mb/keys' },
        columns: [
          { id: 'host', kind: 'text', label: 'Host', address: 'host', type: 's', default: '127.0.0.1' },
          { id: 'port', kind: 'number', label: 'Port', address: 'port', type: 'i', min: 1, max: 65535, default: 7000 },
        ],
        actions: [{ id: 'apply', label: 'Apply', scope: 'row', address: 'apply', args: [{ type: 'i', value: 1 }], sendValues: true }],
      }],
    })
    const { client } = stack
    client.send({ v: 1, type: 'osc.padSave', name: 'mb', pad: tablePad(['a']) })
    await client.waitForFrame(frame => frame.type === 'osc.padDocument' && frame.revision === 1)
    // 初めの採用(パッドの切り替え)では行を足したことにならないので送らない
    expect(await frameWithin(client, echoOf('/mb/keys'), 1_000)).toBeNull()

    client.send({ v: 1, type: 'osc.padSave', name: 'mb', pad: tablePad(['a', 'b']) })
    const second = await client.waitForFrame(frame => frame.type === 'osc.padDocument' && frame.revision === 2)
    expect(await client.waitForFrame(echoOf('/mb/keys'), 10_000)).toMatchObject({ args: [{ type: 's', value: 'a' }, { type: 's', value: 'b' }] })
    expect(await client.waitForFrame(echoOf('/mb/b/host'), 10_000)).toMatchObject({ args: [{ type: 's', value: '127.0.0.1' }] })
    expect(await client.waitForFrame(echoOf('/mb/b/port'), 10_000)).toMatchObject({ args: [{ type: 'i', value: 7000 }] })
    // 足した行だけに初めの値を入れる
    expect(await frameWithin(client, echoOf('/mb/a/host'), 1_000)).toBeNull()

    // 行を消した保存の直後に、ターゲットは新しい一覧を受ける
    client.send({ v: 1, type: 'osc.padSave', name: 'mb', pad: tablePad(['b']) })
    expect(await client.waitForFrame(echoOf('/mb/keys'), 10_000)).toMatchObject({ args: [{ type: 's', value: 'b' }] })
    const third = await client.waitForFrame(frame => frame.type === 'osc.padDocument' && frame.revision === 3)
    expect(versionOf(third)).not.toBe(versionOf(second))

    client.send({ v: 1, type: 'osc.padAction', name: 'mb', version: versionOf(third), widget: 'mb', action: 'apply', key: 'b' })
    expect(await client.waitForFrame(echoOf('/mb/b/apply'), 10_000)).toMatchObject({ args: [{ type: 'i', value: 1 }] })
    const logged = await client.waitForFrame(frame => frame.type === 'osc.sentLog' && frame.records.some(record => record.address === '/mb/b/apply'), 10_000)
    const record = logged.type === 'osc.sentLog' ? logged.records.find(record => record.address === '/mb/b/apply') : undefined
    // 一覧 → 足した行の保持値 → トリガが 1 つの bundle で届く
    expect(record?.batch).toMatchObject({ size: 4, index: 3 })
  }, 60_000)
})
