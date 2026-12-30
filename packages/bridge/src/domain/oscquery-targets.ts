import {
  buildPalette,
  OSCQUERY,
  OscQueryHostInfoSchema,
  parseOscQueryNamespace,
  supportsPathEvents,
  type DownstreamFrame,
  type OscQueryHostInfo,
  type OscQueryTargetView,
  type PaletteDescription,
  type PaletteItem,
  type PaletteUnsupported,
  type UpstreamFrame,
} from '@oscdesk/shared'

import type { ClientId } from './surface-core'

// OSCQuery のターゲット(D-164・D-168)。mDNS で見つけたか設定で直接指定したターゲットの HOST_INFO と名前空間を読み、
// 部品の候補(パレット)を作って SPA へ配る。名前空間は保管しない(読み直せばよく、古い木で画面を作らないため)。
// HTTP・WebSocket・mDNS は引数のポートを通してだけ触る(実装は adapters/oscquery-http・oscquery-ws・mdns-discovery)

// ---- ポート(D-134) ----

/** HTTP の取得の結果。unsupported は 204 か 400(未対応の属性への応答が実装で割れているので両方を同じに扱う。HID-484 §6.1) */
export type OscQueryFetchResult = { kind: 'json'; value: unknown } | { kind: 'unsupported'; status: number }

/**
 * ターゲットは HTTP に答えたが、中身が使えない(大きすぎる・JSON でない・名前空間として読めない)。届かない・答えないの失敗と分ける:
 * 中身の失敗は同じアプリのどの NIC から読んでも同じなので、別のエンドポイントへ移る理由にしない(D-187)
 */
export class OscQueryContentError extends Error {}

export interface OscQueryWatch {
  close(): void
}

export interface OscQueryClient {
  /**
   * `http://host:port/` を取る。query が 'HOST_INFO' なら `/?HOST_INFO`。時間・大きさの上限を超えたら・200/204/400 以外は
   * 理由付きの Error で失敗する(答えの中身が使えない失敗は OscQueryContentError)。signal で中断する
   */
  read(host: string, port: number, query: 'HOST_INFO' | null, signal: AbortSignal): Promise<OscQueryFetchResult>
  /**
   * WebSocket で PATH_* を受ける(LISTEN は送らない)。onOpen はつながったとき、onPathEvent は PATH_* を受けるたび、
   * onClose は切れた・つながらなかったとき 1 回だけ(close() で閉じたときは呼ばない)。例外は投げない(つなげなければ onClose)
   */
  watch(host: string, port: number, handlers: { onOpen?: () => void; onPathEvent: (command: string) => void; onClose: (reason: string) => void }): OscQueryWatch
}

export interface DiscoveredService {
  /** mDNS のサービスのインスタンス名(同じ PC の複数のターゲットはこれで区別する。HID-484 §6.8) */
  instance: string
  host: string
  port: number
}

/** 送り先の候補として宛先タブへ渡すもの(D-168)。oscPort が分かっているターゲットだけ */
export interface OscQueryDestination {
  host: string
  oscPort: number
  name: string | null
}

type LogFn = (message?: unknown, ...optionalParams: unknown[]) => void
type TimerHandle = ReturnType<typeof setTimeout> | number

export type MdnsState = 'off' | 'running' | 'failed'

export interface OscQueryTargets {
  start(): void
  /**
   * mDNS で見つけた・告知を受けた(既知なら HOST_INFO を取り直す。起動に早く気づくきっかけ。D-164)。同じインスタンスが別の
   * エンドポイントから告知されても、今のエンドポイントが読める間は移らない(移る先として覚えるだけ。D-187)
   */
  serviceFound(service: DiscoveredService): void
  /**
   * mDNS の削除の告知・期限切れ。endpoint を省くとインスタンスごと(どのアドレスからも答えなくなった)、付けるとそのエンドポイント
   * だけが答えなくなった(同じインスタンス名のほかのエンドポイントは生きている。D-188)。同じエンドポイントを名乗るインスタンスが
   * 残っていればターゲットは残す
   */
  serviceLost(instance: string, endpoint?: { host: string; port: number }): void
  /** ターゲットがいる範囲が変わったとき。範囲の外になった mDNS のターゲットを外す */
  revalidate(): void
  /** osc.queryRefresh なら処理して true */
  handleUiFrame(frame: UpstreamFrame, clientId: ClientId): boolean
  publish(clientId?: ClientId): void
  destinations(): readonly OscQueryDestination[]
  /** 載せている候補のアドレス(全ターゲット。osc.queryTargets で SPA に渡すパレットと同じもの) */
  paletteAddresses(): Iterable<string>
  /**
   * そのアドレスの候補の項目(全ターゲット)。選択の候補をターゲットの VALS から取るのに使う(D-181)。アドレスの索引はパレットが
   * 替わったときだけ作り直す(エコーや操作のたびに全ターゲットのパレットを走査しない。PR #192 のレビュー)
   */
  paletteItemsAt(address: string): readonly PaletteItem[]
  close(): void
}

interface TargetState {
  id: string
  source: 'mdns' | 'config'
  host: string
  httpPort: number
  name: string | null
  oscPort: number | null
  bootId: string | null
  status: 'loading' | 'ready' | 'error'
  error: string | null
  fetchedAt: number | null
  palette: PaletteItem[]
  unsupported: PaletteUnsupported[]
  /** 候補を下に含むノードの説明(表の行の表示名。D-179) */
  descriptions: PaletteDescription[]
  dropped: number
  /** 監視中の WebSocket と、その接続先(host:port)。HOST_INFO の WS_PORT・EXTENSIONS が変われば張り直す */
  watch: { handle: OscQueryWatch; key: string; token: object } | null
  pathEvents: boolean
  abort: AbortController | null
  // 読み込みの世代。読んでいる間に読み直し・エンドポイントの変更・削除が来たら、古い読み込みの結果を捨てる
  generation: number
  refreshTimer: TimerHandle | null
  /** HTTP の読み直し(読めなかったとき)。間隔は httpRetryMs で倍々に延ばし、読めたら戻す */
  retryTimer: TimerHandle | null
  httpRetryMs: number
  /** WebSocket のつなぎ直し。間隔は watchRetryMs で倍々に延ばし、つながったら戻す(HTTP の成功では戻さない) */
  watchTimer: TimerHandle | null
  watchRetryMs: number
  /** 最後に読めた HOST_INFO(WebSocket をつなぎ直すときに使う) */
  hostInfo: OscQueryHostInfo | null
  /** 載せている候補(palette と unsupported)の JSON の大きさ。全ターゲットの合計を予算に収める */
  paletteBytes: number
  /** このターゲットを名乗っている mDNS のインスタンス名。最後の 1 つが消えたらターゲットを消す(設定のターゲットは空) */
  instances: Set<string>
  /**
   * 同じインスタンスが告知してきた、今使っていないエンドポイント(新しく告知された順。D-187)。NIC が複数ある PC は NIC ごとに
   * 別の送信元から答える。今のエンドポイントが読めなくなったときだけ、ここから選んで移る
   */
  alternates: AlternateEndpoint[]
  /**
   * 読めずに離れたエンドポイント(離れた順)。告知された移る先(alternates)と分けて持つ: 離れた先へは、今のエンドポイントが
   * 続けて読めないときだけ、再試行の間隔を待って戻る(1 回の失敗では戻らない。抜いた NIC のアドレスかもしれないため)
   */
  left: AlternateEndpoint[]
  /** 今のエンドポイントが、mDNS に答えなくなったと知らされた(同じエンドポイントの告知で戻す)。移る先も尽きたらターゲットを消す(D-188) */
  lostCurrent: boolean
  /** 決まらなかった移る先を確かめ直すタイマー(D-188) */
  probeTimer: TimerHandle | null
  /** 今のエンドポイントを読めたことがある(移ったら false に戻す)。離れるとき、そこが同じアプリと分かっているかの印(D-188) */
  readHere: boolean
  /** 最後に読めた起動 ID(移っても消さない)。移る先が同じアプリと確かめてあるかを、読めない間も比べられるように持つ(D-188) */
  appBootId: string | null
  /** 続けて読めなかった回数(読めたら 0)。最初の失敗ではすぐ別のエンドポイントへ移り、その後は再試行の間隔を待つ */
  failures: number
  /** 最後の読み込みが、届かない・答えないで失敗した(読めた・中身が使えない失敗なら false)。true の間だけ別のエンドポイントへ移る */
  movable: boolean
  /** 移ってから、まだ読み込みの結果が出ていない。この間に届いた別のエンドポイントの告知では移らない(告知が続けて届いても行き来しない) */
  unverified: boolean
  /**
   * 設定のターゲットだけが持つ: 同じアプリの別の NIC と確かめて外した mDNS のエンドポイント(D-189)。覚えておかないと、発見が
   * 知らせ直すたび(「探し直す」・範囲の変更・起動の告知)に mDNS のターゲットを足して名前空間を読み、また外すことを繰り返す
   */
  sameApp: SameAppEndpoint[]
}

