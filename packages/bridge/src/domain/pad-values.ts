import {
  PAD_DOCUMENT,
  PAD_ROW_KEY_PATTERN,
  PROJECT_FILE,
  hasLoneSurrogate,
  fitsSelectOption,
  isHoldingWidget,
  OSC_BATCH,
  padCellAddress,
  padTargetRowKeys,
  padTargetRows,
  targetVals,
  withTargetOptions,
  type OscArg,
  type PadArg,
  type PadCompositeWidget,
  type PadControl,
  type PadDocument,
  type PadField,
  type PadTableColumn,
  type PadTableWidget,
  type PadValue,
  type PadValueWidget,
  type TargetPaletteEntry,
} from '@oscdesk/shared'

// パッドの保持値(D-169)。サーフェス定義のパラメータに代わって、パッドの値を持つ部品(表は行と欄)を保持値の単位にする。
// 値は型タグの無い JSON の値で持ち、OSC の引数へは部品の型と値域から直す(判定の正はブリッジだけ。D-122)。
// I/O を持たない純粋な状態で、保存・送信・配信は pad-manager が受け持つ。
//
// 同じアドレスの値の部品(スライダーと数値の入力を並べる使い方。D-167 の限界)は、値を先に置いた部品(文書の widgets の
// 並びで最初の、表示だけでない値の部品)が持つ。後の部品の操作は、自分の値域で確かめたうえで持ち主の型で送り、持ち主の値に入れる。
// 同じアドレスへ 2 つの保持値を持つと、再送でどちらが後に届くかで食い違うため

type ValueHolder = PadValueWidget | PadCompositeWidget
/** 値を持つ操作(値の部品・組み合わせの引数・表の欄)の、送る型を決める欄だけ */
type Control = Pick<PadValueWidget | PadField | PadTableColumn, 'kind' | 'type'> & {
  min?: number | undefined
  max?: number | undefined
  maxLength?: number | undefined
  options?: readonly { value: number | string }[] | undefined
  optionsFromTarget?: boolean | undefined
}

/**
 * 選択の候補に足すターゲットの VALS(D-181)。引数の位置(0 始まり)ごとに引く。渡さなければ(保持値の採用・再送・エコーの照合)、
 * ターゲットの候補を取る選択は候補への所属を問わない。ターゲットの名前空間は保管しないので、起動直後・ターゲットが落ちている間に
 * 保持値を候補に無いとして捨てない(利用者の選択を失わない)
 */
type TargetValsAt = (argIndex: number) => readonly (number | string | boolean)[]
/** 1 つの操作の VALS を引く。ターゲットの候補を取る選択のときだけ呼ぶ(パレットは全ターゲットで 26 万件まで届くので、スライダーの操作のたびに走査しない) */
type TargetVals = () => readonly (number | string | boolean)[]

export type ArgsResult = { ok: true; args: OscArg[] } | { ok: false; reason: string }

export interface HeldWidgetValue { widget: string; address: string; value: PadValue }
export interface HeldCellValue { widget: string; key: string; column: string; address: string; value: PadValue }
/** 保存とプロジェクトの書き出しに使う全量 */
export interface PersistedPadValues { widgets: HeldWidgetValue[]; rows: HeldCellValue[] }

export interface PadValueEntries {
  widgets: { widget: string; value: PadValue }[]
  rows: { widget: string; key: string; column: string; value: PadValue }[]
}
export interface PadEchoEntries {
  widgets: { widget: string; value?: PadValue }[]
  rows: { widget: string; key: string; column: string; value?: PadValue }[]
}

/**
 * 値の変更の検査の結果。commit を呼んだときだけ保持値に入れる(送れなかった値を保持値に残さないよう、送ってから入れる)。
 * commit は変わったか(changed)と、配る部品ごとの値を返す
 */
export type PadSetResult =
  | { ok: true; address: string; args: OscArg[]; commit: () => { changed: boolean; entries: PadValueEntries } }
  | { ok: false; reason: string }

export const MAX_HELD_CELLS = PROJECT_FILE.MAX_HELD_ROWS
const INT32_MIN = -2_147_483_648
const INT32_MAX = 2_147_483_647

const fitsFloat32 = (value: number) => Number.isFinite(value) && Number.isFinite(Math.fround(value))
const isInt32 = (value: number) => Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX
const isOscText = (value: string, max: number) => value.length <= max && !value.includes('\0') && !hasLoneSurrogate(value)

/** 表の 1 マスのアドレス(/<表のアドレス>/<行のキー>/<欄のアドレス>。D-164) */
export function cellAddress(table: Pick<PadTableWidget, 'address'>, key: string, relative: string): string {
  return padCellAddress(table.address, key, relative)
}

export function isRowKey(key: string): boolean {
  return PAD_ROW_KEY_PATTERN.test(key)
}

/** UI で管理する行の一覧を keysAddress へ送るメッセージ(行のキーを s で並べる。D-169)。一覧を送らない表は null */
export function keyListMessage(table: PadTableWidget): { address: string; args: OscArg[] } | null {
  if (table.rows.source !== 'ui' || table.rows.keysAddress === undefined) return null
  return { address: table.rows.keysAddress, args: table.rows.keys.map(row => ({ type: 's' as const, value: row.key })) }
}

