import { randomBytes } from 'node:crypto'

import {
  isInternalAddress,
  OSC_PAD_FORMAT,
  OSC_PAD_VERSION,
  type DownstreamFrame,
  type LockRef,
  type OscArg,
  type PadDocument,
  type SyncReason,
  type TargetPaletteEntry,
  type UpstreamFrame,
} from '@oscdesk/shared'

import { describeLockRef } from './lock-manager'
import { formatStoreError, type NamedJsonStore } from './named-store'
import { applyPadDocumentEdit, type PadDocumentEditResult } from './pad-document-editor'
import { resendTargetKey, type PadResendSettings } from './pad-resend'
import { createPadValues, keyListMessage, padArgsToOsc, uiRowChanges, withAddresses, type PadValueEntries, type PersistedPadValues } from './pad-values'

type ClientId = string
type LogFn = (message?: unknown, ...optionalParams: unknown[]) => void

/** 全宛先へ 1 メッセージ送る。origin は送信ログ(D-067)の契機。送れなければ理由を返す */
export type FirePad = (address: string, args: readonly OscArg[], origin?: 'pad' | 'ui') => { ok: true } | { ok: false; reason: string }
/** 全宛先へ並びを保って送る。1 データグラムに収まれば 1 つの bundle、収まらなければ順に 1 つずつ(HID-557) */
export type FirePadBundle = (messages: readonly { address: string; args: readonly OscArg[] }[], origin?: 'pad' | 'ui') => { ok: true } | { ok: false; reason: string }

/** 同期(自動の再送と手動の同期)の送り先 1 台。name は宛先名、host と port は実際に送る先 */
export interface SyncTarget {
  readonly name: string
  readonly host: string
  readonly port: number
}

/** 採用中のパッドの名前の保存先(ブリッジ再起動をまたいで切り替えを保つ。D-080)。 */
export interface PadActiveStore {
  load(): string | undefined
  save(name: string): void
}

/** パッドごとの保持値の保存先(D-169)。ファイルでの実装は adapters/pad-values-file */
export interface PadValuesStore {
  /** 無ければ null(警告なし)。壊れていれば警告して null */
  load(name: string): PersistedPadValues | null
  save(name: string, values: PersistedPadValues): void
}

export interface PadManager {
  /** 前回採用していたパッドを読み込む。失敗しても起動は続け、採用なしのまま警告する。 */
  start(): void
  /** パッド関連の上りフレームなら処理して true を返す。 */
  handleUiFrame(frame: UpstreamFrame, clientId: ClientId): boolean
  /** プロジェクトファイル(版 3。D-175)に載せる採用中のパッドとその保持値。採用中のパッドが無ければ null */
  exportProject(): { name: string; pad: PadDocument; values: PadValueEntries } | null
  /**
   * プロジェクトの取り込み(D-090・D-175)。osc.padSave と同じく保存して採用し、保持値をファイルの値で置き換える(同じ名前を
   * 採用中でも今の値を引き継がない)。pad は呼び出し側が保存と同じ規則(形・意味・大きさ)で確かめたもので、ここでは検証し直さない。
   * 送り先へは送らない(送るのは同期)。書き込みに失敗したら採用せずに理由を返す。dropped は今のパッドに当たらず捨てた値の数
   */
  importProject(name: string, pad: PadDocument, values: PadValueEntries): { ok: true; dropped: number } | { ok: false; detail: string }
  /** ターゲットが起動した(起動 ID が変わった。D-164)。自動の再送が入っていれば、その 1 台へ保持値を送り直す */
  onTargetStarted(to: SyncTarget): void
  /** ターゲットからのエコー(D-045)。保持値と食い違えば警告し、主系のものは osc.padEcho で配る */
  handleEcho(address: string, args: readonly OscArg[], source: { name: string; primary: boolean }): void
  /** ロックの単位(widget・widget と key)が採用中のパッドにあるか */
  isLockableRef(ref: LockRef): boolean
  /** そのアドレスへの送信が当たるパッドのロックの単位(core の osc.message・osc.batch でも確かめる) */
  lockRefsOfAddress(address: string): LockRef[]
}

