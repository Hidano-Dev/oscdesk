import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// @ts-expect-error -- 型定義の無い .mjs(ランチャーの補助スクリプト)を直接読む
import { exportSample, prepareVerification } from '../../scripts/verify-surface.mjs'

const samples = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../protocol/pad-document-samples.json'), 'utf8'),
) as { cases: { name: string; valid: boolean; pad: unknown }[] }
const samplePad = (name: string) => samples.cases.find((entry) => entry.name === name)?.pad
const ACTIVE = (name: string) => ({ format: 'oscdesk-pad-active', active: name })

describe('verify-surface (HID-222・D-175)', () => {
  let root: string
  const baseConfig = {
    unity: { host: '127.0.0.1', sendPort: 7090 },
    bridge: { oscListenPort: 7091, wsPort: 7080 },
    debug: false,
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'oscdesk-verify-'))
    fs.mkdirSync(path.join(root, 'config'))
    fs.writeFileSync(path.join(root, 'config', 'oscdesk.config.json'), JSON.stringify(baseConfig))
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  const readJson = (relative: string) => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'))

  it('places the sample pad, marks it as the adopted pad and writes a config without touching the base config', () => {
    const { configPath } = prepareVerification({ root, out: 'logs/verify/c.json', sample: 'full-example', name: 'stage' })

    expect(readJson('surfaces/pads/stage.json')).toEqual(samplePad('full-example'))
    expect(readJson('surfaces/pads/.active.json')).toEqual(ACTIVE('stage'))
    // 撤去した surfaces.defaultName は書かない(ブリッジが警告して読み捨てる)
    expect(JSON.parse(fs.readFileSync(configPath, 'utf8'))).toEqual(baseConfig)
    expect(readJson('config/oscdesk.config.json')).toEqual(baseConfig)
  })

  it('uses surfaces.padsDir when the base config sets it', () => {
    fs.writeFileSync(path.join(root, 'config', 'oscdesk.config.json'), JSON.stringify({ ...baseConfig, surfaces: { dir: 'data', padsDir: 'my-pads' } }))
    prepareVerification({ root, out: 'c.json', sample: 'empty-pad' })
    expect(readJson('my-pads/empty-pad.json')).toEqual(samplePad('empty-pad'))
    expect(readJson('my-pads/.active.json')).toEqual(ACTIVE('empty-pad'))
  })

  it('keeps an existing pad unless reset, and backs it up on reset', () => {
    fs.mkdirSync(path.join(root, 'surfaces', 'pads'), { recursive: true })
    fs.writeFileSync(path.join(root, 'surfaces', 'pads', 'stage.json'), '{"edited":true}')

    const kept = prepareVerification({ root, out: 'c.json', sample: 'full-example', name: 'stage' })
    expect(readJson('surfaces/pads/stage.json')).toEqual({ edited: true })
    expect(readJson('surfaces/pads/.active.json')).toEqual(ACTIVE('stage'))
    expect(kept.messages.join('\n')).toContain('-Reset')

    prepareVerification({ root, out: 'c.json', sample: 'full-example', name: 'stage', reset: true })
    expect(readJson('surfaces/pads/stage.json')).toEqual(samplePad('full-example'))
    const backups = fs.readdirSync(path.join(root, 'surfaces', 'pads', '.backups'))
    expect(backups).toHaveLength(1)
    // ブリッジの退避と同じ形(HID-572)
    expect(backups[0]).toMatch(/^stage\.\d{8}T\d{9}Z\.json$/)
    expect(readJson(`surfaces/pads/.backups/${backups[0]}`)).toEqual({ edited: true })
  })

  it('names reset backups like the bridge: numbers within a millisecond, keeps the order after the clock moves back, and keeps 20 per name (HID-572)', () => {
    const padsDir = path.join(root, 'surfaces', 'pads')
    const backupDir = path.join(padsDir, '.backups')
    let clock = Date.UTC(2026, 11, 10, 10, 0, 0)
    const reset = (content: string) => {
      fs.mkdirSync(padsDir, { recursive: true })
      fs.writeFileSync(path.join(padsDir, 'stage.json'), content)
      prepareVerification({ root, out: 'c.json', sample: 'full-example', name: 'stage', reset: true, now: () => clock })
    }
    // ほかの名前の退避と、形の違う手置きのファイルには触れない
    fs.mkdirSync(backupDir, { recursive: true })
    fs.writeFileSync(path.join(backupDir, 'other.20261210T100000000Z.json'), '{}')
    fs.writeFileSync(path.join(backupDir, 'stage.manual.json'), '{}')

    reset('{"n":0}')
    reset('{"n":1}')
    expect(fs.readdirSync(backupDir).filter(file => file.startsWith('stage.2')).sort()).toEqual([
      'stage.20261210T100000000Z-1.json',
      'stage.20261210T100000000Z.json',
    ])

    // 時計が戻っても、最も新しい退避の後ろに並べる(D-186)
    clock = Date.UTC(2026, 11, 10, 9, 0, 0)
    reset('{"n":2}')
    expect(readJson('surfaces/pads/.backups/stage.20261210T100000001Z.json')).toEqual({ n: 2 })

    clock = Date.UTC(2026, 11, 10, 11, 0, 0)
    for (let index = 3; index < 25; index += 1) {
      clock += 1000
      reset(`{"n":${String(index)}}`)
    }
    const kept = fs.readdirSync(backupDir).filter(file => /^stage\.\d{8}T\d{9}Z(-\d+)?\.json$/.test(file))
    expect(kept).toHaveLength(20)
    expect(kept.map(file => readJson(`surfaces/pads/.backups/${file}`).n).sort((a: number, b: number) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 5),
    )
    expect(fs.existsSync(path.join(backupDir, 'other.20261210T100000000Z.json'))).toBe(true)
    expect(fs.existsSync(path.join(backupDir, 'stage.manual.json'))).toBe(true)
  })

  it('adds secondary targets', () => {
    const { configPath } = prepareVerification({ root, out: 'c.json', secondary: ['backup:127.0.0.1:7092'] })
    expect(JSON.parse(fs.readFileSync(configPath, 'utf8')).unity.secondary).toEqual([
      { name: 'backup', host: '127.0.0.1', sendPort: 7092 },
    ])
  })

  it('rejects invalid samples, unknown samples and unusable names', () => {
    const invalid = samples.cases.find((entry) => !entry.valid)!.name
    expect(() => prepareVerification({ root, out: 'c.json', sample: invalid })).toThrow(/valid: false/)
    expect(() => prepareVerification({ root, out: 'c.json', sample: 'no-such-sample' })).toThrow(/ありません/)
    expect(() => prepareVerification({ root, out: 'c.json', sample: 'full-example', name: '../x' })).toThrow(/保存名/)
    expect(() => prepareVerification({ root, out: 'c.json', secondary: ['backup'] })).toThrow(/<name>:<host>:<port>/)
  })

  it('exports any sample including invalid ones', () => {
    const invalid = samples.cases.find((entry) => !entry.valid)!
    const outPath = path.join(root, 'invalid.json')
    exportSample(invalid.name, outPath)
    expect(JSON.parse(fs.readFileSync(outPath, 'utf8'))).toEqual(invalid.pad)
  })
})