/**
 * 同じパッドを採用し直したときの、UI で管理する行の変化(HID-557)。keyLists は行の一覧(追加・削除・並べ替え、keysAddress の
 * 変更)が変わった表の、keysAddress へ送る一覧。added は足した行(前の採用に無かった表の行を含む)。
 * 前の採用に無かった表は、行が 1 つも無ければ一覧を送らない(空の一覧でターゲットの行を消さない)
 */
export function uiRowChanges(previous: PadDocument, next: PadDocument): { keyLists: { address: string; args: OscArg[] }[]; added: { widget: string; key: string }[] } {
  const keyLists: { address: string; args: OscArg[] }[] = []
  const added: { widget: string; key: string }[] = []
  for (const table of next.widgets) {
    if (table.kind !== 'table' || table.rows.source !== 'ui') continue
    const before = previous.widgets.find(widget => widget.id === table.id)
    // 行の根のアドレスを変えた表は、保持値がアドレスごと落ちるので(adopt)、新しい表として行の一覧と初めの値を送り直す
    const beforeRows = before?.kind === 'table' && before.rows.source === 'ui' && before.address === table.address ? before.rows : null
    const keys = table.rows.keys.map(row => row.key)
    const message = keyListMessage(table)
    if (message !== null) {
      const changed = beforeRows === null
        ? keys.length > 0
        : beforeRows.keysAddress !== table.rows.keysAddress || beforeRows.keys.map(row => row.key).join('/') !== keys.join('/')
      if (changed) keyLists.push(message)
    }
    const known = new Set(beforeRows?.keys.map(row => row.key) ?? [])
    for (const key of keys) {
      if (!known.has(key)) added.push({ widget: table.id, key })
    }
  }
  return { keyLists, added }
}

/**
 * プロジェクトファイル(版 3。D-175)の保持値(部品・行・欄の id と値)に、そのパッドでのアドレスを付ける。パッドに無い部品・
 * 値を持たない部品・欄に当たらないもの・アドレスの持ち主でない部品の値は落とす(adopt が型・値域・行で確かめ直す)。
 * 持ち主は adopt と同じ規則(そのアドレスで先に置いた、表示だけでない値の部品)。持ち主でない部品の値を通すと、ファイルの並び次第で
 * 持ち主の値を押しのけて保持される(PR #187 のレビュー)
 */
export function withAddresses(pad: PadDocument, values: PadValueEntries): PersistedPadValues {
  const widgets = new Map(pad.widgets.map(widget => [widget.id, widget]))
  const owners = new Map<string, string>()
  for (const widget of pad.widgets) {
    if (!isHoldingWidget(widget) || widget.kind === 'table' || widget.readOnly === true || owners.has(widget.address)) continue
    owners.set(widget.address, widget.id)
  }
  const result: PersistedPadValues = { widgets: [], rows: [] }
  for (const entry of values.widgets) {
    const widget = widgets.get(entry.widget)
    if (widget === undefined || !isHoldingWidget(widget) || widget.kind === 'table' || owners.get(widget.address) !== widget.id) continue
    result.widgets.push({ widget: widget.id, address: widget.address, value: entry.value })
  }
  for (const entry of values.rows) {
    const table = widgets.get(entry.widget)
    if (table?.kind !== 'table' || !isRowKey(entry.key)) continue
    const column = table.columns.find(candidate => candidate.id === entry.column)
    if (column === undefined) continue
    result.rows.push({ widget: table.id, key: entry.key, column: column.id, address: cellAddress(table, entry.key, column.address), value: entry.value })
  }
  return result
}

/** 決まった値(ボタン・表のアクション)の引数を OSC の引数にする。T / F は値を持たない型タグのまま送る(HID-492・D-167) */
export function padArgsToOsc(args: readonly PadArg[]): ArgsResult {
  return { ok: true, args: args.map(arg => ({ ...arg })) }
}