/** 設定のターゲットと同じアプリと確かめて外した mDNS のエンドポイント(D-189)。instances は、そこを名乗っているインスタンス名(戻すときに付け直す) */
interface SameAppEndpoint {
  host: string
  httpPort: number
  instances: string[]
  /** 告知を受けて、まだ同じアプリかを確かめている(続けて届いた告知で読み込みを重ねない) */
  checking: boolean
}

/** 同じインスタンス名が告知してきた、今使っていないエンドポイント(D-187)と、そこが同じアプリかを確かめた結果(D-188) */
interface AlternateEndpoint {
  host: string
  httpPort: number
  /** そこの HOST_INFO の起動 ID。undefined はまだ読めていない、null は起動 ID を出さない */
  bootId: string | null | undefined
  probedAt: number | null
  /** 最後に確かめたときの、ターゲットの起動 ID(ターゲットが起動し直したら、間を置かずに確かめ直す) */
  comparedWith: string | null
  probing: boolean
  /** 決まらなかったときに確かめ直すまでの間(倍々に延ばす。答えないアドレスへ HTTP を出し続けない) */
  retryMs: number
}

/**
 * 候補を予算(JSON の大きさ)に収める。先頭から載せ、入らない項目は数えて落とす(dropped)。
 * 1 項目は VALS などで数十 KB になり得るので、件数だけでなく大きさで縛る
 */
export function fitPalette(
  items: readonly PaletteItem[],
  unsupported: readonly PaletteUnsupported[],
  budget: number,
  descriptions: readonly PaletteDescription[] = [],
): { items: PaletteItem[]; unsupported: PaletteUnsupported[]; descriptions: PaletteDescription[]; bytes: number; dropped: number } {
  let bytes = 0
  let dropped = 0
  const keptItems: PaletteItem[] = []
  for (const item of items) {
    const size = JSON.stringify(item).length + 1
    if (bytes + size > budget) {
      dropped += 1
      continue
    }
    bytes += size
    keptItems.push(item)
  }
  const keptUnsupported: PaletteUnsupported[] = []
  for (const entry of unsupported) {
    const size = JSON.stringify(entry).length + 1
    if (bytes + size > budget) {
      dropped += 1
      continue
    }
    bytes += size
    keptUnsupported.push(entry)
  }
  // 説明(D-179)は載せた項目の祖先のものだけを、項目の後に同じ予算で載せる(落とした項目の祖先の説明は運んでも使われない)
  let ancestors: Set<string> | null = null
  if (keptItems.length < items.length) {
    ancestors = new Set()
    for (const item of keptItems) {
      for (let cut = item.address.lastIndexOf('/'); cut > 0; cut = item.address.lastIndexOf('/', cut - 1)) ancestors.add(item.address.slice(0, cut))
    }
  }
  const keptDescriptions: PaletteDescription[] = []
  for (const entry of descriptions) {
    if (ancestors !== null && !ancestors.has(entry.address)) continue
    const size = JSON.stringify(entry).length + 1
    if (bytes + size > budget) {
      dropped += 1
      continue
    }
    bytes += size
    keptDescriptions.push(entry)
  }
  return { items: keptItems, unsupported: keptUnsupported, descriptions: keptDescriptions, bytes, dropped }
}

