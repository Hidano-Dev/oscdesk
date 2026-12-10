import { describe, expect, it } from 'vitest'

import { PAD_DOCUMENT, type PadControl } from './pad-document'
import { targetVals, withTargetOptions, type TargetPaletteEntry } from './pad-target-options'

const entry = (address: string, ...vals: ((number | string | boolean)[] | null)[]): TargetPaletteEntry => ({
  address,
  range: vals.map(values => (values === null ? null : { min: null, max: null, vals: values })),
})

describe('targetVals (D-179)', () => {
  it('同じアドレスの VALS を全ターゲットの和集合にし、見つけた順に重なりを除く', () => {
    const palette = [entry('/mic', ['a', 'b']), entry('/other', ['x']), entry('/mic', ['b', 'c'])]
    expect(targetVals(palette, '/mic', 0)).toEqual(['a', 'b', 'c'])
  })

  it('引数の位置ごとに引き、RANGE の無い引数・アドレスの無いものは空', () => {
    const palette = [entry('/pair', null, [1, 2])]
    expect(targetVals(palette, '/pair', 0)).toEqual([])
    expect(targetVals(palette, '/pair', 1)).toEqual([1, 2])
    expect(targetVals(palette, '/none', 0)).toEqual([])
  })

  it('数と文字の同じ見た目の値は別の値として残す', () => {
    expect(targetVals([entry('/x', [1, '1'])], '/x', 0)).toEqual([1, '1'])
  })
})

describe('withTargetOptions (D-179)', () => {
  const select = (type: 'i' | 'f' | 's', options: PadControl['options'], optionsFromTarget?: boolean): PadControl =>
    ({ kind: 'select', type, options, ...(optionsFromTarget === undefined ? {} : { optionsFromTarget }) })

  it('印の無い選択と選択でない操作はそのまま返す', () => {
    const plain = select('s', [{ value: 'a' }])
    expect(withTargetOptions(plain, ['b'])).toBe(plain)
    const slider: PadControl = { kind: 'slider', type: 'f', min: 0, max: 1 }
    expect(withTargetOptions(slider, [0.5])).toBe(slider)
  })

  it('固定の候補を先頭に置き、重ならない VALS を後ろへ足す(ラベルは固定の候補のものを残す)', () => {
    const control = select('s', [{ value: 'none', label: 'なし' }, { value: 'b' }], true)
    expect(withTargetOptions(control, ['a', 'b', 'c']).options).toEqual([{ value: 'none', label: 'なし' }, { value: 'b' }, { value: 'a' }, { value: 'c' }])
  })

  it('型に合わない VALS は落とす(i は int32 の整数、s は文字、真偽は候補にしない)', () => {
    expect(withTargetOptions(select('i', [], true), [1, 1.5, 'x', true, 2 ** 31]).options).toEqual([{ value: 1 }])
    expect(withTargetOptions(select('s', [], true), ['a', 3, false, 'a\u0000b']).options).toEqual([{ value: 'a' }])
    expect(withTargetOptions(select('f', [], true), [0.5, 1e300, 'y']).options).toEqual([{ value: 0.5 }])
  })

  it('候補の上限で切る', () => {
    const many = Array.from({ length: PAD_DOCUMENT.MAX_OPTIONS + 10 }, (_, index) => index)
    expect(withTargetOptions(select('i', [{ value: -1 }], true), many).options).toHaveLength(PAD_DOCUMENT.MAX_OPTIONS)
  })
})