/** 1 つの値を、値を持つ操作の型と値域で 1 つの OSC の引数にする(組み合わせの型の引数・表の欄と、色以外の部品) */
function scalarArg(control: Control, value: PadValue, vals?: TargetVals): OscArg | string {
  const label = control.kind
  switch (control.kind) {
    case 'toggle':
      if (typeof value !== 'boolean') return `type-mismatch: ${label} expects a boolean`
      // bool は部品のアドレスの型に従う(D-167): T は OSC 1.0 の T / F の型タグ、i は 0 / 1(D-017)
      if (control.type === 'T') return { type: value ? 'T' : 'F' }
      return { type: 'i', value: value ? 1 : 0 }
    case 'slider':
    case 'number': {
      if (typeof value !== 'number') return `type-mismatch: ${label} expects a number`
      if (control.type === 'i' ? !isInt32(value) : !fitsFloat32(value)) return `type-mismatch: ${label} expects ${control.type === 'i' ? 'an int32' : 'a float32'}`
      if ((control.min !== undefined && value < control.min) || (control.max !== undefined && value > control.max)) return `out-of-range: ${String(value)}`
      return { type: control.type as 'i' | 'f', value }
    }
    case 'select': {
      // ターゲットの候補を取る選択は、操作のときだけ今の VALS を足した候補で確かめる(vals が無ければ所属を問わず、型に合う
      // 候補になれる値か — i は int32・f は float32・s は OSC の文字列 — だけを見る。保存した値やプロジェクトファイルから
      // 送れない値を通さない)
      if (control.optionsFromTarget === true) {
        if (typeof value === 'boolean' || Array.isArray(value) || !fitsSelectOption(control.type, value)) return `type-mismatch: select expects a value of type ${control.type}`
        if (vals !== undefined && !(withTargetOptions(control as PadControl, vals()).options ?? []).some(option => option.value === value)) return 'not-an-option'
      } else if (!(control.options ?? []).some(option => option.value === value)) return 'not-an-option'
      if (control.type === 's') return typeof value === 'string' ? { type: 's', value } : 'type-mismatch: select expects a string'
      if (typeof value !== 'number') return 'type-mismatch: select expects a number'
      return { type: control.type as 'i' | 'f', value }
    }
    case 'text':
      if (typeof value !== 'string') return 'type-mismatch: text expects a string'
      if (!isOscText(value, control.maxLength ?? PAD_DOCUMENT.MAX_STRING_CHARS)) return 'invalid-text'
      return { type: 's', value }
    default:
      return `type-mismatch: ${label} needs several arguments`
  }
}

/** 値を持つ部品・組み合わせの型の値を OSC の引数にする(型と値域を確かめる) */
export function holderArgs(widget: ValueHolder, value: PadValue, valsAt?: TargetValsAt, held?: PadValue): ArgsResult {
  if (widget.kind === 'composite') {
    if (!Array.isArray(value) || value.length !== widget.fields.length) return { ok: false, reason: `type-mismatch: ${widget.id} expects ${String(widget.fields.length)} values` }
    const args: OscArg[] = []
    for (const [index, field] of widget.fields.entries()) {
      // 組み合わせは全引数を 1 メッセージで送るので、触っていない引数(保持値と同じ値)は候補への所属を問わない。問うと、ターゲットの
      // 候補から消えた値を 2 つ以上持つ組み合わせは、どちらを選び直してももう片方で断られ、新しい候補へ変えられなくなる(PR #192 のレビュー)
      // f は float32 で往復するので、エコー(画面の表示値)由来の値も float32 で同じなら触っていないとみなす(PR #192 のレビュー)
      const before = Array.isArray(held) && held.length === value.length ? held[index] : undefined
      const after = value[index]
      const unchanged = before !== undefined && (before === after
        || (field.type === 'f' && typeof before === 'number' && typeof after === 'number' && Math.fround(before) === Math.fround(after)))
      const arg = scalarArg(field, value[index]!, valsAt === undefined || unchanged ? undefined : () => valsAt(index))
      if (typeof arg === 'string') return { ok: false, reason: `${arg} (${widget.id}.${field.id})` }
      args.push(arg)
    }
    return { ok: true, args }
  }
  if (widget.kind === 'color') {
    // ffff は 0〜1 の小数 4 つ。r(RGBA の 32 ビット)は wire と osc-codec がまだ運べない(T / F は HID-492 で運べるようになった)
    if (widget.type !== 'ffff') return { ok: false, reason: `unsupported-type: ${widget.type}` }
    if (!Array.isArray(value) || value.length !== 4 || !value.every(part => typeof part === 'number' && part >= 0 && part <= 1)) {
      return { ok: false, reason: `type-mismatch: ${widget.id} expects four numbers between 0 and 1` }
    }
    return { ok: true, args: (value as number[]).map(part => ({ type: 'f' as const, value: part })) }
  }
  if (Array.isArray(value)) return { ok: false, reason: `type-mismatch: ${widget.id} expects a single value` }
  const arg = scalarArg(widget, value, valsAt === undefined ? undefined : () => valsAt(0))
  return typeof arg === 'string' ? { ok: false, reason: `${arg} (${widget.id})` } : { ok: true, args: [arg] }
}

/** 表の欄の値を OSC の引数にする */
export function columnArgs(column: PadTableColumn, value: PadValue, valsAt?: TargetValsAt): ArgsResult {
  if (Array.isArray(value)) return { ok: false, reason: `type-mismatch: ${column.id} expects a single value` }
  const arg = scalarArg(column, value, valsAt === undefined ? undefined : () => valsAt(0))
  return typeof arg === 'string' ? { ok: false, reason: `${arg} (${column.id})` } : { ok: true, args: [arg] }
}

// f は float32 で往復するので、端の値はわずかに外へ出て返ることがある。float32 に丸めた端までは受けて端に寄せる
function withinRange(value: number, min: number | undefined, max: number | undefined, float: boolean): number | undefined {
  const low = min === undefined ? undefined : float ? Math.fround(min) : min
  const high = max === undefined ? undefined : float ? Math.fround(max) : max
  if ((low !== undefined && value < Math.min(low, min!)) || (high !== undefined && value > Math.max(high, max!))) return undefined
  if (min !== undefined && value < min) return min
  if (max !== undefined && value > max) return max
  return value
}

