import { PAD_DOCUMENT, collectControlIssues, type PadControl, type PadOption } from './pad-document'
import type { PaletteRange } from './oscquery'

// 選択の候補をターゲットの OSCQuery の RANGE.VALS から実行時に取る(D-179)。印(optionsFromTarget)の付いた選択は、
// 文書の options を先頭の固定の候補にし、その後ろへターゲットの VALS を足す。ブリッジ(値の検証)と SPA(画面の候補)が
// 同じ関数で候補を決めるので、画面に出た候補は送れる。名前空間は保管しない(D-164)ので、候補は osc.queryTargets の
// いまのパレットから毎回作る

/** パレットの項目のうち、候補を引くのに要る欄(osc.queryTargets の palette の項目がそのまま当てはまる) */
export interface TargetPaletteEntry {
  address: string
  range: readonly (PaletteRange | null)[]
}

const valueKey = (value: number | string | boolean) => `${typeof value}:${String(value)}`

/**
 * そのアドレスの引数(0 始まり)の VALS を、全ターゲットの和集合で返す(重なりを除き、見つけた順)。型はここでは見ない
 * (操作の型に合わない値は withTargetOptions が落とす)
 */
export function targetVals(palette: Iterable<TargetPaletteEntry>, address: string, argIndex: number): (number | string | boolean)[] {
  const seen = new Set<string>()
  const values: (number | string | boolean)[] = []
  for (const entry of palette) {
    if (entry.address !== address) continue
    for (const value of entry.range[argIndex]?.vals ?? []) {
      const key = valueKey(value)
      if (seen.has(key)) continue
      seen.add(key)
      values.push(value)
    }
  }
  return values
}

/** 1 つの値が、その型の選択の候補になれるか(候補の規則は文書の意味検証と同じものを当てる) */
export function fitsSelectOption(type: PadControl['type'], value: number | string | boolean): value is number | string {
  if (typeof value === 'boolean') return false
  return collectControlIssues({ kind: 'select', type, options: [{ value }] }, []).length === 0
}

/**
 * 選択の候補に、ターゲットの VALS を足した操作を返す。印の無い操作・選択でない操作はそのまま返す。
 * 固定の候補を先に置き、VALS は型に合うものだけを、固定の候補と重ならないように後ろへ並べる(候補の上限まで)
 */
export function withTargetOptions<C extends PadControl>(control: C, vals: readonly (number | string | boolean)[]): C {
  if (control.kind !== 'select' || control.optionsFromTarget !== true) return control
  const options: PadOption[] = [...(control.options ?? [])]
  const seen = new Set(options.map(option => valueKey(option.value)))
  for (const value of vals) {
    if (options.length >= PAD_DOCUMENT.MAX_OPTIONS) break
    if (!fitsSelectOption(control.type, value) || seen.has(valueKey(value))) continue
    seen.add(valueKey(value))
    options.push({ value })
  }
  return { ...control, options }
}