// UI が最後に操作してからこの間は、遅れて届く旧いエコーを食い違いとして警告しない(surface-core の ECHO_SETTLE_MS と同じ)
const ECHO_SETTLE_MS = 1_000

/** 版 1 の文書(ボタンだけ)で表しきれるか。ボタンだけで、広がりも T / F の引数も持たない */
function isV1Lossless(pad: PadDocument): boolean {
  return pad.widgets.every(widget => widget.kind === 'button'
    && (widget.rowSpan ?? 1) === 1 && (widget.columnSpan ?? 1) === 1
    && widget.args.every(arg => arg.type !== 'T' && arg.type !== 'F'))
}

const isV1Document = (value: unknown) => typeof value === 'object' && value !== null
  && (value as { format?: unknown }).format === OSC_PAD_FORMAT && (value as { version?: unknown }).version === OSC_PAD_VERSION

/**
 * OSC パッドの保管・採用・配信と、押下・値の部品の送信、保持値と同期(D-080・D-167・D-169)。
 * パッドは版 2 で保管する(版 1 のファイルは読み込むときに版 2 で書き直す)。
 * 不正なパッドは採用せず直前のものを維持し、要求元だけに理由を返す。
 * 保持値はパッドの名前ごとに保存し、採用のたびに今のパッドで成り立つものだけを戻す(pad-values の adopt)
 */