/** 受けた 1 つの引数を、操作の値として読む(エコーの表示用)。読めなければ undefined */
function scalarValue(control: Control, arg: OscArg | undefined, vals?: TargetVals): PadValue | undefined {
  if (arg === undefined) return undefined
  switch (control.kind) {
    case 'toggle':
      if (control.type === 'T') return arg.type === 'T' ? true : arg.type === 'F' ? false : undefined
      if (arg.type !== 'i' || (arg.value !== 0 && arg.value !== 1)) return undefined
      return arg.value === 1
    case 'slider':
    case 'number':
      if ((arg.type !== 'i' && arg.type !== 'f') || arg.type !== control.type || !Number.isFinite(arg.value)) return undefined
      return withinRange(arg.value, control.min, control.max, arg.type === 'f')
    case 'select': {
      if ((arg.type !== 'i' && arg.type !== 'f' && arg.type !== 's') || arg.type !== control.type) return undefined
      const received = arg.value
      // ターゲットの候補を取る選択は今の VALS も候補にして読む(f は float32 で往復するので、候補の値に寄せて画面の候補と合わせる)
      const fromTarget = control.optionsFromTarget === true
      const options = fromTarget && vals !== undefined ? withTargetOptions(control as PadControl, vals()).options ?? [] : control.options ?? []
      const option = options.find(candidate => arg.type === 'f' && typeof candidate.value === 'number'
        ? Math.fround(candidate.value) === Math.fround(received as number)
        : candidate.value === received)
      // 候補に無い値も型が合えばそのまま読む(候補は実行時に変わる。D-181)
      return option?.value ?? (fromTarget ? received : undefined)
    }
    case 'text':
      return arg.type === 's' ? arg.value : undefined
    default:
      return undefined
  }
}

export function holderValue(widget: ValueHolder, args: readonly OscArg[], valsAt?: TargetValsAt): PadValue | undefined {
  if (widget.kind === 'composite') {
    if (args.length !== widget.fields.length) return undefined
    const values: (boolean | number | string)[] = []
    for (const [index, field] of widget.fields.entries()) {
      const value = scalarValue(field, args[index], valsAt === undefined ? undefined : () => valsAt(index))
      if (value === undefined || Array.isArray(value)) return undefined
      values.push(value)
    }
    return values
  }
  if (widget.kind === 'color') {
    if (widget.type !== 'ffff' || args.length !== 4) return undefined
    const parts: number[] = []
    for (const arg of args) {
      if (arg.type !== 'f') return undefined
      const part = withinRange(arg.value, 0, 1, true)
      if (part === undefined) return undefined
      parts.push(part)
    }
    return parts
  }
  return args.length === 1 ? scalarValue(widget, args[0], valsAt === undefined ? undefined : () => valsAt(0)) : undefined
}

// Unity の受け口(OscReceiver)は T / F を bool として受けるが、エコーでは i の 0 / 1 に直して返す(NormalizeForEcho)。
// T のトグルのエコーに限り i の 0 / 1 を T / F と同じに読む。読まないと、受け口が正しく受けていても T のトグルは
// 毎回「食い違い」の警告になり、画面にもエコーの値が出ない。送るのは T / F のまま(D-172)
function echoArg(control: Control | undefined, arg: OscArg): OscArg {
  if (control?.kind !== 'toggle' || control.type !== 'T' || arg.type !== 'i' || (arg.value !== 0 && arg.value !== 1)) return arg
  return arg.value === 1 ? { type: 'T' } : { type: 'F' }
}

function holderEchoArgs(widget: ValueHolder, args: readonly OscArg[]): OscArg[] {
  if (widget.kind === 'composite') return args.map((arg, index) => echoArg(widget.fields[index], arg))
  if (widget.kind === 'color') return [...args]
  return args.map(arg => echoArg(widget, arg))
}

function columnValue(column: PadTableColumn, args: readonly OscArg[], valsAt?: TargetValsAt): PadValue | undefined {
  return args.length === 1 ? scalarValue(column, args[0], valsAt === undefined ? undefined : () => valsAt(0)) : undefined
}

// 保持値とエコーを比べる。f は float32 で往復するので丸めて比べる
function sameArgs(a: readonly OscArg[], b: readonly OscArg[]): boolean {
  if (a.length !== b.length) return false
  return a.every((arg, index) => {
    const other = b[index]!
    if (arg.type !== other.type) return false
    if (arg.type === 'f') return Math.fround(arg.value) === Math.fround((other as { value: number }).value)
    // T / F は型タグだけで値を持たない(型が同じなら同じ)
    if (arg.type === 'T' || arg.type === 'F') return true
    if (arg.type === 'b' || other.type === 'b' || other.type === 'T' || other.type === 'F') return false
    return arg.value === other.value
  })
}