export function createOscQueryTargets(deps: {
  configTargets: readonly { host: string; port: number }[]
  client: OscQueryClient
  /** mDNS で見つけたホストを読んでよいか(この PC のネットワークの中か、この PC 自身)。設定で指定したターゲットには当てない */
  isAllowedHost: (host: string) => boolean
  mdnsState: () => MdnsState
  /** mDNS の問い合わせを出し直す(osc.queryRefresh)。mDNS が無効なら省く */
  requery?: () => void
  publish: (frame: DownstreamFrame, clientId?: ClientId) => void
  /** 送り先の候補(destinations())が変わったとき */
  onDestinationsChanged?: () => void
  /** HOST_INFO を読めたときの起動 ID(X_OSCDESK_BOOT_ID。D-164)。変化の判定と自動の再送は受け取った側が行う(D-169) */
  onBootId?: (endpoint: { host: string; oscPort: number; name: string | null }, bootId: string) => void
  fetchTimeoutMs: number
  refreshDebounceMs: number
  /** 読めなかったターゲット・切れた WebSocket を読み直すまでの最初の間隔(倍々に延ばし、MAX_RETRY_MS で止める) */
  retryMs?: number
  now?: () => number
  setTimeoutFn?: (cb: () => void, ms: number) => TimerHandle
  clearTimeoutFn?: (handle: TimerHandle) => void
  logInfo?: LogFn
  logWarn?: LogFn
}): OscQueryTargets {
  const now = deps.now ?? Date.now
  const setTimeoutFn = deps.setTimeoutFn ?? setTimeout
  const clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout
  const logInfo = deps.logInfo ?? console.info
  const logWarn = deps.logWarn ?? console.warn
  const baseRetryMs = deps.retryMs ?? 5_000
  const targets = new Map<string, TargetState>()
  // パレットのアドレスの索引(paletteItemsAt)。作ったときのパレットの配列を覚え、どれかが替わったら作り直す
  let paletteIndex: { sources: PaletteItem[][]; index: Map<string, PaletteItem[]> } | null = null
  let closed = false
  let lastDestinationsKey = ''
  let lastRequeryAt = Number.NEGATIVE_INFINITY
  // 同時に読む名前空間の数の上限(全体)。LAN の 1 台が 64 個のインスタンスを告知して、それぞれ上限いっぱいの応答を返すと、
  // 一度に読めば 64 × 8 MiB を抱えてブリッジのメモリを使い切る。待つ読み込みは列に並べ、順番が来てから時間を計り始める
  let running = 0
  const waiting: (() => void)[] = []
  const acquireSlot = (): Promise<void> => {
    if (running < MAX_CONCURRENT_LOADS) {
      running += 1
      return Promise.resolve()
    }
    return new Promise(resolve => waiting.push(() => {
      running += 1
      resolve()
    }))
  }
  const releaseSlot = () => {
    running -= 1
    waiting.shift()?.()
  }

  const isCurrent = (target: TargetState) => !closed && targets.get(target.id) === target

  const destinations = (): OscQueryDestination[] => [...targets.values()]
    .flatMap(target => target.oscPort === null ? [] : [{ host: target.host, oscPort: target.oscPort, name: target.name }])

  const view = (target: TargetState): OscQueryTargetView => ({
    id: target.id,
    source: target.source,
    name: target.name,
    host: target.host,
    httpPort: target.httpPort,
    oscPort: target.oscPort,
    bootId: target.bootId,
    pathEvents: target.pathEvents,
    status: target.status,
    error: target.error,
    fetchedAt: target.fetchedAt === null ? null : new Date(target.fetchedAt).toISOString(),
    palette: target.palette,
    unsupported: target.unsupported,
    descriptions: target.descriptions,
    dropped: target.dropped,
  })

  const publish = (clientId?: ClientId) => {
    if (closed) return
    deps.publish({ v: 1, type: 'osc.queryTargets', mdns: deps.mdnsState(), targets: [...targets.values()].map(view) }, clientId)
  }

  const changed = () => {
    publish()
    const key = JSON.stringify(destinations())
    if (key !== lastDestinationsKey) {
      lastDestinationsKey = key
      deps.onDestinationsChanged?.()
    }
  }

  const clearTimer = (target: TargetState, which: 'refreshTimer' | 'retryTimer' | 'watchTimer' | 'probeTimer') => {
    const handle = target[which]
    if (handle !== null) clearTimeoutFn(handle)
    target[which] = null
  }

  const stopWatch = (target: TargetState) => {
    const watch = target.watch
    target.watch = null
    target.pathEvents = false
    clearTimer(target, 'watchTimer')
    watch?.handle.close()
  }

  /** 進行中の読み込みを捨てる(世代を進めて中断する)。結果は使われない */
  const invalidate = (target: TargetState, reason: string) => {
    target.generation += 1
    target.abort?.abort(new Error(reason))
    target.abort = null
  }

  const newAlternate = (host: string, httpPort: number): AlternateEndpoint => (
    { host, httpPort, bootId: undefined, probedAt: null, comparedWith: null, probing: false, retryMs: PROBE_RETRY_MS })

  /** 移る先にできるか: ターゲットがいる範囲の中で、ほかのターゲットが使っていない */
  // 範囲の判定は NIC の一覧を引くので、OS によって一時的に失敗する。確かめる読み込み・タイマーの中で投げると、読み込みの列の
  // 空きを返せなくなる・ブリッジごと止まるので、失敗は「範囲の外」として扱う(読まないだけで、次の機会に確かめ直す)
  const isAllowed = (host: string): boolean => {
    try {
      return deps.isAllowedHost(host)
    } catch {
      return false
    }
  }
  const usableEndpoint = (target: TargetState, entry: { host: string; httpPort: number }) => isAllowed(entry.host)
    && ![...targets.values()].some(other => other !== target && other.host === entry.host && other.httpPort === entry.httpPort)

  /**
   * 覚えている別のエンドポイントへ移る(D-187)。移ったら true。候補(palette)は残す: 同じインスタンスの別のアドレスなので、
   * 読めるまでの間に画面の行を消さない(読めたら差し替わる)。送り先(OSC_PORT)・起動 ID・監視は旧エンドポイントのものなので捨てる
   * (旧の OSC_PORT を新しいアドレスと組み合わせて送らない)。移る先は告知されたもの(alternates)が先で、includeLeft のときだけ
   * 読めずに離れたもの(left)も使う。離れたエンドポイントは left に覚える: 忘れると、離れた方が直って移った先が読めないままの
   * とき、発見は同じ答えを知らせ直さないので戻れなくなる(PR #212 のレビュー)
   */
  const moveToAlternate = (target: TargetState, includeLeft: boolean): boolean => {
    const usable = (entry: AlternateEndpoint) => usableEndpoint(target, entry)
    // 同じアプリと確かめてある移る先(起動 ID が、最後に読めた起動 ID と同じ)を先に使う。まだ確かめていない移る先は、同じ名前の
    // 別の PC かもしれないので後にし、その名前を名乗るターゲットがほかにあるときは使わない(ほかのターゲットの別の NIC へ移ると、
    // 同じアプリが 2 つ並ぶ。D-188)
    const confirmed = (entry: AlternateEndpoint) => target.appBootId !== null && entry.bootId === target.appBootId
    const candidates = [...target.alternates, ...(includeLeft ? target.left : [])].filter(usable)
    const shared = [...target.instances].some(instance => ownersOf(instance).length > 1)
    const next = candidates.find(confirmed) ?? (shared ? undefined : candidates[0])
    if (next === undefined) return false
    // 離れるエンドポイントの起動 ID は、読めていたならターゲットのもの(同じアプリ)。一度も読めていなければ分からない(別のアプリ
    // かもしれないので、移った先が読めてから確かめる。D-188)
    const previous: AlternateEndpoint = { ...newAlternate(target.host, target.httpPort), bootId: target.readHere ? target.bootId : undefined }
    const isNext = (entry: { host: string; httpPort: number }) => entry.host === next.host && entry.httpPort === next.httpPort
    target.alternates = target.alternates.filter(entry => !isNext(entry))
    // mDNS に答えなくなったと知らされたエンドポイントは、戻る先として覚えない(消えたものへ戻り続けない。D-188)
    target.left = [...target.left.filter(entry => !isNext(entry)), ...(target.lostCurrent ? [] : [previous])].slice(-MAX_ALTERNATE_ENDPOINTS)
    target.lostCurrent = false
    target.readHere = false
    target.unverified = true
    invalidate(target, 'endpoint changed')
    stopWatch(target)
    target.host = next.host
    target.httpPort = next.httpPort
    target.oscPort = null
    target.bootId = null
    target.hostInfo = null
    logInfo('(INFO, BRIDGE)', `OSCQuery target ${target.id} moved from ${previous.host}:${String(previous.httpPort)} to ${next.host}:${String(next.httpPort)}.`)
    changed()
    return true
  }

  const scheduleHttpRetry = (target: TargetState) => {
    if (!isCurrent(target) || target.retryTimer !== null) return
    const delay = target.httpRetryMs
    target.httpRetryMs = Math.min(MAX_RETRY_MS, target.httpRetryMs * 2)
    target.retryTimer = setTimeoutFn(() => {
      target.retryTimer = null
      if (!isCurrent(target)) return
      // 読めないままなら、告知された別のエンドポイントを試す。今のエンドポイントが続けて読めなければ、前に離れたエンドポイントへも
      // 戻ってみる(間隔はこの再試行の倍々のまま。1〜2 回の失敗では戻らず、今のエンドポイントを読み直す)
      if (target.movable) moveToAlternate(target, target.failures >= RETURN_AFTER_FAILURES)
      void load(target)
    }, delay)
  }

  // PATH_*・mDNS の告知・osc.queryRefresh は、間引いて木を取り直す(HID-484 §6.5)。1 つの操作で PATH_ADDED が何十も続くことがあるため
  const scheduleRefresh = (target: TargetState) => {
    if (!isCurrent(target) || target.refreshTimer !== null) return
    target.refreshTimer = setTimeoutFn(() => {
      target.refreshTimer = null
      if (isCurrent(target)) void load(target)
    }, deps.refreshDebounceMs)
  }

  const scheduleWatchRetry = (target: TargetState) => {
    if (!isCurrent(target) || target.watchTimer !== null) return
    const delay = target.watchRetryMs
    target.watchRetryMs = Math.min(MAX_RETRY_MS, target.watchRetryMs * 2)
    target.watchTimer = setTimeoutFn(() => {
      target.watchTimer = null
      // 切れていた間の変化は知らないので、つなぎ直しと一緒に木も読み直す(読み込みが WebSocket をつなぐ)
      if (isCurrent(target)) void load(target)
    }, delay)
  }

  /**
   * HOST_INFO に合わせて WebSocket の監視を揃える。PATH_* に対応しなくなったら閉じ、接続先(ホスト・WS_PORT)が変わったら張り直す。
   * 同じ接続先でつながっているなら何もしない
   */
  const syncWatch = (target: TargetState, hostInfo: OscQueryHostInfo) => {
    if (!supportsPathEvents(hostInfo)) {
      if (target.watch !== null) stopWatch(target)
      return
    }
    // WS_PORT が無ければ HTTP と同じポート(仕様の既定)
    const port = hostInfo.WS_PORT ?? target.httpPort
    const key = `${target.host}:${String(port)}`
    if (target.watch !== null && target.watch.key === key) return
    if (target.watch !== null) stopWatch(target)
    // 張り直しの待ちがあれば、この接続で置き換える
    clearTimer(target, 'watchTimer')
    // この接続の印。古い接続(張り直した・閉じた)からの知らせを取り違えないよう、今の監視の印と比べる。
    // watch が同期で onClose を呼んでも(つなげない)扱えるよう、呼ぶ前に監視として登録しておく
    const token = {}
    const slot: { handle: OscQueryWatch; key: string; token: object } = { handle: { close: () => undefined }, key, token }
    target.watch = slot
    target.pathEvents = true
    const isLive = () => isCurrent(target) && target.watch?.token === token
    slot.handle = deps.client.watch(target.host, port, {
      onOpen: () => {
        if (!isLive()) return
        target.watchRetryMs = baseRetryMs
      },
      onPathEvent: () => {
        if (isLive()) scheduleRefresh(target)
      },
      onClose: reason => {
        if (!isLive()) return
        target.watch = null
        target.pathEvents = false
        logWarn('(WARN, BRIDGE)', `OSCQuery WebSocket to ${key} closed (${reason}); reconnecting later.`)
        publish()
        scheduleWatchRetry(target)
      },
    })
  }

  const load = async (target: TargetState): Promise<void> => {
    if (!isCurrent(target)) return
    invalidate(target, 'superseded')
    const controller = new AbortController()
    target.abort = controller
    const generation = target.generation
    // 読み込みはこの時点のエンドポイントで行う(途中で告知がアドレスを変えても、旧エンドポイントの HOST_INFO と
    // 新エンドポイントの名前空間を混ぜない。変更は invalidate で世代を進めるので、この読み込みの結果は捨てられる)
    const endpoint = { host: target.host, httpPort: target.httpPort }
    const current = () => isCurrent(target) && target.generation === generation
    if (target.fetchedAt === null && target.status !== 'loading') {
      target.status = 'loading'
      publish()
    }
    await acquireSlot()
    if (!current()) {
      releaseSlot()
      return
    }
    const timer = setTimeoutFn(() => controller.abort(new Error(`timed out after ${String(deps.fetchTimeoutMs)} ms`)), deps.fetchTimeoutMs)
    try {
      const info = await deps.client.read(endpoint.host, endpoint.httpPort, 'HOST_INFO', controller.signal)
      if (!current()) return
      // HOST_INFO に答えない(204・400)実装もある。名前空間だけで候補は作れる(送り先のポートは分からない)
      const parsedInfo = info.kind === 'json' ? OscQueryHostInfoSchema.safeParse(info.value) : null
      const hostInfo: OscQueryHostInfo = parsedInfo?.success === true ? parsedInfo.data : {}
      const tree = await deps.client.read(endpoint.host, endpoint.httpPort, null, controller.signal)
      if (!current()) return
      if (tree.kind !== 'json') throw new OscQueryContentError(`the namespace answered HTTP ${String(tree.status)}`)
      const parsed = parseOscQueryNamespace(tree.value)
      if (!parsed.ok) throw new OscQueryContentError(`the namespace is not usable (${parsed.reason})`)
      // 候補は 1 ターゲットと全ターゲットの合計の両方の予算に収める。LAN の 1 台がインスタンスを 64 個告知して
      // それぞれ大きな名前空間を返すと、候補を抱え続けて全量のフレームも数百 MiB になるため
      const built = buildPalette(parsed.methods, parsed.containers)
      const others = [...targets.values()].reduce((sum, other) => other === target ? sum : sum + other.paletteBytes, 0)
      const budget = Math.max(0, Math.min(PALETTE_BYTES_PER_TARGET, PALETTE_BYTES_TOTAL - others))
      const fitted = fitPalette(built.items, built.unsupported, budget, built.descriptions)
      const palette = { items: fitted.items, unsupported: fitted.unsupported, descriptions: fitted.descriptions, dropped: built.dropped + fitted.dropped }
      target.paletteBytes = fitted.bytes
      if (fitted.dropped > 0) logWarn('(WARN, BRIDGE)', `OSCQuery target ${target.id}: dropped ${String(fitted.dropped)} palette item(s) over the size budget.`)
      const previousBoot = target.bootId
      const bootId = hostInfo[OSCQUERY.BOOT_ID_KEY] ?? null
      target.name = hostInfo.NAME ?? target.name
      target.oscPort = hostInfo.OSC_PORT ?? null
      target.bootId = bootId
      target.appBootId = bootId
      target.readHere = true
      target.hostInfo = hostInfo
      target.palette = palette.items
      target.unsupported = palette.unsupported
      target.descriptions = palette.descriptions
      target.dropped = palette.dropped
      target.status = 'ready'
      target.error = null
      target.fetchedAt = now()
      // HTTP の再試行の間隔だけを戻す。WebSocket の間隔は、つながったとき(onOpen)に戻す
      target.httpRetryMs = baseRetryMs
      target.failures = 0
      target.unverified = false
      target.movable = false
      clearTimer(target, 'retryTimer')
      if (previousBoot !== null && bootId !== null && previousBoot !== bootId) {
        logInfo('(INFO, BRIDGE)', `OSCQuery target ${target.id} restarted (boot id changed).`)
      }
      // 起動 ID の比較と再送は受け取った側(D-169。pong の起動 ID と同じ記録)が行う。読めたたびに知らせる
      // (pong より先に HOST_INFO で起動に気づけることがある。mDNS の告知で読み直すため)
      if (bootId !== null && target.oscPort !== null) deps.onBootId?.({ host: target.host, oscPort: target.oscPort, name: target.name }, bootId)
      syncWatch(target, hostInfo)
      // 設定のターゲットと同じアプリの mDNS のターゲットがあれば、確かめて外す(D-189)
      reconcileWithConfig(target)
      changed()
      // 起動 ID が分かった(変わった)ので、覚えている別のエンドポイントが同じアプリかを確かめる(D-188)
      probeAlternates(target, null)
    } catch (error) {
      if (!current()) return
      const cause = controller.signal.aborted ? controller.signal.reason as unknown : error
      const detail = (cause instanceof Error ? cause.message : String(cause)).slice(0, 256)
      // 前に読めた候補は消さない(一時的な失敗で画面の候補が消えないように)。理由だけを出して読み直す
      if (target.error !== detail) logWarn('(WARN, BRIDGE)', `OSCQuery target ${target.id} could not be read: ${detail}`)
      target.status = target.fetchedAt === null ? 'error' : target.status
      target.error = detail
      target.failures += 1
      target.unverified = false
      // 答えたが中身が使えない失敗は、どの NIC から読んでも同じなので移らない(監視と送り先を捨てるだけになる)
      target.movable = !(cause instanceof OscQueryContentError)
      // 設定のアドレスに届かなくなった。同じアプリとして外していた別の NIC を、mDNS のターゲットとして戻す(D-189)
      if (target.movable) restoreSameApp(target)
      // 最初の失敗で、同じインスタンスの別のエンドポイントを覚えていればすぐ移って読む(NIC を抜いた・別のポートで起動し直した)。
      // そこも読めなければ、以降は再試行の間隔を待ってから順に試す(読めないエンドポイントの間を休みなく行き来しない)
      if (target.movable && target.failures === 1 && moveToAlternate(target, false)) {
        void load(target)
      } else {
        publish()
        scheduleHttpRetry(target)
      }
    } finally {
      clearTimeoutFn(timer)
      if (target.abort === controller) target.abort = null
      releaseSlot()
    }
  }

  // mDNS のインスタンス名を名乗っているターゲット。同じエンドポイントの複数のインスタンス名は 1 つのターゲットにまとまり、
  // 逆に 1 つのインスタンス名を、別のアプリだと確かめた複数のターゲットが名乗ることもある(同じビルドを同じポートで動かす 2 台。D-188)。
  // ターゲットは 64 個までなので、表を別に持たずに走査する(持ち主の表とターゲットの instances の食い違いを作らない)
  const ownersOf = (instance: string): TargetState[] => [...targets.values()].filter(target => target.instances.has(instance))
  const attach = (target: TargetState, instance: string) => {
    if (target.source !== 'mdns') return
    // 1 つのターゲットが覚える名前の数も縛る(名乗り放題で表を膨らませない)。覚えきれない名前は、消えても何もしないだけ
    if (!target.instances.has(instance) && target.instances.size >= MAX_INSTANCES_PER_TARGET) return
    target.instances.add(instance)
  }
  /** インスタンス名をターゲットから外す。名乗る名前が無くなった mDNS のターゲットは消す */
  const detach = (target: TargetState, instance: string) => {
    if (!target.instances.delete(instance)) return
    if (target.source === 'mdns' && target.instances.size === 0 && targets.get(target.id) === target && !closed) {
      // 移った・設定のターゲットに吸われたなどで名乗る名前が無くなった。消えたのと同じ扱い
      remove(target)
      changed()
    }
  }
  const uniqueId = (base: string) => {
    let id = base
    for (let index = 2; targets.has(id); index += 1) id = `${base}#${String(index)}`
    return id
  }
  const add = (id: string, source: 'mdns' | 'config', host: string, httpPort: number, name: string | null): TargetState | null => {
    if (targets.size >= OSCQUERY.MAX_TARGETS) {
      logWarn('(WARN, BRIDGE)', `Ignored OSCQuery target ${id}: already tracking ${String(OSCQUERY.MAX_TARGETS)} targets.`)
      return null
    }
    const target: TargetState = {
      id, source, host, httpPort, name, oscPort: null, bootId: null, status: 'loading', error: null, fetchedAt: null,
      palette: [], unsupported: [], descriptions: [], dropped: 0, watch: null, pathEvents: false, abort: null, generation: 0,
      refreshTimer: null, retryTimer: null, httpRetryMs: baseRetryMs, watchTimer: null, watchRetryMs: baseRetryMs, hostInfo: null, paletteBytes: 0, instances: new Set(),
      alternates: [], left: [], failures: 0, unverified: false, movable: false, lostCurrent: false, probeTimer: null, readHere: false, appBootId: null, sameApp: [],
    }
    targets.set(id, target)
    logInfo('(INFO, BRIDGE)', `OSCQuery target ${id} at ${host}:${String(httpPort)} (${source}).`)
    void load(target)
    changed()
    return target
  }

  const remove = (target: TargetState) => {
    targets.delete(target.id)
    target.instances.clear()
    target.alternates = []
    target.left = []
    target.sameApp = []
    invalidate(target, 'removed')
    clearTimer(target, 'refreshTimer')
    clearTimer(target, 'retryTimer')
    clearTimer(target, 'probeTimer')
    stopWatch(target)
  }

  // ---- 設定のターゲットと同じアプリの mDNS のターゲットを、読めた時点で外す(D-189) ----

  /** 今のエンドポイントを読めていて(最後の読み込みが成功)、起動 ID を出している */
  const hasBootId = (target: TargetState) => target.status === 'ready' && target.error === null && target.readHere && target.bootId !== null
  /**
   * 設定のターゲットと mDNS のターゲットが同じアプリ(設定で指定した PC の別の NIC)か。起動 ID に加えて HTTP と OSC のポートも
   * 同じこと(1 つのプロセスなら必ず同じ。起動 ID を固定値で出す実装や、同じ起動 ID を指定して起動した 2 台をまとめない)
   */
  // 設定のホストがターゲットのいる範囲の外・ホスト名のとき(設定のターゲットには範囲を当てない)は外さない: 宛先の一覧に並べて
  // 選べるのは範囲の中のアドレスだけなので、mDNS の方を消すと、そのアプリを送り先として選べなくなる
  const isSameApp = (config: TargetState, mdns: TargetState) => hasBootId(config) && hasBootId(mdns)
    && config.bootId === mdns.bootId && config.httpPort === mdns.httpPort && config.oscPort === mdns.oscPort && isAllowed(config.host)

  /**
   * 読めたターゲットを、設定のターゲットと mDNS のターゲットの組で比べ直す。告知が届いた時点の比較(serviceFound)は、どちらかが
   * 読み込み中だと比べられず、発見は同じ答えを知らせ直さないので、そのままでは同じアプリが 2 つ並び続ける(PR #214 のレビュー)。
   * 外すのは設定のターゲットが読めた時だけ: 設定のターゲットの起動 ID は前に読めたときのもので、PATH_* の監視が無ければ読み直しても
   * いない。届かなくなった設定のアドレスを信じて、読めている mDNS の方を消さないよう、mDNS のターゲットが読めたときは設定の
   * ターゲットを読み直すだけにする(読めたらここへ戻り、読めなければ残る)。外す前に mDNS の方の HOST_INFO も今読み、起動 ID が
   * 同じままのときだけ外す。起動 ID が違う・出さない組は残す(別の PC を消さない)
   */
  const reconcileWithConfig = (loaded: TargetState) => {
    if (!hasBootId(loaded)) return
    if (loaded.source === 'mdns') {
      for (const config of targets.values()) if (config.source === 'config' && isSameApp(config, loaded)) scheduleRefresh(config)
      return
    }
    for (const other of [...targets.values()]) {
      if (other.source !== 'mdns' || !isSameApp(loaded, other) || confirming.has(other)) continue
      confirming.add(other)
      // mDNS のターゲットの起動 ID も前に読めたときのもの。そのアドレスが別のアプリのものになっていないか、HOST_INFO を今読んで確かめる
      const endpoint = { host: other.host, httpPort: other.httpPort }
      readBootId(endpoint.host, endpoint.httpPort).then(boot => {
        confirming.delete(other)
        if (!isCurrent(loaded) || !isCurrent(other) || other.host !== endpoint.host || other.httpPort !== endpoint.httpPort) return
        if (!isSameApp(loaded, other)) return
        if (boot === undefined) {
          // 今は確かめられなかった(時間切れなど)。発見は同じ答えを知らせ直さないので、mDNS の方を読み直して、読めたらもう一度
          // ここへ来る(読めなければそのターゲットが読めない状態になり、比べる組から外れる)
          scheduleRefresh(other)
          return
        }
        if (boot !== loaded.bootId) return
        dropSameApp(loaded, other)
        changed()
      }).catch((error: unknown) => {
        confirming.delete(other)
        logWarn('(WARN, BRIDGE)', `OSCQuery target ${loaded.id}: could not check ${endpoint.host}:${String(endpoint.httpPort)}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
  }
  /** 設定のターゲットと同じアプリかを確かめている途中の mDNS のターゲット(確かめる読み込みを重ねない) */
  const confirming = new Set<TargetState>()

  const dropSameApp = (config: TargetState, other: TargetState) => {
    const instance = [...other.instances][0]
    // 外すターゲットが移る先として覚えていたエンドポイント。同じ名前を名乗る別の PC かもしれないので、外した後で告知として扱い直す
    // (忘れると、発見は同じ答えを知らせ直さないので、その PC は並ばないままになる)
    const remembered = [...other.alternates, ...other.left].map(entry => ({ host: entry.host, port: entry.httpPort }))
    // 設定のターゲットが名前を持たなければ(HOST_INFO が NAME を出さない)、告知のインスタンス名を引き継ぐ(告知が届いたときと同じ)
    if (config.name === null) config.name = instance ?? null
    if (instance !== undefined) {
      const isOther = (entry: SameAppEndpoint) => entry.host === other.host && entry.httpPort === other.httpPort
      config.sameApp = [...config.sameApp.filter(entry => !isOther(entry)), { host: other.host, httpPort: other.httpPort, instances: [...other.instances], checking: false }].slice(-MAX_ALTERNATE_ENDPOINTS)
    }
    logInfo('(INFO, BRIDGE)', `OSCQuery target ${other.id} at ${other.host}:${String(other.httpPort)} is the same app as the config target ${config.id} (same boot id); dropped.`)
    remove(other)
    if (instance !== undefined) for (const entry of remembered) foundAgain({ instance, host: entry.host, port: entry.port })
  }

  // 読み込みの中から告知として扱い直す。範囲の判定(NIC の一覧)が例外を出しても、読み込みの失敗に数えない・未処理の拒否にしない
  const foundAgain = (service: DiscoveredService) => {
    try {
      serviceFound(service)
    } catch (error) {
      logWarn('(WARN, BRIDGE)', `OSCQuery service "${service.instance.slice(0, 64)}" at ${service.host} could not be listed again: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const isListed = (entry: { host: string; httpPort: number }) => [...targets.values()].some(target =>
    [target, ...target.alternates, ...target.left].some(other => other.host === entry.host && other.httpPort === entry.httpPort))

  /** 外していた別の NIC を、mDNS のターゲットとして戻す(設定のアドレスに届かない間、候補と送り先を無くさない) */
  const restoreSameApp = (config: TargetState) => {
    const entries = config.sameApp
    // 先に空にする(覚えたままだと、告知として扱い直すときに「外したエンドポイント」として確かめるだけになる)
    config.sameApp = []
    for (const entry of entries) for (const instance of entry.instances) foundAgain({ instance, host: entry.host, port: entry.httpPort })
    // 戻せなかったもの(範囲の判定の一時的な失敗・ターゲットの数の上限)は覚えたままにして、次に読めなかったときにまた試す
    if (isCurrent(config)) config.sameApp = entries.filter(entry => !isListed(entry))
  }

  /**
   * 外したエンドポイントがまた告知された。HOST_INFO だけを読み、設定のターゲットと同じ起動 ID のままなら何もしない(mDNS の
   * ターゲットを足して名前空間を読み、また外すことを繰り返さない)。違う・読めない・設定のターゲットが読めていないなら、覚えを
   * 捨ててふつうの告知として扱う(そのアドレスが別のアプリのものになった・アプリが起動し直した)
   */
  const checkSameApp = (config: TargetState, entry: SameAppEndpoint, service: DiscoveredService) => {
    // 同じエンドポイントを別のインスタンス名でも名乗っている。戻すときに付け直せるよう覚える
    if (!entry.instances.includes(service.instance) && entry.instances.length < MAX_INSTANCES_PER_TARGET) entry.instances.push(service.instance)
    if (entry.checking) return
    entry.checking = true
    // 告知は起動に早く気づくきっかけ(D-164)。設定のターゲットも読み直す
    scheduleRefresh(config)
    readBootId(service.host, service.port).then(boot => {
      entry.checking = false
      if (closed || !isCurrent(config) || !config.sameApp.includes(entry)) return
      if (typeof boot === 'string' && hasBootId(config) && isAllowed(config.host) && boot === config.bootId) return
      config.sameApp = config.sameApp.filter(other => other !== entry)
      for (const instance of new Set([service.instance, ...entry.instances])) serviceFound({ ...service, instance })
    }).catch((error: unknown) => {
      entry.checking = false
      logWarn('(WARN, BRIDGE)', `OSCQuery target ${config.id}: could not check ${service.host}:${String(service.port)}: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  // ---- 同じインスタンス名の別のエンドポイントが、同じアプリかを確かめる(D-188) ----

  // 確かめるための HOST_INFO の読み込み(ターゲットの読み込みとは別。close で中断する)
  const probes = new Set<AbortController>()

  /** そのエンドポイントの HOST_INFO の起動 ID。undefined は読めなかった、null は起動 ID を出さない(HOST_INFO に答えない実装を含む) */
  const readBootId = async (host: string, httpPort: number): Promise<string | null | undefined> => {
    // 名前空間の読み込みと同じ列に並ぶ(同時に開く HTTP の数を、確かめる分で増やさない)
    await acquireSlot()
    // 範囲は読む直前に見る(覚えた後・列で待つ間に「ターゲットがいる範囲」が変わっても、範囲の外へ HTTP を出さない。D-113)
    if (closed || !isAllowed(host)) {
      releaseSlot()
      return undefined
    }
    const controller = new AbortController()
    probes.add(controller)
    const timer = setTimeoutFn(() => controller.abort(new Error(`timed out after ${String(deps.fetchTimeoutMs)} ms`)), deps.fetchTimeoutMs)
    try {
      const info = await deps.client.read(host, httpPort, 'HOST_INFO', controller.signal)
      const parsed = info.kind === 'json' ? OscQueryHostInfoSchema.safeParse(info.value) : null
      return parsed?.success === true ? parsed.data[OSCQUERY.BOOT_ID_KEY] ?? null : null
    } catch {
      return undefined
    } finally {
      clearTimeoutFn(timer)
      probes.delete(controller)
      releaseSlot()
    }
  }

  /**
   * 移る先として覚えたエンドポイントが、ターゲットと同じアプリ(NIC の違い)か別のアプリ(同じインスタンス名を名乗る別の PC)かを、
   * HOST_INFO の起動 ID で確かめる。同じなら移る先のまま(D-187)、違えば別のターゲットとして並べる(D-188)。
   * 起動 ID が食い違って見えるのは、別のアプリのときと、同じアプリが読み比べの途中で起動し直したときがある。後者で 2 つに割らないよう、
   * 割る前に持ち主のエンドポイントを今読み直し、最後に移る先ももう一度読んで、どれも変わっていないことを確かめる
   * (どこかで食い違えば今回は決めず、次の読み込みの後に確かめ直す)。起動 ID を出さない・読めないエンドポイントは確かめられないので
   * 移る先のままにする(同じアプリとして扱う。D-187 のまま)
   */
  const probe = async (target: TargetState, entry: AlternateEndpoint): Promise<void> => {
    entry.probing = true
    entry.probedAt = now()
    entry.comparedWith = target.bootId
    const live = () => isCurrent(target) && (target.alternates.includes(entry) || target.left.includes(entry))
    try {
      const instance = [...target.instances][0]
      const first = await readBootId(entry.host, entry.httpPort)
      if (!live()) return
      entry.bootId = first
      if (first === undefined || first === null || instance === undefined) return
      /** その持ち主の別の NIC だった。持ち主の移る先として覚える(読めずに離れたエンドポイントは、離れたもののまま) */
      const adopt = (owner: TargetState) => {
        if (owner === target) return
        target.alternates = target.alternates.filter(other => other !== entry)
        target.left = target.left.filter(other => other !== entry)
        if (owner.instances.size !== 1 || [...owner.alternates, ...owner.left].some(other => other.host === entry.host && other.httpPort === entry.httpPort)) return
        owner.alternates = trimAlternates(owner, [...owner.alternates, entry])
      }
      const known = () => ownersOf(instance).find(owner => owner.bootId === first)
      const same = known()
      if (same !== undefined) {
        adopt(same)
        return
      }
      for (const owner of ownersOf(instance)) {
        const endpoint = { host: owner.host, httpPort: owner.httpPort }
        const fresh = await readBootId(endpoint.host, endpoint.httpPort)
        if (!live() || !isCurrent(owner) || owner.host !== endpoint.host || owner.httpPort !== endpoint.httpPort) return
        // 続けて読めていない持ち主は飛ばす(HTTP に答えないまま mDNS にだけ答え続ける 1 台がいると、同じ名前の 3 台目を
        // いつまでも並べられないため。その持ち主が起動し直して別の NIC からだけ読める場合は、新しいターゲットとして並ぶ)
        if (fresh === undefined && owner !== target && owner.failures >= RETURN_AFTER_FAILURES) continue
        // 持ち主が読めない・起動 ID を出さないなら決められない(読めないなら、D-187 の移動がこのエンドポイントを使う)
        if (fresh === undefined || fresh === null) return
        if (fresh === first) {
          // 同じアプリが起動し直していた。持ち主の候補と起動 ID を読み直す
          adopt(owner)
          scheduleRefresh(owner)
          return
        }
      }
      const again = await readBootId(entry.host, entry.httpPort)
      if (!live()) return
      entry.bootId = again
      if (again !== first) return
      // 待っている間に、同じアプリの別の NIC が先に別のターゲットになったかもしれない(2 つの NIC を続けて確かめたとき)
      const meanwhile = known()
      if (meanwhile !== undefined) {
        adopt(meanwhile)
        return
      }
      // 別のアプリ。別のターゲットとして並べる(上限・範囲・ほかのターゲットとの重なりは、告知で足すときと同じに見る)
      if (!usableEndpoint(target, entry)) return
      const onHost = [...targets.values()].filter(other => other.source === 'mdns' && other.host === entry.host).length
      if (onHost >= MAX_TARGETS_PER_HOST) return
      const added = add(uniqueId(instance), 'mdns', entry.host, entry.httpPort, instance)
      if (added === null) return
      target.alternates = target.alternates.filter(other => other !== entry)
      target.left = target.left.filter(other => other !== entry)
      // 確かめた起動 ID を先に持たせる(読み込みが終わる前に同じアプリの別の NIC を確かめても、もう 1 つ並べない)
      added.bootId = first
      attach(added, instance)
      logInfo('(INFO, BRIDGE)', `OSCQuery target ${added.id} at ${entry.host}:${String(entry.httpPort)} announces the same instance name as ${target.id} but is another app (boot id differs).`)
    } finally {
      entry.probing = false
      // 決まらなかった(読めない・途中で変わった・持ち主が読めない)。発見は同じ答えを知らせ直さないので、間を置いて確かめ直す
      if (live() && entry.bootId !== null && entry.bootId !== target.bootId && target.probeTimer === null) {
        const delay = entry.retryMs
        entry.retryMs = Math.min(PROBE_RETRY_MAX_MS, entry.retryMs * 2)
        target.probeTimer = setTimeoutFn(() => {
          target.probeTimer = null
          if (isCurrent(target)) probeAlternates(target, null, true)
        }, delay)
      }
    }
  }

  /** 覚える移る先の数を縛る。同じアプリと分かったもの(NIC)と、まだ決まっていないもの(別の PC かもしれない)を別に数える */
  const trimAlternates = (target: TargetState, entries: AlternateEndpoint[]): AlternateEndpoint[] => {
    let settled = 0
    let pending = 0
    return entries.filter(entry => {
      const isSettled = entry.bootId === null || (entry.bootId !== undefined && entry.bootId === target.bootId)
      if (isSettled) return (settled += 1) <= MAX_ALTERNATE_ENDPOINTS
      return (pending += 1) <= MAX_PENDING_ENDPOINTS
    })
  }

  /**
   * 覚えている移る先を確かめる。announced は今告知されたエンドポイント(起動の告知かもしれないので、前に確かめていても読み直す)。
   * ターゲットが読めていて起動 ID を出しているときだけ(比べる相手が無ければ確かめようがない)。告知によらない確かめ直しは、
   * 読めない・決められなかったエンドポイントだけを行う。ターゲットの起動 ID が前に確かめたときのままなら間を置く
   * (読み込みのたびに、答えないアドレスへ HTTP を出し続けない)
   */
  const probeAlternates = (target: TargetState, announced: AlternateEndpoint | null, retry = false) => {
    if (target.source !== 'mdns' || target.instances.size !== 1 || target.bootId === null) return
    if (target.status !== 'ready' || target.error !== null || target.unverified) return
    // 読めずに離れたエンドポイントも確かめる: 最初の 1 台が読めないうちに同じ名前の 2 台目へ移ったとき、1 台目は離れたものとして
    // 覚えているだけで、直っても告知は届かない
    for (const entry of [...target.alternates, ...target.left]) {
      if (entry.probing || entry.bootId === target.bootId || !isAllowed(entry.host)) continue
      if (entry !== announced) {
        if (entry.bootId === null) continue
        if (!retry && entry.comparedWith === target.bootId && entry.probedAt !== null && now() - entry.probedAt < PROBE_RETRY_MS) continue
      }
      // 確かめる読み込みは失敗を undefined で返すので、ここへ来るのは想定外の例外だけ。未処理の拒否でブリッジを止めない
      probe(target, entry).catch((error: unknown) => {
        logWarn('(WARN, BRIDGE)', `OSCQuery target ${target.id}: could not check ${entry.host}:${String(entry.httpPort)}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
  }

  const serviceFound = (service: DiscoveredService): void => {
    if (closed) return
    if (!Number.isInteger(service.port) || service.port < 1 || service.port > 65535 || service.instance.length === 0) return
    if (!deps.isAllowedHost(service.host)) {
      logWarn('(WARN, BRIDGE)', `Ignored OSCQuery service "${service.instance.slice(0, 64)}" at ${service.host}: outside the target networks.`)
      return
    }
    // 設定で直接指定したターゲットと同じなら、設定の方だけを持つ(同じターゲットを 2 回並べない)
    const asConfig = [...targets.values()].find(target => target.source === 'config' && target.host === service.host && target.httpPort === service.port)
    if (asConfig !== undefined) {
      // 同じインスタンス名を名乗る mDNS のターゲット(別のエンドポイント)は、設定のターゲットと同じアプリ(NIC が複数ある 1 台。
      // 起動 ID が同じか、どちらも読めていて起動 ID を出さない)と分かるものだけ外す。別の PC かもしれないものは残す(D-188)
      for (const owner of ownersOf(service.instance)) {
        const bothRead = asConfig.status === 'ready' && owner.status === 'ready' && asConfig.readHere && owner.readHere
        if (bothRead && asConfig.bootId === owner.bootId) detach(owner, service.instance)
      }
      if (asConfig.name === null) asConfig.name = service.instance
      scheduleRefresh(asConfig)
      return
    }
    const isAnnounced = (entry: { host: string; httpPort: number }) => entry.host === service.host && entry.httpPort === service.port
    // 設定のターゲットと同じアプリの別の NIC として外したエンドポイント。同じアプリのままかだけを確かめる(D-189)
    for (const config of targets.values()) {
      const known = config.sameApp.find(isAnnounced)
      if (known === undefined) continue
      checkSameApp(config, known, service)
      return
    }
    const owners = ownersOf(service.instance)
    const exact = owners.find(isAnnounced)
    if (exact !== undefined) {
      exact.lostCurrent = false
      // 告知は起動に早く気づくきっかけ(D-164)。HOST_INFO を取り直して起動 ID を見る。告知を続けて送られても読み直しが
      // 重ならないよう、PATH_* と同じく間引く
      scheduleRefresh(exact)
      return
    }
    // 同じエンドポイント(ホストと HTTP のポート)を別のインスタンス名で告知しても、1 つのターゲットとして持つ。
    // 1 台がたくさんのインスタンスを名乗って同じ名前空間を何度も読ませ、候補を抱えさせないため。名乗ったインスタンス名は
    // すべて覚え、最後の 1 つが消えたときだけターゲットを消す
    const sameEndpoint = [...targets.values()].find(isAnnounced)
    // このインスタンスだけのターゲット。前にこのエンドポイントを覚えたターゲットがあればそれ(名乗るターゲットが複数あるとき。D-188)
    const alone = owners.filter(owner => owner.instances.size === 1)
    // 無ければ読めているターゲット(確かめられるのは読めているターゲットだけ)
    const holder = alone.find(owner => owner.alternates.some(isAnnounced) || owner.left.some(isAnnounced))
      ?? alone.find(owner => owner.status === 'ready' && owner.error === null && !owner.unverified)
      ?? alone[0]
    if (sameEndpoint === undefined && holder !== undefined) {
      // このインスタンスだけのターゲットが、別のアドレスかポートから告知された。NIC が複数ある PC は NIC ごとに別の送信元から
      // 答え続けるので、告知のたびに移ると候補を捨てて読み直すことを繰り返す(画面の行が作り直される。D-187)。
      // 今のエンドポイントが読める間は移らず、移る先として覚えるだけにする
      const entry: AlternateEndpoint = holder.alternates.find(isAnnounced) ?? holder.left.find(isAnnounced) ?? newAlternate(service.host, service.port)
      // 告知されたのだから、読めずに離れたエンドポイントとしては忘れる(告知された移る先として扱う)
      holder.left = holder.left.filter(other => !isAnnounced(other))
      holder.alternates = trimAlternates(holder, [entry, ...holder.alternates.filter(other => other !== entry)])
      // 名乗るターゲットが複数あるときは、確かめずに移らない(ほかのターゲットの別の NIC かもしれず、移ると同じアプリが 2 つ並ぶ。D-188)
      if (holder.movable && !holder.unverified && owners.length === 1) {
        // 今のエンドポイントは届かない・答えない(DHCP でアドレスが変わった・再起動で別のポートになった)。待たずに移る。
        // 待っていた再試行は捨て、間隔も最初に戻す(告知されたばかりのエンドポイントを、延びた間隔で待たせない)
        clearTimer(holder, 'retryTimer')
        if (moveToAlternate(holder, false)) holder.httpRetryMs = baseRetryMs
      } else {
        // 同じインスタンス名を名乗る別の PC かもしれない。起動 ID で確かめ、別のアプリなら別のターゲットとして並べる(D-188)
        probeAlternates(holder, entry)
      }
      // 読めているつもりの今のエンドポイントも読み直して確かめる(本当に移っていたら読めず、そこで移る)
      scheduleRefresh(holder)
      return
    }
    // ほかのインスタンスと共有していた・移った先に別のターゲットがある。このインスタンスだけを外して、下で付け直す
    // (名乗るターゲットが複数あるときは、どれが移ったのか分からないので外さない)
    if (owners.length === 1 && owners[0] !== undefined) detach(owners[0], service.instance)
    if (sameEndpoint !== undefined) {
      sameEndpoint.lostCurrent = false
      attach(sameEndpoint, service.instance)
      scheduleRefresh(sameEndpoint)
      return
    }
    const onHost = [...targets.values()].filter(target => target.source === 'mdns' && target.host === service.host).length
    if (onHost >= MAX_TARGETS_PER_HOST) {
      logWarn('(WARN, BRIDGE)', `Ignored OSCQuery service "${service.instance.slice(0, 64)}" at ${service.host}: already tracking ${String(MAX_TARGETS_PER_HOST)} targets on that host.`)
      return
    }
    const added = add(uniqueId(service.instance), 'mdns', service.host, service.port, service.instance)
    if (added !== null) attach(added, service.instance)
  }

  return {
    start() {
      for (const entry of deps.configTargets) {
        const id = `${entry.host}:${String(entry.port)}`
        if (!targets.has(id)) add(id, 'config', entry.host, entry.port, null)
      }
      publish()
    },
    serviceFound,
    serviceLost(instance, endpoint) {
      // 同じアプリとして外したエンドポイント(D-189)も、答えなくなったら忘れる(戻す先にしない)
      for (const target of targets.values()) {
        if (target.sameApp.length === 0) continue
        for (const entry of target.sameApp) {
          if (endpoint !== undefined && !(entry.host === endpoint.host && entry.httpPort === endpoint.port)) continue
          entry.instances = entry.instances.filter(name => name !== instance)
        }
        target.sameApp = target.sameApp.filter(entry => entry.instances.length > 0)
        // 設定のアドレスそのものが mDNS に答えなくなった(NIC を抜いた)。読み直して確かめ、読めなければ外していた別の NIC を戻す
        if (endpoint !== undefined && target.host === endpoint.host && target.httpPort === endpoint.port) scheduleRefresh(target)
      }
      for (const target of ownersOf(instance)) {
        if (endpoint === undefined) {
          if (target.instances.size === 1) logInfo('(INFO, BRIDGE)', `OSCQuery target ${target.id} went away.`)
          // 最後の 1 つなら detach がターゲットを消す。ほかの名前が残っていれば、候補も読み込みもそのまま
          detach(target, instance)
          continue
        }
        // そのエンドポイントだけが答えなくなった(D-188)。移る先としては忘れる
        const isLost = (entry: { host: string; httpPort: number }) => entry.host === endpoint.host && entry.httpPort === endpoint.port
        target.alternates = target.alternates.filter(entry => !isLost(entry))
        target.left = target.left.filter(entry => !isLost(entry))
        if (target.instances.size !== 1) {
          // ほかのインスタンス名もこのエンドポイントを名乗っている。使っているエンドポイントなら、この名前だけを外す
          if (isLost(target)) detach(target, instance)
          continue
        }
        if (isLost(target)) target.lostCurrent = true
        if (!target.lostCurrent) continue
        if ([...target.alternates, ...target.left].some(entry => usableEndpoint(target, entry))) {
          // NIC を抜いた・アドレスが変わった。今のエンドポイントを読み直して確かめ、読めなければ覚えている移る先へ移る(D-187)
          if (isLost(target)) scheduleRefresh(target)
          continue
        }
        // 今のエンドポイントは答えなくなったと知らされていて、移る先も無い(尽きた)。同じインスタンス名のほかのエンドポイントは
        // 別のターゲットのものなので、このターゲットは消えた
        logInfo('(INFO, BRIDGE)', `OSCQuery target ${target.id} went away.`)
        detach(target, instance)
      }
    },
    revalidate() {
      // ターゲットがいる範囲(D-113)が変わった。外れた mDNS のターゲットを外す(入ったものは発見の側が知らせ直す)
      let dropped = false
      for (const target of [...targets.values()]) {
        // 範囲の外になった移る先も忘れる(移らない・確かめる読み込みも出さない)
        target.alternates = target.alternates.filter(entry => isAllowed(entry.host))
        target.left = target.left.filter(entry => isAllowed(entry.host))
        target.sameApp = target.sameApp.filter(entry => isAllowed(entry.host))
        // 設定のホストが範囲の外になった(宛先の一覧に並べられなくなった)。範囲の中に残った別の NIC を、mDNS のターゲットとして戻す
        // (まとめたままだと、そのアプリをどちらのアドレスでも送り先に選べなくなる。PR #215 のレビュー)
        if (target.sameApp.length > 0 && !isAllowed(target.host)) restoreSameApp(target)
        if (target.source !== 'mdns' || deps.isAllowedHost(target.host)) continue
        logInfo('(INFO, BRIDGE)', `OSCQuery target ${target.id} is outside the target networks now.`)
        remove(target)
        dropped = true
      }
      if (dropped) changed()
    },
    handleUiFrame(frame, clientId) {
      if (frame.type !== 'osc.queryRefresh') return false
      // 認証の無い UI から連打されても、mDNS の問い合わせは 1 秒に 1 回まで、読み直しは間引いて 1 回にまとめる
      if (now() - lastRequeryAt >= REQUERY_MIN_INTERVAL_MS) {
        lastRequeryAt = now()
        deps.requery?.()
      }
      for (const target of targets.values()) {
        clearTimer(target, 'retryTimer')
        scheduleRefresh(target)
      }
      publish(clientId)
      return true
    },
    publish,
    destinations,
    // 候補は全体で 26 万件まで届きうるので、配列に写さずに順に渡す(拾う側は行の上限で止める)
    *paletteAddresses() {
      for (const target of targets.values()) for (const item of target.palette) yield item.address
    },
    paletteItemsAt(address) {
      // パレットは読み込みのたびに新しい配列で差し替わる(その場で書き換えない)ので、配列の同一性で索引の古さを判定できる
      const sources = [...targets.values()].map(target => target.palette)
      if (paletteIndex === null || paletteIndex.sources.length !== sources.length || paletteIndex.sources.some((source, index) => source !== sources[index])) {
        const index = new Map<string, PaletteItem[]>()
        for (const source of sources) {
          for (const item of source) {
            const list = index.get(item.address)
            if (list === undefined) index.set(item.address, [item])
            else list.push(item)
          }
        }
        paletteIndex = { sources, index }
      }
      return paletteIndex.index.get(address) ?? []
    },
    close() {
      closed = true
      for (const controller of [...probes]) controller.abort(new Error('closed'))
      for (const target of [...targets.values()]) remove(target)
    },
  }
}

const MAX_RETRY_MS = 60_000
const MAX_CONCURRENT_LOADS = 2
const REQUERY_MIN_INTERVAL_MS = 1_000
// 候補の大きさの予算(JSON の文字数)。1 ターゲット 1 MiB、全体 8 MiB(全量のフレームを数 MiB に収める)
const PALETTE_BYTES_PER_TARGET = 1024 * 1024
const PALETTE_BYTES_TOTAL = 8 * 1024 * 1024
// 1 台の PC で同時に持つ mDNS のターゲットの数(同じ PC の複数のアプリには十分で、1 台が名乗り放題にならない数)
const MAX_TARGETS_PER_HOST = 8
const MAX_INSTANCES_PER_TARGET = 16
// 1 つのターゲットが覚える、移る先のエンドポイントの数(NIC の枚数には十分で、告知し放題にならない数)
const MAX_ALTERNATE_ENDPOINTS = 4
// 今のエンドポイントが続けてこの回数読めなければ、前に読めずに離れたエンドポイントへも戻ってみる
const RETURN_AFTER_FAILURES = 3
// 決められなかった移る先(読めない・読み比べの途中で起動 ID が変わった)を、告知にもターゲットの起動し直しにもよらずに確かめ直すまでの最短の間(D-188)
const PROBE_RETRY_MS = 30_000
const PROBE_RETRY_MAX_MS = 300_000
// まだ同じアプリか決まっていない移る先を覚える数(同じインスタンス名を名乗る別の PC かもしれないので、NIC の枚数より多く取る。
// 発見が 1 つのインスタンスについて覚える送信元の数と同じ)
const MAX_PENDING_ENDPOINTS = 16