export function createPadManager(deps: {
  store: NamedJsonStore<PadDocument>
  activeStore: PadActiveStore
  publish: (frame: DownstreamFrame, target?: ClientId) => void
  fire: FirePad
  /** sendValues の表のアクションの送信(HID-557)。省くと fire で順に送る */
  fireBundle?: FirePadBundle
  /**
   * 保存で変わった行の一覧と足した行の初めの値の送信(HID-557)。同期と同じ間隔で区切って送る(最大 1,000 行 × 16 欄を一度に撒かない)。
   * items は送る直前に今の値を取り直す関数。省くと fire で続けて送る
   */
  firePaced?: (items: readonly (() => { address: string; args: readonly OscArg[] } | null)[], origin?: 'pad' | 'ui') => void
  /** 保持値の保存先。省くと保存も復元もしない */
  valuesStore?: PadValuesStore
  /** 自動の再送の設定(D-165)。省くと自動の再送をしない */
  resend?: PadResendSettings
  /** 同期の送り先を選ぶ(osc.padSync)。target は宛先名、host はブロードキャストの宛先の中の 1 台。選べなければ理由 */
  syncTargets?: (selection: { target?: string | undefined; host?: string | undefined; port?: number | undefined }) => { ok: true; targets: SyncTarget[] } | { ok: false; reason: string }
  /** 1 台へ同期を送る(/sys/sync/begin ,s reason → current() の値 → /sys/sync/end。間をおいて送り、値は段ごとに取り直す) */
  sync?: (
    to: SyncTarget, reason: SyncReason, current: () => readonly { address: string; args: readonly OscArg[] }[] | null,
    /** end まで送り終えたときだけ呼ぶ */
    onComplete: () => void,
  ) => void
  /** 操作中のロック(HID-378)。ほかの持ち主が持っていればその表示名 */
  lockedBy?: (refs: readonly LockRef[], clientId: ClientId, holder: string | undefined) => string | null
  /** OSCQuery の名前空間に載っているアドレス(見つけたターゲットのパレットすべて)。ターゲットが持つ行の表の全行のアクションに使う(HID-500) */
  namespaceAddresses?: () => Iterable<string>
  /** そのアドレスの OSCQuery のパレットの項目(見つけたターゲットすべて)。選択の候補をターゲットの VALS から取る(D-181) */
  targetPalette?: (address: string) => Iterable<TargetPaletteEntry>
  now?: () => number
  /** 版の印の前半(起動ごとに変わる値)。テストで固定するため注入できる */
  epoch?: string
  logInfo?: LogFn
  logWarn?: LogFn
}): PadManager {
  const now = deps.now ?? Date.now
  // revision は起動ごとに 1 から数え直すので、それだけでは再起動の前後の版を見分けられない。
  // 起動ごとのランダムなエポックと組にして、ブリッジのインスタンスをまたいで一意な版の印にする
  const epoch = deps.epoch ?? randomBytes(6).toString('hex')
  const logInfo = deps.logInfo ?? console.info
  const logWarn = deps.logWarn ?? console.warn
  let active: { name: string; revision: number; version: string; at: string; pad: PadDocument } | null = null
  let revision = 0
  const values = createPadValues({ ...(deps.targetPalette === undefined ? {} : { targetPalette: deps.targetPalette }) })
  const lastOperatedAt = new Map<string, number>()
  const warnedMismatch = new Set<string>()

  const listFrame = (): DownstreamFrame => ({ v: 1, type: 'osc.padList', names: deps.store.list(), active: active?.name ?? null })

  const documentFrame = (): DownstreamFrame | null => active === null ? null : {
    v: 1, type: 'osc.padDocument', name: active.name, revision: active.revision, version: active.version, at: active.at, pad: active.pad,
  }
  const valuesFrame = (full: boolean, entries: PadValueEntries): DownstreamFrame | null => active === null ? null : {
    v: 1, type: 'osc.padValues', name: active.name, version: active.version, full, widgets: entries.widgets, rows: entries.rows,
  }

  const publishIf = (frame: DownstreamFrame | null, target?: ClientId) => {
    if (frame !== null) deps.publish(frame, target)
  }

  const reject = (clientId: ClientId, code: string, detail: string) => {
    logWarn('(WARN, BRIDGE)', `Pad request rejected (${code}): ${detail}`)
    deps.publish({ v: 1, type: 'notice', level: 'error', code, detail }, clientId)
  }

  const persistValues = () => {
    if (active !== null) deps.valuesStore?.save(active.name, values.snapshot())
  }

  /**
   * 同じパッドの採用し直しで UI で管理する行が変わったら、ターゲットへ知らせる(HID-557)。行の一覧が変わった表は keysAddress へ
   * 今の一覧を 1 メッセージ送り(同期の合図は付けない。行を消したことを次の同期まで知らないままにしない)、足した行は初めの値
   * (default)のある欄を保持値に入れて送る。送れた値だけを保持値に入れる(操作の値と同じ)。保持値が変わったかを返す
   */
  const announceRowChanges = (name: string, previous: PadDocument, pad: PadDocument, clientId: ClientId): boolean => {
    const changes = uiRowChanges(previous, pad)
    // 送るものは送る直前に今の値を取り直す(間引いて送る間に操作された値を初めの値で上書きしない・消した行や別のパッドへ送らない)。
    // 行の一覧は値より先に送る(D-169 の並び)
    const items: (() => { address: string; args: readonly OscArg[] } | null)[] = []
    for (const message of changes.keyLists) {
      const widget = pad.widgets.find(candidate => candidate.kind === 'table' && candidate.rows.source === 'ui' && candidate.rows.keysAddress === message.address)
      const tableId = widget?.id
      items.push(() => {
        if (active?.name !== name || tableId === undefined) return null
        const table = active.pad.widgets.find(candidate => candidate.id === tableId)
        return table?.kind === 'table' ? keyListMessage(table) : null
      })
    }
    let changed = false
    for (const { widget, key } of changes.added) {
      const table = pad.widgets.find(candidate => candidate.id === widget)
      if (table?.kind !== 'table') continue
      // ほかのブラウザが操作中の行へは初めの値を送らない(保存を通して行のロックを素通りさせない。HID-378。PR #191 のレビュー)
      const locked = lockRejection([{ widget, key }], clientId, undefined)
      if (locked !== null) {
        logWarn('(WARN, BRIDGE)', `Defaults of ${widget}[${key}] not sent: ${locked}`)
        continue
      }
      for (const column of table.columns) {
        // ターゲットが持つ行から UI で管理する行に変えた表などで、引き継いだ値は初めの値で上書きしない
        if (column.default === undefined || values.hasCell(widget, key, column.id)) continue
        const result = values.setCell(widget, key, column.id, column.default)
        // 送れない値(予約アドレス)は保持値に入れない(送れた値だけを保持値に入れる。操作の値と同じ)
        const refused = !result.ok ? result.reason : isInternalAddress(result.address) ? `internal-address: ${result.address}` : null
        if (refused !== null || !result.ok) {
          logWarn('(WARN, BRIDGE)', `Default of ${widget}[${key}].${column.id} not sent: ${refused ?? ''}`)
          continue
        }
        if (result.commit().changed) changed = true
        const columnId = column.id
        items.push(() => (active?.name === name ? values.cellMessage(widget, key, columnId) : null))
      }
    }
    if (deps.firePaced !== undefined) deps.firePaced(items, 'pad')
    else {
      for (const item of items) {
        const message = item()
        if (message === null) continue
        const sent = deps.fire(message.address, message.args, 'pad')
        if (!sent.ok) logWarn('(WARN, BRIDGE)', `Pad "${name}" row change not sent to ${message.address}: ${sent.reason}`)
      }
    }
    return changed
  }

  /** imported はプロジェクトの取り込みの値(今の値・保存した値の代わりに当て、保存し直す)。戻り値は捨てた値の数 */
  const adopt = (name: string, pad: PadDocument, persist: boolean, imported?: PersistedPadValues, clientId: ClientId = ''): number => {
    // 行の変化を知らせるのは同じパッドの採用し直し(保存)だけ。別のパッドへの切り替えは行を足す操作ではなく、取り込みは送らない
    const previous = imported === undefined && active?.name === name ? active.pad : null
    // 同じパッドの採用し直し(上書き保存・編集の保存)は今の値を、別のパッドへの切り替えはそのパッドの保存した値を当てる
    const from = imported ?? (active?.name === name ? values.snapshot() : deps.valuesStore?.load(name) ?? { widgets: [], rows: [] })
    revision += 1
    active = { name, revision, version: `${epoch}-${String(revision)}`, at: new Date(now()).toISOString(), pad }
    const dropped = values.adopt(pad, from)
    lastOperatedAt.clear()
    warnedMismatch.clear()
    const defaulted = previous !== null && announceRowChanges(name, previous, pad, clientId)
    if (dropped > 0) {
      // 部品を消した・アドレスや型を変えた・行を消したパッドでは、もう当たらない値を捨てて保存し直す
      logInfo('(INFO, BRIDGE)', `Dropped ${String(dropped)} held pad value(s) that no longer fit pad "${name}".`)
    }
    // 取り込んだ値は、捨てたものが無くてもファイルの値で保存し直す(前の保存の値を残さない)
    if (dropped > 0 || imported !== undefined || defaulted) persistValues()
    // 取り込みは保持値を外から置き換えるので、UI に送信待ちの古い操作を捨てさせる(同じ内容のパッドでは画面を作り直さないため、
    // 捨てないと間引きの送信・入力欄の blur が取り込み前の値を新しい版で送る)。印は文書に載せる。値の全量に載せると、文書と値の
    // 全量の間に入った送信が新しい版で通る(PR #187 のレビュー)
    const document = documentFrame()
    publishIf(document !== null && imported !== undefined ? { ...document, replaced: true } as DownstreamFrame : document)
    deps.publish(listFrame())
    publishIf(valuesFrame(true, values.entries()))
    if (persist) deps.activeStore.save(name)
    logInfo('(INFO, BRIDGE)', `Pad "${name}" adopted (revision ${String(revision)}).`)
    return dropped
  }

  // 名前と版の両方で照合する(別の端末が切り替えた・同じ名前で上書きした直後の古い画面の操作が、同じ id の別の部品に当たらないように)
  const isCurrent = (name: string, version: string) => active !== null && active.name === name && active.version === version

  const lockRejection = (refs: readonly LockRef[], clientId: ClientId, holder: string | undefined): string | null => {
    if (deps.lockedBy === undefined) return null
    for (const ref of refs) {
      const owner = deps.lockedBy([ref], clientId, holder)
      if (owner !== null) return `locked: ${describeLockRef(ref)} by ${owner}`
    }
    return null
  }

  // そのアドレスへの送信が当たるロックの単位(パッドの部品・行)
  const refsOf = (address: string, _args: readonly OscArg[]): LockRef[] => values.lockRefsOfAddress(address)

  const syncTo = (to: SyncTarget, reason: SyncReason) => {
    const messages = values.resendMessages()
    logInfo('(INFO, BRIDGE)', `Syncing ${String(messages.length)} pad value(s) to "${to.name}" (${to.host}:${String(to.port)}, ${reason}).`)
    // 値は送る段ごとに今の保持値から取り直させる(同期は間をおいて送るので、途中の操作を古い値で上書きしない)
    // 採用が変わったら(別のパッドの読み込み・上書き保存)、古い同期は end を送らずに打ち切る(2 つのパッドの値を
    // 1 組の begin / end に混ぜない。新しいパッドの読み込みは送る操作ではない。PR #175 のレビュー)
    const version = active?.version
    if (deps.sync === undefined) return messages.length
    // 起動の同期は送り終えるまで記録に残す(途中でブリッジを閉じたら、再起動後に同じ起動 ID を見てやり直す。HID-499)。
    // 同じ送り先への同期を送り終えたら契機を問わず記録を外す(手動の同期で揃えた PC を再起動後に送り直さない)。
    // 記録の印は送り先の host:port なので、ブロードキャストの宛先全体への同期で揃った PC・パッドの採用が変わって打ち切られた
    // 同期の記録は残る(再起動後に一度だけ余分に送り直す側に倒す。値を欠いたまま残すより安全。打ち切りはこの起動の中ではやり直さない)
    const target = resendTargetKey(to)
    if (reason === 'boot') deps.resend?.syncStarted(target)
    deps.sync(to, reason, () => active?.version === version ? values.resendMessages() : null, () => deps.resend?.syncFinished(target))
    return messages.length
  }

  const handleSet = (frame: Extract<UpstreamFrame, { type: 'osc.padSet' | 'osc.padSetCell' }>, clientId: ClientId) => {
    if (!isCurrent(frame.name, frame.version)) return reject(clientId, 'pad-set-rejected', `stale-pad: ${frame.name}@${frame.version}`)
    const result = frame.type === 'osc.padSet' ? values.set(frame.widget, frame.value) : values.setCell(frame.widget, frame.key, frame.column, frame.value)
    if (!result.ok) return reject(clientId, 'pad-set-rejected', result.reason)
    // ほかのブラウザが操作中の部品・行は、持ち主以外からの変更を通さない(HID-378。UI の表示だけに頼らない)
    const refs: LockRef[] = [
      ...(frame.type === 'osc.padSet' ? values.lockWidgetsOf(frame.widget).map(widget => ({ widget })) : [{ widget: frame.widget, key: frame.key }]),
      ...refsOf(result.address, result.args),
    ]
    const locked = lockRejection(refs, clientId, frame.holder)
    if (locked !== null) {
      deps.publish({ v: 1, type: 'notice', level: 'error', code: 'locked', detail: locked }, clientId)
      return
    }
    const sent = deps.fire(result.address, result.args, 'ui')
    if (!sent.ok) return reject(clientId, 'pad-set-rejected', sent.reason)
    // 送れた値だけを保持値に入れる
    const { changed, entries } = result.commit()
    lastOperatedAt.set(result.address, now())
    if (changed) {
      publishIf(valuesFrame(false, entries))
      persistValues()
    }
  }

  return {
    exportProject: () => active === null ? null : { name: active.name, pad: active.pad, values: values.snapshotEntries() },
    importProject(name, pad, imported) {
      const saved = deps.store.saveValidated(name, pad)
      if (!saved.ok) return { ok: false, detail: formatStoreError(saved.error, 'pad') }
      // 同じアドレスの値の部品は持ち主の値だけを持つので、持ち主でない部品の値はここで落ちて dropped に数える
      const located = withAddresses(saved.value, imported)
      const unlocated = imported.widgets.length + imported.rows.length - located.widgets.length - located.rows.length
      return { ok: true, dropped: adopt(name, saved.value, true, located) + unlocated }
    },
    start() {
      const name = deps.activeStore.load()
      if (name === undefined) return
      const loaded = deps.store.read(name)
      if (!loaded.ok) {
        logWarn('(WARN, BRIDGE)', `Last pad not adopted: ${formatStoreError(loaded.error, 'pad')}`)
        return
      }
      adopt(name, loaded.value, false)
    },
    onTargetStarted(to) {
      if (deps.resend?.isAuto() !== true) return
      syncTo(to, 'boot')
    },
    handleEcho(address, args, source) {
      if (active === null) return
      const echo = values.echo(address, args)
      // 操作の直後の遅れた旧いエコーは食い違いとして扱わない(ドラッグ中の誤警告を避ける)
      const settling = now() - (lastOperatedAt.get(address) ?? -Infinity) < ECHO_SETTLE_MS
      for (const { unit, mismatch } of echo.checked) {
        // 同じ単位の警告は、一致に戻るまでターゲットごとに 1 回(エコーのたびに警告を積まない)
        const key = `${source.name}\u0000${unit}`
        if (!mismatch) {
          warnedMismatch.delete(key)
          continue
        }
        if (settling || warnedMismatch.has(key)) continue
        warnedMismatch.add(key)
        logWarn('(WARN, BRIDGE)', `Target "${source.name}" echo differs from the held pad value of "${unit}" (${address}).`)
      }
      if (source.primary && (echo.widgets.length > 0 || echo.rows.length > 0)) {
        deps.publish({ v: 1, type: 'osc.padEcho', version: active.version, widgets: echo.widgets, rows: echo.rows })
      }
    },
    lockRefsOfAddress: address => values.lockRefsOfAddress(address),
    isLockableRef(ref) {
      if (!('widget' in ref)) return false
      return values.isLockable(ref.widget, 'key' in ref ? ref.key : undefined)
    },
    handleUiFrame(frame, clientId) {
      if (deps.resend?.handleUiFrame(frame, clientId) === true) return true
      switch (frame.type) {
        case 'osc.padDocumentRequest': {
          deps.publish(listFrame(), clientId)
          publishIf(documentFrame(), clientId)
          publishIf(valuesFrame(true, values.entries()), clientId)
          deps.resend?.publish(clientId)
          return true
        }
        case 'osc.padLoad': {
          const loaded = deps.store.read(frame.name)
          if (!loaded.ok) {
            reject(clientId, 'pad-rejected', formatStoreError(loaded.error, 'pad'))
            return true
          }
          adopt(frame.name, loaded.value, true, undefined, clientId)
          // 今の規則に合わない部品を外して読んだ(D-174)。要求元だけに何を外したかを知らせる(保存し直したファイルの元は .backups にある)
          if (loaded.repairs !== undefined && loaded.repairs.length > 0) {
            deps.publish({ v: 1, type: 'notice', level: 'warn', code: 'pad-repaired', detail: `pad "${frame.name}": ${loaded.repairs.join('; ')}` }, clientId)
          }
          return true
        }
        case 'osc.padSave': {
          // もとにした版が採用中の版と違えば保存しない(同じ版から同時に編集した後着の保存が、先着の変更と保持値を古い写しで消さないように。D-170)
          if (frame.baseVersion !== undefined && (active?.version ?? null) !== frame.baseVersion) {
            reject(clientId, 'pad-rejected', `stale-pad: ${frame.name}@${frame.baseVersion ?? 'none'}`)
            return true
          }
          // 版 1 の文書(ボタンだけ。旧い画面・道具)での上書きで、値の部品・表を消させない
          if (isV1Document(frame.pad)) {
            // 確かめるだけなので直さない(保存では直さない。D-174)
            const existing = deps.store.read(frame.name, { repair: false })
            if (existing.ok && !isV1Lossless(existing.value)) {
              reject(clientId, 'pad-rejected', `pad "${frame.name}" has widgets that a version 1 pad cannot keep; save it as a version 2 pad`)
              return true
            }
          }
          const saved = deps.store.save(frame.name, frame.pad)
          if (!saved.ok) {
            reject(clientId, 'pad-rejected', formatStoreError(saved.error, 'pad'))
            return true
          }
          adopt(frame.name, saved.value, true, undefined, clientId)
          return true
        }
        case 'osc.padDocumentEdit': {
          let result: PadDocumentEditResult
          try {
            result = applyPadDocumentEdit(frame.draft, frame.edit)
          } catch (error) {
            logWarn('(WARN, BRIDGE)', `Pad edit failed: ${String(error)}`)
            result = { ok: false, detail: `編集できませんでした: ${error instanceof Error ? error.message : String(error)}` }
          }
          deps.publish({ v: 1, type: 'osc.padDocumentEdited', requestId: frame.requestId, result }, clientId)
          return true
        }
        case 'osc.padPress': {
          if (active === null || !isCurrent(frame.name, frame.version)) {
            reject(clientId, 'pad-press-rejected', `stale-pad: ${frame.name}@${frame.version}`)
            return true
          }
          const button = active.pad.widgets.find(candidate => candidate.kind === 'button' && candidate.id === frame.button)
          if (button?.kind !== 'button') {
            reject(clientId, 'pad-press-rejected', `unknown-button: ${frame.button}`)
            return true
          }
          const args = padArgsToOsc(button.args)
          // ほかのブラウザが操作中の部品・行と同じアドレスへは送らない(押下は持ち主の印を持たないので、ロック中なら断る)
          const locked = args.ok ? lockRejection(refsOf(button.address, args.args), clientId, undefined) : null
          if (locked !== null) {
            deps.publish({ v: 1, type: 'notice', level: 'error', code: 'locked', detail: locked }, clientId)
            return true
          }
          // 押下は保持値を書き換えない(決まった値を 1 回送るだけ。D-080)
          const result = args.ok ? deps.fire(button.address, args.args, 'pad') : args
          if (!result.ok) reject(clientId, 'pad-press-rejected', result.reason)
          return true
        }
        case 'osc.padSet':
        case 'osc.padSetCell':
          handleSet(frame, clientId)
          return true
        case 'osc.padAction': {
          if (!isCurrent(frame.name, frame.version)) {
            reject(clientId, 'pad-action-rejected', `stale-pad: ${frame.name}@${frame.version}`)
            return true
          }
          const planned = values.actionMessages(frame.widget, frame.action, frame.key, deps.namespaceAddresses)
          if (!planned.ok) {
            reject(clientId, 'pad-action-rejected', planned.reason)
            return true
          }
          // ロック中の行を含むなら、どの行へも送らずに断る(一部の行だけ送ると全行のアクションが半端に効く)。
          // 先頭に置いた行の一覧(keysAddress)は行のマスではないので、表の根の下のアドレスでも行のロックに引かない。
          // アドレスで除くと、同じアドレスのトリガまでロックを素通りするので、置いたメッセージだけを除く(PR #191 のレビュー)
          const checked = planned.keyList ? planned.messages.slice(1) : planned.messages
          const locked = lockRejection(checked.flatMap(message => refsOf(message.address, message.args)), clientId, undefined)
          if (locked !== null) {
            deps.publish({ v: 1, type: 'notice', level: 'error', code: 'locked', detail: locked }, clientId)
            return true
          }
          if (planned.bundle && deps.fireBundle !== undefined) {
            const result = deps.fireBundle(planned.messages, 'pad')
            if (!result.ok) reject(clientId, 'pad-action-rejected', result.reason)
            return true
          }
          for (const message of planned.messages) {
            const result = deps.fire(message.address, message.args, 'pad')
            if (!result.ok) {
              reject(clientId, 'pad-action-rejected', result.reason)
              return true
            }
          }
          return true
        }
        case 'osc.padSync': {
          const answer = frame.requestId === undefined ? {} : { requestId: frame.requestId }
          const chosen = deps.syncTargets?.({ target: frame.target, host: frame.host, port: frame.port }) ?? { ok: false as const, reason: 'sync-unavailable' }
          if (!chosen.ok) {
            logWarn('(WARN, BRIDGE)', `Pad sync rejected: ${chosen.reason}`)
            deps.publish({ v: 1, type: 'notice', level: 'error', code: 'pad-sync-rejected', detail: chosen.reason, ...answer }, clientId)
            return true
          }
          let sent = 0
          for (const to of chosen.targets) sent = syncTo(to, 'manual')
          const names = chosen.targets.map(to => to.name === to.host ? to.name : `${to.name} (${to.host})`).join(', ')
          deps.publish({ v: 1, type: 'notice', level: 'info', code: 'pad-synced', detail: `${names}: ${String(sent)} value(s)`, ...answer }, clientId)
          return true
        }
        default:
          return false
      }
    },
  }
}