const sameValue = (a: PadValue, b: PadValue) => JSON.stringify(a) === JSON.stringify(b)
const cellId = (widget: string, key: string, column: string) => `${widget}\u0000${key}\u0000${column}`

export interface PadValues {
  /**
   * パッドを採用し、保持値を from(保存した値か、同じパッドの今の値)で置き換える。今のパッドで成り立つものだけを残す:
   * 値の部品はアドレスに持ち主の部品があり、その型と値域で読める値。表のマスは同じ id の表と欄があり、アドレスが変わっておらず、
   * キーが正しく(UI で管理する行は一覧にあり)、欄の型と値域で読める値。落とした数を返す
   */
  adopt(pad: PadDocument, from: PersistedPadValues): number
  /** 採用なしにする(採用中のパッドを消した。HID-568)。保持値も部品の索引も空にし、同期・ロックの単位に古いパッドを残さない */
  clear(): void
  set(widgetId: string, value: PadValue): PadSetResult
  setCell(widgetId: string, key: string, columnId: string, value: PadValue): PadSetResult
  /**
   * 表のアクションの送るもの(row は key の行、all は全行)。ターゲットが持つ行の全行は、保持値にある行と、namespace(OSCQuery の
   * 名前空間のアドレス。全行のアクションのときだけ読む)から拾った行(SPA が表に出す行と同じ規則。HID-500)。
   * sendValues のアクションは、決まった値の前に行の一覧(UI で管理する行で keysAddress があれば)とその範囲の行の「送り直す」欄の
   * 保持値を置き、bundle を true にする(1 データグラムで送る。HID-557)。keyList は先頭が行の一覧か(行のロックに引かない)
   */
  actionMessages(widgetId: string, actionId: string, key: string | undefined, namespace?: () => Iterable<string>): { ok: true; messages: { address: string; args: OscArg[] }[]; bundle: boolean; keyList: boolean } | { ok: false; reason: string }
  /** そのマスに保持値があるか(足した行の初めの値で、引き継いだ値を上書きしないため。HID-557) */
  hasCell(widgetId: string, key: string, columnId: string): boolean
  /** 保持している表のマスの数(保持値の上限の残り枠を数えるため。HID-564) */
  heldCellCount(): number
  /** 自動の再送と手動の同期で送るもの(「送り直す」の部品だけ。UI で管理する行の一覧を先に置く) */
  resendMessages(): { address: string; args: OscArg[] }[]
  /** 受けたエコーを部品の語彙に直し、保持値のある単位ごとに食い違うかを添える。当たる部品が無ければ空 */
  echo(address: string, args: readonly OscArg[]): PadEchoEntries & { checked: { unit: string; mismatch: boolean }[] }
  entries(): PadValueEntries
  snapshot(): PersistedPadValues
  /** 持ち主の部品ごとの値(プロジェクトファイルの書き出し。D-175)。同じアドレスの後の部品には載せない */
  snapshotEntries(): PadValueEntries
  /** ロックの単位が採用中のパッドにあるか */
  isLockable(widget: string, key?: string): boolean
  /**
   * そのアドレスへの送信が当たるパッドのロックの単位(同じアドレスの値の部品と、表の行。表の行は行の根の下のどのアドレスも
   * その行に当たる)。osc.message・osc.batch・表のアクションからパッドのロックを素通りさせないために使う
   */
  lockRefsOfAddress(address: string): ({ widget: string } | { widget: string; key: string })[]
  /** 値の部品の、ロックを確かめる単位(同じアドレスの部品すべて。どの部品からの操作も同じ保持値を書き換えるため) */
  lockWidgetsOf(widgetId: string): string[]
}

export function createPadValues(deps: {
  /** そのアドレスの OSCQuery のパレットの項目(見つけたターゲットすべて)。選択の候補をターゲットの VALS から取るのに使う(D-181) */
  targetPalette?: (address: string) => Iterable<TargetPaletteEntry>
} = {}): PadValues {
  // 操作のときに、そのアドレスの引数の VALS を引く(ターゲットが無ければ空の候補で確かめる)
  const valsAt = (address: string): TargetValsAt => (argIndex) => targetVals(deps.targetPalette?.(address) ?? [], address, argIndex)
  let pad: PadDocument | null = null
  // アドレス → 値を持つ部品(持ち主)と、同じアドレスの部品(持ち主を含む。表示だけの部品も載せる)
  let owners = new Map<string, ValueHolder>()
  let sharing = new Map<string, ValueHolder[]>()
  let widgetsById = new Map<string, PadDocument['widgets'][number]>()
  // 値は持ち主のアドレスで持つ(同じアドレスへ 2 つの値を持たない)
  let held = new Map<string, HeldWidgetValue>()
  let cells = new Map<string, HeldCellValue>()
  // 表ごとの保持値にある行のキー(ターゲットが持つ行の数の上限と、全行のアクションの送り先に使う)
  let rowKeys = new Map<string, Set<string>>()
  const noteRow = (widgetId: string, key: string) => {
    const keys = rowKeys.get(widgetId) ?? new Set<string>()
    keys.add(key)
    rowKeys.set(widgetId, keys)
  }

  const holderOf = (id: string): ValueHolder | undefined => {
    const widget = widgetsById.get(id)
    return widget !== undefined && isHoldingWidget(widget) && widget.kind !== 'table' ? widget : undefined
  }
  const tableOf = (id: string): PadTableWidget | undefined => {
    const widget = widgetsById.get(id)
    return widget?.kind === 'table' ? widget : undefined
  }
  // UI で管理する行のキーの索引(表の文書ごと。文書は採用し直すと別のオブジェクトになる)。行を線形に探すと、保存の送信待ちを
  // 抱えた同期の段ごとに 1,000 行 × 16 欄の表で数百万回の比較になる(PR #196 のレビュー)
  const rowKeySets = new WeakMap<PadTableWidget, Set<string>>()
  const knownRow = (table: PadTableWidget, key: string) => {
    if (!isRowKey(key)) return false
    if (table.rows.source !== 'ui') return true
    let keys = rowKeySets.get(table)
    if (keys === undefined) {
      keys = new Set(table.rows.keys.map(row => row.key))
      rowKeySets.set(table, keys)
    }
    return keys.has(key)
  }

  // 持ち主の値を、同じアドレスの部品すべての値として載せる
  const widgetEntries = (address: string, value: PadValue) =>
    (sharing.get(address) ?? []).map(widget => ({ widget: widget.id, value }))

  const index = (next: PadDocument) => {
    pad = next
    widgetsById = new Map(next.widgets.map(widget => [widget.id, widget]))
    owners = new Map()
    sharing = new Map()
    for (const widget of next.widgets) {
      if (!isHoldingWidget(widget) || widget.kind === 'table') continue
      sharing.set(widget.address, [...(sharing.get(widget.address) ?? []), widget])
      if (widget.readOnly !== true && !owners.has(widget.address)) owners.set(widget.address, widget)
    }
  }

  const keepWidget = (entry: HeldWidgetValue): HeldWidgetValue | null => {
    const owner = owners.get(entry.address)
    if (owner === undefined || !holderArgs(owner, entry.value).ok) return null
    return { widget: owner.id, address: entry.address, value: entry.value }
  }
  const keepCell = (entry: HeldCellValue): HeldCellValue | null => {
    const table = tableOf(entry.widget)
    const column = table?.columns.find(candidate => candidate.id === entry.column)
    if (table === undefined || column === undefined || !knownRow(table, entry.key)) return null
    if (cellAddress(table, entry.key, column.address) !== entry.address || !columnArgs(column, entry.value).ok) return null
    return { ...entry }
  }

  return {
    clear() {
      pad = null
      widgetsById = new Map()
      owners = new Map()
      sharing = new Map()
      held = new Map()
      cells = new Map()
      rowKeys = new Map()
    },
    adopt(next, from) {
      index(next)
      held = new Map()
      cells = new Map()
      rowKeys = new Map()
      let dropped = 0
      // 持ち主の id で記録された値を先に入れる。アドレスで持ち主へ読み替える値(部品の id が変わった保存値など)が先に並んでも、
      // 持ち主自身の値を押しのけない(PR #187 のレビュー)
      const ownFirst = [...from.widgets].sort((a, b) =>
        Number(owners.get(b.address)?.id === b.widget) - Number(owners.get(a.address)?.id === a.widget))
      for (const entry of ownFirst) {
        const kept = keepWidget(entry)
        if (kept === null || held.has(kept.address)) dropped += 1
        else held.set(kept.address, kept)
      }
      for (const entry of from.rows) {
        const kept = cells.size < MAX_HELD_CELLS ? keepCell(entry) : null
        const id = kept === null ? '' : cellId(kept.widget, kept.key, kept.column)
        const table = kept === null ? undefined : tableOf(kept.widget)
        const keys = kept === null ? undefined : rowKeys.get(kept.widget)
        const overTable = kept !== null && table?.rows.source === 'target' && !(keys?.has(kept.key) ?? false) && (keys?.size ?? 0) >= PAD_DOCUMENT.MAX_TABLE_ROWS
        if (kept === null || cells.has(id) || overTable) dropped += 1
        else {
          cells.set(id, kept)
          noteRow(kept.widget, kept.key)
        }
      }
      return dropped
    },

    set(widgetId, value) {
      const widget = holderOf(widgetId)
      if (widget === undefined) return { ok: false, reason: widgetsById.has(widgetId) ? `not-a-value-widget: ${widgetId}` : `unknown-widget: ${widgetId}` }
      if (widget.readOnly === true) return { ok: false, reason: `read-only: ${widgetId}` }
      // 操作した部品の値域で確かめてから、持ち主の型で送る(同じアドレスの型を 1 つに揃える)
      const previous = held.get(widget.address)?.value
      const own = holderArgs(widget, value, valsAt(widget.address), previous)
      if (!own.ok) return own
      const owner = owners.get(widget.address)!
      const sent = owner === widget ? own : holderArgs(owner, value, valsAt(widget.address), previous)
      if (!sent.ok) return { ok: false, reason: `owner-mismatch: ${owner.id} ${sent.reason}` }
      const address = widget.address
      return {
        ok: true, address, args: sent.args,
        commit: () => {
          const previous = held.get(address)
          held.set(address, { widget: owner.id, address, value })
          return { changed: previous === undefined || !sameValue(previous.value, value), entries: { widgets: widgetEntries(address, value), rows: [] } }
        },
      }
    },

    setCell(widgetId, key, columnId, value) {
      const table = tableOf(widgetId)
      if (table === undefined) return { ok: false, reason: widgetsById.has(widgetId) ? `not-a-table: ${widgetId}` : `unknown-widget: ${widgetId}` }
      const column = table.columns.find(candidate => candidate.id === columnId)
      if (column === undefined) return { ok: false, reason: `unknown-column: ${widgetId}.${columnId}` }
      if (!knownRow(table, key)) return { ok: false, reason: `unknown-row: ${widgetId}[${key}]` }
      const converted = columnArgs(column, value, valsAt(cellAddress(table, key, column.address)))
      if (!converted.ok) return converted
      const id = cellId(widgetId, key, columnId)
      // ターゲットが持つ行のキーは外から来るので、持てる数を超えたら新しい行を断る(保持値と保存が際限なく膨らまないように)
      if (!cells.has(id) && cells.size >= MAX_HELD_CELLS) return { ok: false, reason: `too-many-rows: limit ${String(MAX_HELD_CELLS)}` }
      // ターゲットが持つ行は 1 つの表で UI で管理する行と同じ数まで(全行のアクションが 1 回の押下で送る数を抑える)
      const keys = rowKeys.get(widgetId)
      if (table.rows.source === 'target' && !(keys?.has(key) ?? false) && (keys?.size ?? 0) >= PAD_DOCUMENT.MAX_TABLE_ROWS) {
        return { ok: false, reason: `too-many-rows: limit ${String(PAD_DOCUMENT.MAX_TABLE_ROWS)} per table` }
      }
      const address = cellAddress(table, key, column.address)
      return {
        ok: true, address, args: converted.args,
        commit: () => {
          const previous = cells.get(id)
          cells.set(id, { widget: widgetId, key, column: columnId, address, value })
          noteRow(widgetId, key)
          return { changed: previous === undefined || !sameValue(previous.value, value), entries: { widgets: [], rows: [{ widget: widgetId, key, column: columnId, value }] } }
        },
      }
    },

    actionMessages(widgetId, actionId, key, namespace) {
      const table = tableOf(widgetId)
      if (table === undefined) return { ok: false, reason: `unknown-widget: ${widgetId}` }
      const action = (table.actions ?? []).find(candidate => candidate.id === actionId)
      if (action === undefined) return { ok: false, reason: `unknown-action: ${widgetId}.${actionId}` }
      const args = padArgsToOsc(action.args)
      if (!args.ok) return args
      let keys: string[]
      if (action.scope === 'row') {
        if (key === undefined || !knownRow(table, key)) return { ok: false, reason: `unknown-row: ${widgetId}[${String(key)}]` }
        keys = [key]
      } else {
        // ターゲットが持つ行(source target)は、まだ値を送っていない行も名前空間に載っていれば届ける(画面に出ている行すべて。HID-500)
        keys = table.rows.source === 'ui'
          ? table.rows.keys.map(row => row.key)
          : padTargetRows(rowKeys.get(widgetId) ?? [], namespace === undefined ? [] : padTargetRowKeys(table.address, namespace()))
      }
      const fixed = keys.map(row => ({ address: cellAddress(table, row, action.address), args: args.args.map(arg => ({ ...arg })) }))
      if (action.sendValues !== true) return { ok: true, messages: fixed, bundle: false, keyList: false }
      // 値 → 決まった値の順(受け側が値を受けてからトリガを処理する。旧アクションの steps と同じ)。行の中は欄の並び
      const messages: { address: string; args: OscArg[] }[] = []
      const list = keyListMessage(table)
      if (list !== null) messages.push(list)
      for (const row of keys) {
        for (const column of table.columns) {
          if (!column.resend) continue
          const cell = cells.get(cellId(table.id, row, column.id))
          if (cell === undefined) continue
          const converted = columnArgs(column, cell.value)
          if (converted.ok) messages.push({ address: cell.address, args: converted.args })
        }
      }
      const all = [...messages, ...fixed]
      // まとめ送りの件数の上限(512 件。D-050)を超える並びは断る。1 つずつに切り替えて送ると、1 回の押下で 1 万件を超える
      // メッセージを同期的に撒き、受け側のソケットのバッファがあふれて値が落ちる(同期が間をおいて送るのと同じ理由。PR #191 のレビュー)
      if (all.length > OSC_BATCH.MAX_MESSAGES) return { ok: false, reason: `too-many-messages: ${String(all.length)} (limit ${String(OSC_BATCH.MAX_MESSAGES)})` }
      return { ok: true, messages: all, bundle: true, keyList: list !== null }
    },

    resendMessages() {
      if (pad === null) return []
      const messages: { address: string; args: OscArg[] }[] = []
      // UI で管理する行の一覧は行の並びと削除をターゲットへ伝えるので、行の値より先に送る(D-075 と同じ)
      for (const widget of pad.widgets) {
        const list = widget.kind === 'table' ? keyListMessage(widget) : null
        if (list !== null) messages.push(list)
      }
      for (const widget of pad.widgets) {
        if (!isHoldingWidget(widget) || widget.kind === 'table') continue
        if (owners.get(widget.address) !== widget || !widget.resend) continue
        const value = held.get(widget.address)
        if (value === undefined) continue
        const args = holderArgs(widget, value.value)
        if (args.ok) messages.push({ address: widget.address, args: args.args })
      }
      for (const widget of pad.widgets) {
        if (widget.kind !== 'table') continue
        for (const cell of cells.values()) {
          if (cell.widget !== widget.id) continue
          const column = widget.columns.find(candidate => candidate.id === cell.column)
          if (column === undefined || !column.resend) continue
          const args = columnArgs(column, cell.value)
          if (args.ok) messages.push({ address: cell.address, args: args.args })
        }
      }
      return messages
    },

    echo(address, args) {
      const result: PadEchoEntries & { checked: { unit: string; mismatch: boolean }[] } = { widgets: [], rows: [], checked: [] }
      if (pad === null) return result
      const widgets = sharing.get(address)
      if (widgets !== undefined) {
        const owner = owners.get(address) ?? widgets[0]!
        const echoed = holderEchoArgs(owner, args)
        const value = holderValue(owner, echoed, valsAt(address))
        for (const widget of widgets) result.widgets.push(value === undefined ? { widget: widget.id } : { widget: widget.id, value })
        const own = held.get(address)
        if (own !== undefined) {
          const expected = holderArgs(owner, own.value)
          if (expected.ok) result.checked.push({ unit: owner.id, mismatch: !sameArgs(expected.args, echoed) })
        }
      }
      for (const table of pad.widgets) {
        if (table.kind !== 'table' || !address.startsWith(`${table.address}/`)) continue
        const rest = address.slice(table.address.length + 1)
        const slash = rest.indexOf('/')
        if (slash <= 0) continue
        const key = rest.slice(0, slash)
        const column = table.columns.find(candidate => candidate.address === rest.slice(slash + 1))
        if (column === undefined || !knownRow(table, key)) continue
        const echoed = args.map(arg => echoArg(column, arg))
        const value = columnValue(column, echoed, valsAt(address))
        result.rows.push(value === undefined ? { widget: table.id, key, column: column.id } : { widget: table.id, key, column: column.id, value })
        const own = cells.get(cellId(table.id, key, column.id))
        if (own !== undefined) {
          const expected = columnArgs(column, own.value)
          if (expected.ok) result.checked.push({ unit: `${table.id}[${key}].${column.id}`, mismatch: !sameArgs(expected.args, echoed) })
        }
      }
      return result
    },

    entries() {
      return {
        widgets: [...held.values()].flatMap(entry => widgetEntries(entry.address, entry.value)),
        rows: [...cells.values()].map(cell => ({ widget: cell.widget, key: cell.key, column: cell.column, value: cell.value })),
      }
    },

    snapshot() {
      return { widgets: [...held.values()].map(entry => ({ ...entry })), rows: [...cells.values()].map(cell => ({ ...cell })) }
    },

    hasCell: (widgetId, key, columnId) => cells.has(cellId(widgetId, key, columnId)),

    heldCellCount: () => cells.size,

    isLockable(widgetId, key) {
      if (key === undefined) return holderOf(widgetId) !== undefined
      const table = tableOf(widgetId)
      return table !== undefined && knownRow(table, key)
    },

    snapshotEntries() {
      return {
        widgets: [...held.values()].map(entry => ({ widget: entry.widget, value: entry.value })),
        rows: [...cells.values()].map(cell => ({ widget: cell.widget, key: cell.key, column: cell.column, value: cell.value })),
      }
    },

    lockRefsOfAddress(address) {
      if (pad === null) return []
      const refs: ({ widget: string } | { widget: string; key: string })[] = (sharing.get(address) ?? []).map(widget => ({ widget: widget.id }))
      for (const table of pad.widgets) {
        if (table.kind !== 'table' || !address.startsWith(`${table.address}/`)) continue
        const rest = address.slice(table.address.length + 1)
        const slash = rest.indexOf('/')
        const key = slash <= 0 ? rest : rest.slice(0, slash)
        if (isRowKey(key)) refs.push({ widget: table.id, key })
      }
      return refs
    },

    lockWidgetsOf(widgetId) {
      const widget = holderOf(widgetId)
      if (widget === undefined) return [widgetId]
      // 別の部品をロックした持ち主の値を、同じアドレスの別の部品から書き換えさせない(操作した部品を先に見る)
      return [widgetId, ...(sharing.get(widget.address) ?? []).map(shared => shared.id).filter(id => id !== widgetId)]
    },
  }
}
