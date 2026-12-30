import { describe, expect, it, vi } from 'vitest'

import type { DownstreamFrame, OscQueryTargetsFrame } from '@oscdesk/shared'

import { createOscQueryTargets, fitPalette, OscQueryContentError, type OscQueryClient, type OscQueryFetchResult } from './oscquery-targets'

const NAMESPACE = {
  CONTENTS: {
    level: { TYPE: 'f', ACCESS: 3, RANGE: [{ MIN: 0, MAX: 1 }] },
    go: { TYPE: 'N', ACCESS: 2 },
    fps: { TYPE: 'f', ACCESS: 1 },
  },
}
const HOST_INFO = { NAME: 'Unity', OSC_PORT: 9000, EXTENSIONS: { PATH_CHANGED: true }, X_OSCDESK_BOOT_ID: 'boot-1' }

function setup(options: { hostInfo?: () => OscQueryFetchResult; namespace?: () => OscQueryFetchResult; configTargets?: { host: string; port: number }[] } = {}) {
  const timers: { cb: () => void; ms: number; id: number }[] = []
  let nextId = 1
  const watchers: { host: string; port: number; onOpen?: () => void; onPathEvent: (command: string) => void; onClose: (reason: string) => void; closed: boolean }[] = []
  const fetches: string[] = []
  const client: OscQueryClient = {
    read: vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      if (query === 'HOST_INFO') return options.hostInfo?.() ?? { kind: 'json', value: HOST_INFO }
      return options.namespace?.() ?? { kind: 'json', value: NAMESPACE }
    }),
    watch: vi.fn((host: string, port: number, handlers: { onOpen?: () => void; onPathEvent: (command: string) => void; onClose: (reason: string) => void }) => {
      const watcher = { host, port, ...handlers, closed: false }
      watchers.push(watcher)
      return { close: () => { watcher.closed = true } }
    }),
  }
  const frames: OscQueryTargetsFrame[] = []
  const onDestinationsChanged = vi.fn()
  const targets = createOscQueryTargets({
    configTargets: options.configTargets ?? [],
    client,
    isAllowedHost: host => host.startsWith('192.168.1.'),
    mdnsState: () => 'running',
    publish: (frame: DownstreamFrame) => {
      if (frame.type === 'osc.queryTargets') frames.push(frame)
    },
    onDestinationsChanged,
    fetchTimeoutMs: 1_000,
    refreshDebounceMs: 100,
    retryMs: 1_000,
    now: () => Date.parse('2026-11-27T00:00:00.000Z'),
    setTimeoutFn: (cb, ms) => {
      const id = nextId++
      timers.push({ cb, ms, id })
      return id
    },
    clearTimeoutFn: handle => {
      const index = timers.findIndex(timer => timer.id === handle)
      if (index >= 0) timers.splice(index, 1)
    },
    logInfo: () => undefined,
    logWarn: () => undefined,
  })
  // 時間切れのタイマー(fetchTimeoutMs)以外を発火する
  const fire = (ms: number) => {
    for (const timer of timers.filter(entry => entry.ms === ms)) {
      timers.splice(timers.indexOf(timer), 1)
      timer.cb()
    }
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))
  const last = () => frames[frames.length - 1]!
  return { targets, client, frames, last, watchers, fetches, fire, settle, onDestinationsChanged, timers }
}

describe('createOscQueryTargets', () => {
  it('reads HOST_INFO and the namespace of a found service and publishes the writable nodes as a palette', async () => {
    const { targets, last, settle, onDestinationsChanged, watchers } = setup()
    targets.serviceFound({ instance: 'Unity-9100', host: '192.168.1.20', port: 9100 })
    expect(last().targets[0]).toMatchObject({ id: 'Unity-9100', status: 'loading', source: 'mdns' })
    await settle()
    const target = last().targets[0]!
    expect(target).toMatchObject({ name: 'Unity', host: '192.168.1.20', httpPort: 9100, oscPort: 9000, bootId: 'boot-1', status: 'ready', pathEvents: true })
    expect(target.palette.map(item => [item.address, item.kind, item.hold])).toEqual([['/level', 'slider', true], ['/go', 'button', false]])
    expect(targets.destinations()).toEqual([{ host: '192.168.1.20', oscPort: 9000, name: 'Unity' }])
    expect([...targets.paletteAddresses()]).toEqual(['/level', '/go'])
    // アドレスで引ける(D-181)。同じ配列のままなら索引を作り直さず、ターゲットが消えると空になる
    expect(targets.paletteItemsAt('/level').map(item => item.kind)).toEqual(['slider'])
    expect(targets.paletteItemsAt('/level')).toBe(targets.paletteItemsAt('/level'))
    expect(targets.paletteItemsAt('/none')).toEqual([])
    expect(onDestinationsChanged).toHaveBeenCalled()
    expect(watchers).toHaveLength(1)
    expect(watchers[0]).toMatchObject({ host: '192.168.1.20', port: 9100 })
  })

  it('ignores services outside the target networks', async () => {
    const { targets, last, settle } = setup()
    targets.serviceFound({ instance: 'x', host: '10.0.0.5', port: 9100 })
    await settle()
    targets.publish()
    expect(last().targets).toEqual([])
  })

  it('reloads the tree once for a burst of PATH_* events', async () => {
    const { targets, settle, watchers, fetches, fire } = setup()
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await settle()
    fetches.length = 0
    watchers[0]!.onPathEvent('PATH_ADDED')
    watchers[0]!.onPathEvent('PATH_REMOVED')
    watchers[0]!.onPathEvent('PATH_CHANGED')
    fire(100)
    await settle()
    expect(fetches).toEqual(['192.168.1.20:9100?HOST_INFO', '192.168.1.20:9100'])
    expect(watchers).toHaveLength(1)
  })

  it('treats a 204 or 400 HOST_INFO as unsupported and still builds the palette', async () => {
    for (const status of [204, 400]) {
      const { targets, last, settle, watchers } = setup({ hostInfo: () => ({ kind: 'unsupported', status }) })
      targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
      await settle()
      expect(last().targets[0]).toMatchObject({ status: 'ready', oscPort: null, bootId: null, pathEvents: false })
      expect(last().targets[0]!.palette).toHaveLength(2)
      expect(watchers).toHaveLength(0)
      expect(targets.destinations()).toEqual([])
    }
  })

  it('reports an unusable namespace and retries later', async () => {
    let tree: OscQueryFetchResult = { kind: 'json', value: [] }
    const { targets, last, settle, fire, timers } = setup({ namespace: () => tree })
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await settle()
    expect(last().targets[0]).toMatchObject({ status: 'error', error: 'the namespace is not usable (not-an-object)' })
    expect(timers.some(timer => timer.ms === 1_000)).toBe(true)
    tree = { kind: 'json', value: NAMESPACE }
    fire(1_000)
    await settle()
    expect(last().targets[0]).toMatchObject({ status: 'ready', error: null })
  })

  it('reloads on an mDNS announcement of a known service', async () => {
    const { targets, settle, fetches, fire } = setup()
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await settle()
    fetches.length = 0
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    // 告知の読み直しは PATH_* と同じく間引く
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    fire(100)
    await settle()
    expect(fetches).toEqual(['192.168.1.20:9100?HOST_INFO', '192.168.1.20:9100'])
  })

  it('stays on the readable address when a multi-NIC host announces the same instance from two addresses in turn (D-187)', async () => {
    const { targets, settle, fetches, watchers, frames, fire } = setup()
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await settle()
    const settled = frames.length
    // 送信元が交互に替わる(NIC が 2 枚ある応答者)。問い合わせのたびに繰り返す
    for (let round = 0; round < 5; round += 1) {
      targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
      targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
      fire(100)
      await settle()
    }
    // 候補は一度も空にならず、読み込み中にも戻らず、アドレスも送り先も最初のまま
    for (const frame of frames.slice(settled)) {
      expect(frame.targets).toHaveLength(1)
      expect(frame.targets[0]).toMatchObject({ host: '192.168.1.20', oscPort: 9000, status: 'ready', error: null })
      expect(frame.targets[0]!.palette.map(item => item.address)).toEqual(['/level', '/go'])
    }
    // もう 1 つのアドレスは、同じアプリかを確かめる HOST_INFO を 1 回読むだけ(起動 ID が同じなので、以後の告知では読まない。D-188)
    expect(fetches.filter(fetch => !fetch.startsWith('192.168.1.20:'))).toEqual(['192.168.1.21:9100?HOST_INFO'])
    expect(watchers).toHaveLength(1)
    expect(watchers[0]!.closed).toBe(false)
    expect(targets.destinations()).toEqual([{ host: '192.168.1.20', oscPort: 9000, name: 'Unity' }])
  })

  it('moves to the other announced address once the current one cannot be read, keeping the palette meanwhile (D-187)', async () => {
    const made = setup()
    const dead = new Set<string>()
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      made.fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      if (dead.has(host)) throw new Error('connect ECONNREFUSED')
      return { kind: 'json', value: query === 'HOST_INFO' ? HOST_INFO : NAMESPACE }
    })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.20', status: 'ready' })
    // 今のアドレスが答えなくなる(NIC を抜いた)。WebSocket が切れ、つなぎ直しの読み込みが失敗する
    dead.add('192.168.1.20')
    made.fetches.length = 0
    const before = made.frames.length
    made.watchers[0]!.onClose('closed')
    made.fire(1_000)
    await made.settle()
    // 再試行の間隔を待たずに、覚えていた別のアドレスへ移って読めている
    expect(made.fetches).toEqual(['192.168.1.20:9100?HOST_INFO', '192.168.1.21:9100?HOST_INFO', '192.168.1.21:9100'])
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.21', oscPort: 9000, status: 'ready', error: null })
    expect(made.targets.destinations()).toEqual([{ host: '192.168.1.21', oscPort: 9000, name: 'Unity' }])
    // 移る間も候補は空にしない。旧アドレスの OSC_PORT を新しいアドレスと組み合わせた送り先は出さない
    const during = made.frames.slice(before).map(frame => frame.targets[0]!)
    expect(during.every(target => target.palette.length === 2)).toBe(true)
    expect(during.filter(target => target.host === '192.168.1.21' && target.status === 'ready' && target.error !== null).every(target => target.oscPort === null)).toBe(true)
    expect(made.watchers.at(-1)).toMatchObject({ host: '192.168.1.21', closed: false })
  })

  it('does not bounce between two unreadable addresses without waiting (D-187)', async () => {
    const made = setup()
    let alive = true
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      made.fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      if (!alive) throw new Error('connect ECONNREFUSED')
      return { kind: 'json', value: query === 'HOST_INFO' ? HOST_INFO : NAMESPACE }
    })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    alive = false
    made.fetches.length = 0
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    // 最初の失敗ではすぐ別のアドレスを試し、そこも読めなければ再試行の間隔(1 秒 → 2 秒 …)を待つ
    expect(made.fetches).toEqual(['192.168.1.20:9100?HOST_INFO', '192.168.1.21:9100?HOST_INFO'])
    expect(made.last().targets[0]!.palette).toHaveLength(2)
    expect(made.timers.map(timer => timer.ms).filter(ms => ms !== 100)).toEqual([1_000])
    made.fire(1_000)
    await made.settle()
    // 次の再試行は、離れたアドレスへ戻らずに移った先を読み直す。続けて読めなければ、間隔を待って離れたアドレスへも戻ってみる
    expect(made.fetches).toEqual(['192.168.1.20:9100?HOST_INFO', '192.168.1.21:9100?HOST_INFO', '192.168.1.21:9100?HOST_INFO'])
    expect(made.timers.map(timer => timer.ms).filter(ms => ms !== 100)).toEqual([2_000])
    made.fire(2_000)
    await made.settle()
    expect(made.fetches.at(-1)).toBe('192.168.1.20:9100?HOST_INFO')
    expect(made.last().targets[0]!.palette).toHaveLength(2)
    expect(made.timers.map(timer => timer.ms).filter(ms => ms !== 100)).toEqual([4_000])
    made.fire(4_000)
    await made.settle()
    expect(made.fetches.at(-1)).toBe('192.168.1.21:9100?HOST_INFO')
    expect(made.timers.map(timer => timer.ms).filter(ms => ms !== 100)).toEqual([8_000])
    alive = true
    made.fire(8_000)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.20', oscPort: 9000, status: 'ready', error: null })
  })

  it('does not go back to the address it left after one failed read at the new address (D-187)', async () => {
    const made = setup()
    const dead = new Set<string>()
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      made.fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      if (dead.has(host)) throw new Error('timed out')
      return { kind: 'json', value: query === 'HOST_INFO' ? HOST_INFO : NAMESPACE }
    })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    // NIC を抜いて移った後
    dead.add('192.168.1.20')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.21', status: 'ready', error: null })
    // 移った先が 1 回だけ読めない(アプリが固まった)。抜いたアドレスへは戻らず、監視も送り先もそのまま、同じアドレスを読み直す
    dead.add('192.168.1.21')
    made.fetches.length = 0
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    expect(made.fetches).toEqual(['192.168.1.21:9100?HOST_INFO'])
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.21', oscPort: 9000, status: 'ready' })
    expect(made.watchers.at(-1)).toMatchObject({ host: '192.168.1.21', closed: false })
    dead.delete('192.168.1.21')
    made.fire(1_000)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.21', status: 'ready', error: null })
  })

  it('returns to the address it left when that one recovers and the new one stays unreadable (PR #212 review. D-187)', async () => {
    const made = setup()
    // .21 の NIC は mDNS には答えるが HTTP を通さない。.20 は 1 回だけ読めない
    const dead = new Set<string>(['192.168.1.21'])
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      made.fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      if (dead.has(host)) throw new Error('connect ETIMEDOUT')
      return { kind: 'json', value: query === 'HOST_INFO' ? HOST_INFO : NAMESPACE }
    })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    dead.add('192.168.1.20')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.21', oscPort: null })
    // .20 が直る。発見は同じ答えを知らせ直さないので、告知は届かない。再試行だけで元のアドレスへ戻り、送り先も戻る
    dead.delete('192.168.1.20')
    made.fire(1_000)
    await made.settle()
    made.fire(2_000)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.20', oscPort: 9000, status: 'ready', error: null })
    expect(made.targets.destinations()).toEqual([{ host: '192.168.1.20', oscPort: 9000, name: 'Unity' }])
  })

  it('does not move when the target answered but its content is unusable (the same on every NIC. D-187)', async () => {
    let broken = false
    const made = setup({ namespace: () => broken ? { kind: 'unsupported', status: 204 } : { kind: 'json', value: NAMESPACE } })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    broken = true
    made.fetches.length = 0
    made.watchers[0]!.onPathEvent('PATH_CHANGED')
    made.fire(100)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.20', oscPort: 9000, status: 'ready', error: 'the namespace answered HTTP 204' })
    expect(made.fetches.every(fetch => fetch.startsWith('192.168.1.20:'))).toBe(true)
    expect(made.watchers[0]!.closed).toBe(false)
    // 再試行でも、もう 1 つの告知でも移らない。クライアントが「答えたが使えない」と知らせた失敗(大きすぎる・JSON でない)も同じ
    made.client.read = vi.fn(async () => { throw new OscQueryContentError('the response is larger than 8 bytes') })
    made.fire(1_000)
    await made.settle()
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.20', oscPort: 9000 })
  })

  it('does not go back and forth when a failing target is announced from both addresses at once (D-187)', async () => {
    const made = setup()
    let alive = true
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      made.fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      if (!alive) throw new Error('connect ECONNREFUSED')
      return { kind: 'json', value: query === 'HOST_INFO' ? HOST_INFO : NAMESPACE }
    })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    // アプリが止まり、今のアドレスを何度か読めずにいる(再試行の間隔が延びている)
    alive = false
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    made.fire(1_000)
    await made.settle()
    expect(made.timers.map(timer => timer.ms)).toEqual([2_000])
    // 起動し直したアプリが、両方の NIC から続けて告知する(HTTP はまだ答えない)
    made.fetches.length = 0
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    expect(made.last().targets[0]!.host).toBe('192.168.1.21')
    made.fire(100)
    await made.settle()
    expect(made.fetches).toEqual(['192.168.1.21:9100?HOST_INFO'])
    // 告知されたばかりのアドレスは、延びた間隔でなく最初の間隔で読み直す
    expect(made.timers.map(timer => timer.ms)).toEqual([1_000])
    alive = true
    made.fire(1_000)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ status: 'ready', error: null, oscPort: 9000 })
  })

  it('follows an address change at once when the current address is already failing', async () => {
    const made = setup()
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      made.fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      if (host === '192.168.1.20') throw new Error('connect EHOSTUNREACH')
      return { kind: 'json', value: query === 'HOST_INFO' ? HOST_INFO : NAMESPACE }
    })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.20', status: 'error' })
    // DHCP でアドレスが変わった告知。再試行の間隔を待たずに移る
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.21', oscPort: null })
    made.fire(100)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.21', oscPort: 9000, status: 'ready', error: null })
    // 捨てた再試行が後から別のアドレスへ移さない
    expect(made.timers.filter(timer => timer.ms === 1_000)).toEqual([])
  })

  // ---- 同じインスタンス名を名乗る別のアプリ(D-188) ----

  /** ホストごとに起動 ID を返す偽の読み込み。boots に無いホストは読めない。起動 ID が null のホストは HOST_INFO に起動 ID を載せない */
  function setupBoots(boots: Map<string, string | null>) {
    const made = setup()
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      made.fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      const boot = boots.get(host)
      if (boot === undefined) throw new Error('connect ECONNREFUSED')
      if (query !== 'HOST_INFO') return { kind: 'json', value: NAMESPACE }
      const { X_OSCDESK_BOOT_ID: _unused, ...rest } = HOST_INFO
      return { kind: 'json', value: boot === null ? rest : { ...rest, X_OSCDESK_BOOT_ID: boot } }
    })
    const rows = () => made.last().targets.map(target => [target.id, target.host, target.bootId, target.status])
    return { ...made, rows }
  }

  it('lists two targets when two addresses announce the same instance name with different boot ids (D-188)', async () => {
    const made = setupBoots(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-b']]))
    // 同じビルドを同じポートで動かす 2 台。同じ問い合わせに続けて答える(1 台目はまだ読めていない)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready'], ['Unity:9100#2', '192.168.1.30', 'boot-b', 'ready']])
    expect(made.targets.destinations()).toEqual([{ host: '192.168.1.20', oscPort: 9000, name: 'Unity' }, { host: '192.168.1.30', oscPort: 9000, name: 'Unity' }])
    expect(made.watchers.filter(watcher => !watcher.closed).map(watcher => watcher.host)).toEqual(['192.168.1.20', '192.168.1.30'])
    // 以後の告知は、それぞれのターゲットを読み直すだけ(行き来しない・増えない)
    const before = made.frames.length
    for (let round = 0; round < 3; round += 1) {
      made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
      made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
      made.fire(100)
      await made.settle()
    }
    for (const frame of made.frames.slice(before)) {
      expect(frame.targets.map(target => [target.id, target.host, target.status, target.palette.length])).toEqual([['Unity:9100', '192.168.1.20', 'ready', 2], ['Unity:9100#2', '192.168.1.30', 'ready', 2]])
    }
  })

  it('splits off the other app also when it shows up after the first target is ready (D-188)', async () => {
    const made = setupBoots(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-b']]))
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.fetches.length = 0
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    // 割る前に、持ち主を今読み直し、移る先ももう一度読んで、起動 ID がどれも変わっていないことを確かめてから読み込む
    expect(made.fetches).toEqual([
      '192.168.1.30:9100?HOST_INFO', '192.168.1.20:9100?HOST_INFO', '192.168.1.30:9100?HOST_INFO',
      '192.168.1.30:9100?HOST_INFO', '192.168.1.30:9100',
    ])
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready'], ['Unity:9100#2', '192.168.1.30', 'boot-b', 'ready']])
  })

  it('keeps one target for a multi-NIC host whose addresses report the same boot id, also across a restart (D-187・D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.21', 'boot-a']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready']])
    // 起動し直して、両方の NIC から告知する。もう 1 つのアドレスの新しい起動 ID が、まだ読み直していない今のアドレスの
    // 古い起動 ID と食い違って見えても、今のアドレスを読み直して同じアプリだと分かる(2 つに割らない)
    boots.set('192.168.1.20', 'boot-a2')
    boots.set('192.168.1.21', 'boot-a2')
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.21', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a2', 'ready']])
    // 今のアドレスが読めなくなれば、覚えていたアドレスへ移る(D-187 のまま)
    boots.delete('192.168.1.20')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.21', 'boot-a2', 'ready']])
  })

  it('does not split while the boot id changes between the reads (the same app restarting. D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.21', 'boot-a']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    // 起動し直しが続く間に読み比べる: もう 1 つのアドレスを読んだ直後に、もう一度起動し直す(今のアドレスは新しい起動 ID を返し、
    // もう 1 つのアドレスも読み直すと新しい起動 ID)。食い違って見えても、読み直しで変わっていれば決めない
    boots.set('192.168.1.20', 'boot-a2')
    boots.set('192.168.1.21', 'boot-mid')
    const read = made.client.read
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null, signal: AbortSignal) => {
      const result = await read(host, port, query, signal)
      if (host === '192.168.1.21' && boots.get(host) === 'boot-mid') {
        boots.set('192.168.1.20', 'boot-a3')
        boots.set('192.168.1.21', 'boot-a3')
      }
      return result
    })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.21', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.fetches.slice(-3)).toEqual(['192.168.1.21:9100?HOST_INFO', '192.168.1.20:9100?HOST_INFO', '192.168.1.21:9100?HOST_INFO'])
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a2', 'ready']])
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a3', 'ready']])
  })

  it('keeps one target when the targets do not report a boot id (cannot tell them apart. D-188)', async () => {
    const made = setupBoots(new Map([['192.168.1.20', null], ['192.168.1.30', null]]))
    made.targets.serviceFound({ instance: 'Other:9100', host: '192.168.1.20', port: 9100 })
    made.targets.serviceFound({ instance: 'Other:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Other:9100', '192.168.1.20', null, 'ready']])
    // 起動 ID を出さないターゲットには、確かめる読み込みも出さない
    expect(made.fetches.filter(fetch => fetch.startsWith('192.168.1.30:'))).toEqual([])
  })

  it('drops only the target whose address stopped answering, and keeps the other one untouched (D-188)', async () => {
    const made = setupBoots(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-b']]))
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    made.fetches.length = 0
    made.targets.serviceLost('Unity:9100', { host: '192.168.1.20', port: 9100 })
    expect(made.rows()).toEqual([['Unity:9100#2', '192.168.1.30', 'boot-b', 'ready']])
    expect(made.fetches).toEqual([])
    expect(made.watchers.filter(watcher => !watcher.closed).map(watcher => watcher.host)).toEqual(['192.168.1.30'])
    // 止まった 1 台が戻ると、空いた id でまた別のターゲットとして並ぶ
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100#2', '192.168.1.30', 'boot-b', 'ready'], ['Unity:9100', '192.168.1.20', 'boot-a', 'ready']])
    // インスタンスごと消えたら、両方を消す
    made.targets.serviceLost('Unity:9100')
    expect(made.rows()).toEqual([])
  })

  it('checks the current address and moves when the address a multi-NIC target uses stops answering mDNS (D-187・D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.21', 'boot-a']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    // 使っていない方が答えなくなっても何も起きない(移る先として忘れるだけ)
    const before = made.frames.length
    made.targets.serviceLost('Unity:9100', { host: '192.168.1.21', port: 9100 })
    expect(made.frames.length).toBe(before)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    // 使っている方が答えなくなった。HTTP がまだ読めるなら残り、読めなければ移る
    made.targets.serviceLost('Unity:9100', { host: '192.168.1.20', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready']])
    boots.delete('192.168.1.20')
    made.targets.serviceLost('Unity:9100', { host: '192.168.1.20', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.21', 'boot-a', 'ready']])
  })

  it('lists a multi-NIC PC once when it shares its instance name with another PC (D-188)', async () => {
    const made = setupBoots(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-b'], ['192.168.1.31', 'boot-b']]))
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    // 2 台目が 2 つの NIC から続けて告知する。2 つを同時に確かめても、2 台目は 1 つだけ並ぶ
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.31', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready'], ['Unity:9100#2', '192.168.1.30', 'boot-b', 'ready']])
    expect(made.targets.destinations()).toHaveLength(2)
    // 2 台目が終了する: 使っているアドレス、もう 1 つのアドレスの順に消える。移る先が尽きたら 2 台目のターゲットも消える
    made.targets.serviceLost('Unity:9100', { host: '192.168.1.30', port: 9100 })
    made.targets.serviceLost('Unity:9100', { host: '192.168.1.31', port: 9100 })
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready']])
  })

  it('checks an address again later when it could not be read at the announcement (D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    // 2 台目は mDNS に答え始めたが、HTTP はまだ答えない。発見は同じ答えを知らせ直さないので、間を置いて確かめ直す
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready']])
    expect(made.timers.map(timer => timer.ms)).toEqual([30_000])
    made.fire(30_000)
    await made.settle()
    // まだ読めなければ、間を延ばす
    expect(made.timers.map(timer => timer.ms)).toEqual([60_000])
    boots.set('192.168.1.30', 'boot-b')
    made.fire(60_000)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready'], ['Unity:9100#2', '192.168.1.30', 'boot-b', 'ready']])
    expect(made.timers).toEqual([])
  })

  it('lists the first PC too when it was unreadable at first and the target moved to the second one (D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.30', 'boot-b']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    // 1 台目が読めないので、D-187 のとおり 2 台目へ移る。1 台目は離れたアドレスとして覚えている
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.30', 'boot-b', 'ready']])
    boots.set('192.168.1.20', 'boot-a')
    made.fire(30_000)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.30', 'boot-b', 'ready'], ['Unity:9100#2', '192.168.1.20', 'boot-a', 'ready']])
  })

  it('does not move a failing target to an unchecked address while another target announces the same name (D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-b'], ['192.168.1.31', 'boot-b']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    // 1 台目が落ちて読めない間に、2 台目のもう 1 つの NIC が告知する。1 台目のターゲットをそこへ移さない
    boots.delete('192.168.1.20')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.31', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.last().targets.map(target => [target.id, target.host])).toEqual([['Unity:9100', '192.168.1.20'], ['Unity:9100#2', '192.168.1.30']])
  })

  it('keeps an mDNS target of another PC next to a config target with the same instance name, but not the other NIC of the config target (D-188)', async () => {
    for (const [other, expected] of [['boot-b', [['192.168.1.20:9100', 'config'], ['Unity:9100', 'mdns']]], ['boot-a', [['192.168.1.20:9100', 'config']]]] as const) {
      const made = setupBoots(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', other]]))
      const targets = createOscQueryTargets({
        configTargets: [{ host: '192.168.1.20', port: 9100 }], client: made.client, isAllowedHost: () => true, mdnsState: () => 'running',
        publish: () => undefined, fetchTimeoutMs: 1_000, refreshDebounceMs: 100, logInfo: () => undefined, logWarn: () => undefined,
      })
      targets.start()
      targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
      await made.settle()
      targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
      await made.settle()
      // 別の PC(起動 ID が違う)は残し、設定のターゲットの別の NIC(起動 ID が同じ)は 2 回並べない
      expect(targets.destinations().map(entry => entry.host)).toEqual(expected.map((_, index) => index === 0 ? '192.168.1.20' : '192.168.1.30'))
      targets.close()
    }
  })

  /** 設定のターゲット .20:9100 を持ち、ホストごとに読み込みを止めておける(release で流す)組み立て(D-189) */
  function setupConfigWithGates(boots: Map<string, string | null>) {
    const made = setup({ configTargets: [{ host: '192.168.1.20', port: 9100 }] })
    const gates = new Map<string, { promise: Promise<void>; open: () => void }>()
    const hold = (host: string) => {
      let open = () => undefined as void
      const promise = new Promise<void>(resolve => { open = resolve })
      gates.set(host, { promise, open })
    }
    const release = (host: string) => {
      gates.get(host)?.open()
      gates.delete(host)
    }
    made.client.read = vi.fn(async (host: string, port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      made.fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
      await gates.get(host)?.promise
      const boot = boots.get(host)
      if (boot === undefined) throw new Error('connect ECONNREFUSED')
      if (query !== 'HOST_INFO') return { kind: 'json', value: NAMESPACE }
      const { X_OSCDESK_BOOT_ID: _unused, ...rest } = HOST_INFO
      return { kind: 'json', value: boot === null ? rest : { ...rest, X_OSCDESK_BOOT_ID: boot } }
    })
    const rows = () => made.last().targets.map(target => [target.id, target.source, target.host, target.status])
    return { ...made, hold, release, rows }
  }

  it('drops the mDNS target of the other NIC of a config target once both have loaded, whichever loads last (D-189)', async () => {
    for (const lastToLoad of ['192.168.1.20', '192.168.1.30'] as const) {
      for (const announceConfigFirst of [true, false]) {
        const made = setupConfigWithGates(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']]))
        made.hold('192.168.1.20')
        made.hold('192.168.1.30')
        made.targets.start()
        // NIC が 2 枚ある 1 台。設定で指定したアドレスと、別の NIC の両方から告知が届く(どちらもまだ読み込み中)
        const announced = announceConfigFirst ? ['192.168.1.20', '192.168.1.30'] : ['192.168.1.30', '192.168.1.20']
        for (const host of announced) made.targets.serviceFound({ instance: 'Unity:9100', host, port: 9100 })
        await made.settle()
        expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'loading'], ['Unity:9100', 'mdns', '192.168.1.30', 'loading']])
        // 片方だけ読めても比べられないので、まだ 2 つ
        made.release(lastToLoad === '192.168.1.20' ? '192.168.1.30' : '192.168.1.20')
        await made.settle()
        expect(made.rows().map(row => row[1])).toEqual(['config', 'mdns'])
        // もう片方も読めたら、告知を待たずに mDNS の方を外す(mDNS の方が後なら、設定のターゲットを読み直して確かめてから)
        made.release(lastToLoad)
        await made.settle()
        made.fire(100)
        await made.settle()
        expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready']])
        expect(made.targets.destinations()).toEqual([{ host: '192.168.1.20', oscPort: 9000, name: 'Unity' }])
        // 外したターゲットの WebSocket は残さない・間引きの読み直しが後から来ても戻らない
        expect(made.watchers.filter(watcher => !watcher.closed).map(watcher => watcher.host)).toEqual(['192.168.1.20'])
        made.fire(100)
        await made.settle()
        expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready']])
        made.targets.close()
      }
    }
  })

  it('keeps the mDNS target next to a config target when the boot ids differ or are not sent (D-189)', async () => {
    for (const boots of [['boot-a', 'boot-b'], [null, null], ['boot-a', null], [null, 'boot-a']] as const) {
      const made = setupConfigWithGates(new Map<string, string | null>([['192.168.1.20', boots[0]], ['192.168.1.30', boots[1]]]))
      made.hold('192.168.1.20')
      made.hold('192.168.1.30')
      made.targets.start()
      made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
      made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
      made.release('192.168.1.20')
      made.release('192.168.1.30')
      await made.settle()
      made.fire(100)
      await made.settle()
      // 起動 ID が違う別の PC・起動 ID を出さないターゲットは、同じアプリと言えないので 2 つ並んだまま
      expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready'], ['Unity:9100', 'mdns', '192.168.1.30', 'ready']])
      made.targets.close()
    }
  })

  it('keeps the readable mDNS target while the config target cannot be read, and drops it when the config target is read again (D-189)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']])
    const made = setupConfigWithGates(boots)
    made.targets.start()
    await made.settle()
    // 設定のアドレスが読めなくなってから(NIC を抜いた)、別の NIC の告知が届く。前に読めた起動 ID は同じでも、読める方を消さない
    boots.delete('192.168.1.20')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready'], ['Unity:9100', 'mdns', '192.168.1.30', 'ready']])
    expect(made.last().targets[0]!.error).toBe('connect ECONNREFUSED')
    // 設定のアドレスがまた読めたら 1 つに戻る
    boots.set('192.168.1.20', 'boot-a')
    made.fire(1_000)
    await made.settle()
    expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready']])
    made.targets.close()
  })

  it('does not drop a readable mDNS target on the word of a config address that stopped answering after its last read (D-189)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']])
    const made = setupConfigWithGates(boots)
    made.targets.start()
    await made.settle()
    // 設定のアドレスは前に読めたきり(読み直していない)。NIC を抜いた後で別の NIC の告知が届く
    boots.delete('192.168.1.20')
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    expect(made.rows().map(row => row[1])).toEqual(['config', 'mdns'])
    // 設定のターゲットを読み直して確かめる。読めないので mDNS の方は残る
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready'], ['Unity:9100', 'mdns', '192.168.1.30', 'ready']])
    expect(made.last().targets[0]!.error).toBe('connect ECONNREFUSED')
    expect(made.targets.destinations().map(entry => entry.host)).toContain('192.168.1.30')
    made.targets.close()
  })

  it('does not list and read the dropped NIC again on every announcement, and brings it back when the config address stops answering (D-189)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']])
    const made = setupConfigWithGates(boots)
    made.targets.start()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready']])
    // 「探し直す」などで同じ告知がまた届く。HOST_INFO を 1 回読むだけで、ターゲットは足さない(行が増えるフレームも出さない)
    const before = made.frames.length
    made.fetches.length = 0
    for (let round = 0; round < 3; round += 1) made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    made.fire(100)
    await made.settle()
    expect(made.fetches.filter(entry => entry.startsWith('192.168.1.30'))).toEqual(['192.168.1.30:9100?HOST_INFO'])
    for (const frame of made.frames.slice(before)) expect(frame.targets.map(target => target.id)).toEqual(['192.168.1.20:9100'])
    // 設定のアドレスに届かなくなったら、外していた別の NIC を mDNS のターゲットとして戻す(候補と送り先を無くさない)
    boots.delete('192.168.1.20')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready'], ['Unity:9100', 'mdns', '192.168.1.30', 'ready']])
    // 戻した後、そのアドレスが別のアプリのものになっていたら(起動 ID が違う)、設定のアドレスが読めても残る
    boots.set('192.168.1.20', 'boot-a')
    boots.set('192.168.1.30', 'boot-b')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    made.fire(1_000)
    await made.settle()
    expect(made.rows().map(row => [row[1], row[2], row[3]])).toEqual([['config', '192.168.1.20', 'ready'], ['mdns', '192.168.1.30', 'ready']])
    made.targets.close()
  })

  it('lists the dropped endpoint again when it turns out to be another app at the next announcement, and forgets it when it stops answering (D-189)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']])
    const made = setupConfigWithGates(boots)
    made.targets.start()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    made.fire(100)
    await made.settle()
    expect(made.rows().map(row => row[1])).toEqual(['config'])
    // そのアドレスで別のアプリが起動した(起動の告知)
    boots.set('192.168.1.30', 'boot-b')
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready'], ['Unity:9100', 'mdns', '192.168.1.30', 'ready']])
    made.targets.close()

    // 答えなくなったと知らされたエンドポイントは、設定のアドレスが読めなくなっても戻さない
    const gone = setupConfigWithGates(boots)
    boots.set('192.168.1.30', 'boot-a')
    gone.targets.start()
    gone.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await gone.settle()
    gone.fire(100)
    await gone.settle()
    gone.targets.serviceLost('Unity:9100', { host: '192.168.1.30', port: 9100 })
    boots.delete('192.168.1.20')
    gone.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    gone.fire(100)
    await gone.settle()
    expect(gone.rows().map(row => row[1])).toEqual(['config'])
    gone.targets.close()
  })

  it('lists another PC that the dropped mDNS target only remembered as an alternate endpoint (D-189)', async () => {
    const made = setupConfigWithGates(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a'], ['192.168.1.40', 'boot-b']]))
    made.hold('192.168.1.30')
    made.targets.start()
    // 設定の PC の別の NIC(.30)がまだ読み込み中のうちに、同じ名前を名乗る別の PC(.40)が告知される(.30 のターゲットの移る先になる)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.40', port: 9100 })
    await made.settle()
    expect(made.rows().map(row => [row[1], row[2]])).toEqual([['config', '192.168.1.20'], ['mdns', '192.168.1.30']])
    made.release('192.168.1.30')
    await made.settle()
    for (let round = 0; round < 3; round += 1) {
      made.fire(100)
      await made.settle()
    }
    // .30 は設定のターゲットと同じアプリなので外れ、.40 は別のターゲットとして並ぶ(id は、外れる前に割れたか後に足されたかで変わる)
    expect(made.rows().map(row => row.slice(1))).toEqual([['config', '192.168.1.20', 'ready'], ['mdns', '192.168.1.40', 'ready']])
    made.targets.close()
  })

  it('lists another PC that the dropped mDNS target had left behind as unreadable (D-189)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']])
    const made = setupConfigWithGates(boots)
    made.targets.start()
    // 同じ名前を名乗る別の PC(.40)は最初は読めず、ターゲットは設定の PC の別の NIC(.30)へ移る(.40 は離れた先として覚えるだけ)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.40', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    boots.set('192.168.1.40', 'boot-b')
    for (let round = 0; round < 3; round += 1) {
      made.fire(100)
      await made.settle()
    }
    expect(made.rows().map(row => row.slice(1))).toEqual([['config', '192.168.1.20', 'ready'], ['mdns', '192.168.1.40', 'ready']])
    made.targets.close()
  })

  it('reads the mDNS endpoint again before dropping it, so an address taken over by another app stays listed (D-189)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.30', 'boot-a']])
    const made = setupConfigWithGates(boots)
    made.targets.start()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    expect(made.rows().map(row => [row[1], row[3]])).toEqual([['config', 'error'], ['mdns', 'ready']])
    // mDNS のターゲットは boot-a を読めたきり。そのアドレスが別のアプリ(boot-b)のものになってから、設定のアドレス(boot-a)が読めた
    boots.set('192.168.1.30', 'boot-b')
    boots.set('192.168.1.20', 'boot-a')
    made.fetches.length = 0
    made.fire(1_000)
    await made.settle()
    expect(made.fetches).toEqual(['192.168.1.20:9100?HOST_INFO', '192.168.1.20:9100', '192.168.1.30:9100?HOST_INFO'])
    expect(made.rows().map(row => [row[1], row[3]])).toEqual([['config', 'ready'], ['mdns', 'ready']])
    made.targets.close()
  })

  it('re-reads the config target when mDNS reports its own address gone, and restores the dropped NIC under every instance name (D-189)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']])
    const made = setupConfigWithGates(boots)
    made.targets.start()
    // .30 は 2 つのインスタンス名で名乗っている
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity-alt', host: '192.168.1.30', port: 9100 })
    await made.settle()
    made.fire(100)
    await made.settle()
    expect(made.rows().map(row => row[1])).toEqual(['config'])
    // 待っている読み直しを流しきる(下の読み直しが、消滅の知らせによるものだと分かるように)
    made.fire(100)
    await made.settle()
    expect(made.timers.filter(timer => timer.ms === 100)).toEqual([])
    // 設定のアドレスの NIC を抜いた。発見が「そのエンドポイントは答えなくなった」と知らせるだけで、読み直して別の NIC を戻す
    boots.delete('192.168.1.20')
    made.targets.serviceLost('Unity:9100', { host: '192.168.1.20', port: 9100 })
    made.fire(100)
    await made.settle()
    expect(made.rows().map(row => [row[1], row[2], row[3]])).toEqual([['config', '192.168.1.20', 'ready'], ['mdns', '192.168.1.30', 'ready']])
    // 片方の名前が消えても、もう片方の名前が残っているのでターゲットは残る
    made.targets.serviceLost('Unity:9100')
    expect(made.rows().map(row => [row[1], row[2]])).toEqual([['config', '192.168.1.20'], ['mdns', '192.168.1.30']])
    made.targets.serviceLost('Unity-alt')
    expect(made.rows().map(row => row[1])).toEqual(['config'])
    made.targets.close()
  })

  it('tries again when the mDNS endpoint cannot be confirmed once (D-189)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.30', 'boot-a']])
    const made = setupConfigWithGates(boots)
    made.targets.start()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    // 設定のアドレスが読めた直後、確かめる読み込み(.30 の HOST_INFO)が 1 回だけ失敗する
    boots.set('192.168.1.20', 'boot-a')
    boots.delete('192.168.1.30')
    made.fire(1_000)
    await made.settle()
    expect(made.rows().map(row => row[1])).toEqual(['config', 'mdns'])
    boots.set('192.168.1.30', 'boot-a')
    for (let round = 0; round < 3; round += 1) {
      made.fire(100)
      await made.settle()
    }
    expect(made.rows()).toEqual([['192.168.1.20:9100', 'config', '192.168.1.20', 'ready']])
    made.targets.close()
  })

  it('keeps the mDNS target when the config host is outside the target networks (D-189)', async () => {
    // 設定のホストは範囲の外(宛先の一覧に並べられない)。範囲の中の mDNS のアドレスを消さない
    const made = setup({ configTargets: [{ host: '10.0.0.5', port: 9100 }] })
    made.targets.start()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await made.settle()
    made.fire(100)
    await made.settle()
    expect(made.last().targets.map(target => [target.source, target.host, target.status])).toEqual([['config', '10.0.0.5', 'ready'], ['mdns', '192.168.1.30', 'ready']])
    made.targets.close()
  })

  it('restores the dropped NIC when the config host leaves the target networks (D-189)', async () => {
    const made = setupBoots(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']]))
    let allowed = (_host: string) => true
    const frames: OscQueryTargetsFrame[] = []
    const targets = createOscQueryTargets({
      configTargets: [{ host: '192.168.1.20', port: 9100 }], client: made.client, isAllowedHost: host => allowed(host), mdnsState: () => 'running',
      publish: frame => { if (frame.type === 'osc.queryTargets') frames.push(frame) }, fetchTimeoutMs: 1_000, refreshDebounceMs: 0, logInfo: () => undefined, logWarn: () => undefined,
    })
    const rows = () => frames[frames.length - 1]!.targets.map(target => [target.source, target.host, target.status])
    const wait = () => new Promise(resolve => setTimeout(resolve, 20))
    targets.start()
    targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await wait()
    expect(rows()).toEqual([['config', '192.168.1.20', 'ready']])
    // 範囲を変えて、設定のアドレスだけが外になった。範囲の中の別の NIC を戻し、告知がまた届いてもまとめ直さない
    allowed = host => host !== '192.168.1.20'
    targets.revalidate()
    await wait()
    expect(rows()).toEqual([['config', '192.168.1.20', 'ready'], ['mdns', '192.168.1.30', 'ready']])
    targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    await wait()
    expect(rows()).toEqual([['config', '192.168.1.20', 'ready'], ['mdns', '192.168.1.30', 'ready']])
    targets.close()
  })

  it('does not merge a config target with an mDNS target that sends the same boot id from another port (D-189)', async () => {
    const made = setupConfigWithGates(new Map([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-a']]))
    made.targets.start()
    // 起動 ID を固定値で出す別のアプリ(HTTP のポートが違う)。1 つのプロセスの別の NIC ではない
    made.targets.serviceFound({ instance: 'Other:9200', host: '192.168.1.30', port: 9200 })
    await made.settle()
    made.fire(100)
    await made.settle()
    expect(made.rows().map(row => [row[0], row[1]])).toEqual([['192.168.1.20:9100', 'config'], ['Other:9200', 'mdns']])
    made.targets.close()
  })

  it('probes an address again after the target tried it once while it was unreadable (D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    // 1 台目が 1 回だけ読めず、まだ読めない 2 台目へ移って、また戻る
    boots.delete('192.168.1.20')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.30' })
    boots.set('192.168.1.20', 'boot-a')
    for (const ms of [1_000, 2_000, 4_000]) {
      made.fire(ms)
      await made.settle()
    }
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready']])
    // 2 台目が読めるようになる。一度も読めなかったアドレスは「起動 ID を出さない」と決めつけず、確かめ直して並べる
    boots.set('192.168.1.30', 'boot-b')
    for (const ms of [30_000, 60_000, 120_000]) {
      made.fire(ms)
      await made.settle()
    }
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.20', 'boot-a', 'ready'], ['Unity:9100#2', '192.168.1.30', 'boot-b', 'ready']])
  })

  it('moves to its own checked NIC rather than to an unchecked address of the same name (D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.21', 'boot-a']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await made.settle()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.21', port: 9100 })
    made.fire(100)
    await made.settle()
    // 同じ名前の別の PC が告知するが、まだ読めない(確かめられていない)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    boots.delete('192.168.1.20')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    expect(made.rows()).toEqual([['Unity:9100', '192.168.1.21', 'boot-a', 'ready']])
  })

  it('never moves a target to an unchecked address while another target shares its name, also on retries (D-188)', async () => {
    const boots = new Map<string, string | null>([['192.168.1.20', 'boot-a'], ['192.168.1.30', 'boot-b'], ['192.168.1.31', 'boot-b']])
    const made = setupBoots(boots)
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.30', port: 9100 })
    made.fire(100)
    await made.settle()
    // 2 台とも読めない間に、2 台目のもう 1 つの NIC が告知する。再試行を重ねても、1 台目をそこへ移さない
    boots.delete('192.168.1.20')
    boots.delete('192.168.1.30')
    boots.delete('192.168.1.31')
    made.targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'c1')
    made.fire(100)
    await made.settle()
    made.targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.31', port: 9100 })
    boots.set('192.168.1.31', 'boot-b')
    for (const ms of [100, 1_000, 2_000, 4_000, 8_000]) {
      made.fire(ms)
      await made.settle()
    }
    expect(made.last().targets.map(target => [target.id, target.host]).filter(([id]) => id === 'Unity:9100')).toEqual([['Unity:9100', '192.168.1.20']])
  })

  it('keeps a target shared by two instance names when one of them stops at its address and an unrelated address is lost later (D-188)', async () => {
    const { targets, settle, last } = setup()
    targets.serviceFound({ instance: 'X', host: '192.168.1.20', port: 9100 })
    targets.serviceFound({ instance: 'Y', host: '192.168.1.20', port: 9100 })
    await settle()
    targets.serviceLost('X', { host: '192.168.1.20', port: 9100 })
    targets.serviceLost('Y', { host: '192.168.1.40', port: 9100 })
    expect(last().targets.map(target => [target.id, target.status])).toEqual([['X', 'ready']])
    targets.serviceLost('Y', { host: '192.168.1.20', port: 9100 })
    expect(last().targets).toEqual([])
  })

  it('does not read an address to check it once it is outside the target range (D-188)', async () => {
    let narrowed = false
    const fetches: string[] = []
    const boots = new Map<string, string>([['192.168.1.20', 'boot-a']])
    const timers: { cb: () => void; ms: number }[] = []
    const targets = createOscQueryTargets({
      configTargets: [],
      client: {
        read: async (host, port, query) => {
          fetches.push(`${host}:${String(port)}${query === null ? '' : '?HOST_INFO'}`)
          const boot = boots.get(host)
          if (boot === undefined) throw new Error('connect ECONNREFUSED')
          return { kind: 'json', value: query === 'HOST_INFO' ? { ...HOST_INFO, X_OSCDESK_BOOT_ID: boot } : NAMESPACE }
        },
        watch: () => ({ close: () => undefined }),
      },
      isAllowedHost: host => !narrowed || host === '192.168.1.20',
      mdnsState: () => 'running',
      publish: () => undefined,
      fetchTimeoutMs: 1_000,
      refreshDebounceMs: 100,
      setTimeoutFn: (cb, ms) => timers.push({ cb, ms }),
      clearTimeoutFn: handle => { delete timers[(handle as number) - 1] },
      logInfo: () => undefined,
      logWarn: () => undefined,
    })
    const settle = () => new Promise(resolve => setTimeout(resolve, 0))
    targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.20', port: 9100 })
    await settle()
    targets.serviceFound({ instance: 'Unity:9100', host: '192.168.1.99', port: 9100 })
    await settle()
    expect(fetches.filter(fetch => fetch.startsWith('192.168.1.99:'))).toHaveLength(1)
    // 範囲を狭めた後は、確かめ直しのタイマーが来ても、ターゲットが起動し直しても、範囲の外へは読みに行かない
    narrowed = true
    targets.revalidate()
    boots.set('192.168.1.20', 'boot-a2')
    for (const timer of [...timers]) timer?.cb()
    await settle()
    expect(fetches.filter(fetch => fetch.startsWith('192.168.1.99:'))).toHaveLength(1)
    targets.close()
  })

  it('drops a lost service and closes its WebSocket', async () => {
    const { targets, settle, watchers, last } = setup()
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await settle()
    targets.serviceLost('u')
    expect(last().targets).toEqual([])
    expect(watchers[0]!.closed).toBe(true)
    expect(targets.destinations()).toEqual([])
  })

  it('reads config targets at start and does not duplicate them when mDNS finds the same one', async () => {
    const { targets, settle, last } = setup({ configTargets: [{ host: '127.0.0.1', port: 9100 }] })
    targets.start()
    await settle()
    targets.serviceFound({ instance: 'Unity-9100', host: '127.0.0.1', port: 9100 })
    await settle()
    expect(last().targets.map(target => [target.id, target.source])).toEqual([['127.0.0.1:9100', 'config']])
  })

  it('reads at most two namespaces at a time across all targets', async () => {
    let inFlight = 0
    let peak = 0
    const releases: (() => void)[] = []
    // HOST_INFO の答えを手で離すまで止めておき、同時にいくつ読んでいるかを数える
    const slow = setup()
    slow.client.read = vi.fn(async (_host: string, _port: number, query: 'HOST_INFO' | null): Promise<OscQueryFetchResult> => {
      if (query === 'HOST_INFO') {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise<void>(resolve => releases.push(resolve))
        inFlight -= 1
        return { kind: 'json', value: HOST_INFO }
      }
      return { kind: 'json', value: NAMESPACE }
    })
    for (let index = 0; index < 5; index += 1) slow.targets.serviceFound({ instance: `u${String(index)}`, host: `192.168.1.${String(20 + index)}`, port: 9100 })
    await slow.settle()
    expect(inFlight).toBe(2)
    while (releases.length > 0) {
      releases.shift()!()
      await slow.settle()
    }
    expect(peak).toBe(2)
    expect(slow.last().targets.every(target => target.status === 'ready')).toBe(true)
  })

  it('reloads after the WebSocket closes and answers osc.queryRefresh', async () => {
    const { targets, settle, watchers, fire, fetches, last } = setup()
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await settle()
    watchers[0]!.onClose('closed with 1006')
    expect(last().targets[0]!.pathEvents).toBe(false)
    fire(1_000)
    await settle()
    expect(watchers).toHaveLength(2)
    fetches.length = 0
    // 連打されても読み直しは間引いて 1 回
    expect(targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'ui-1')).toBe(true)
    expect(targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'ui-1')).toBe(true)
    fire(100)
    await settle()
    expect(fetches).toEqual(['192.168.1.20:9100?HOST_INFO', '192.168.1.20:9100'])
  })

  it('drops a load in flight when the endpoint changes, and never mixes the old HOST_INFO with the new address', async () => {
    const pending: { host: string; query: 'HOST_INFO' | null; resolve: (result: OscQueryFetchResult) => void; reject: (error: Error) => void }[] = []
    const made = setup()
    made.client.read = vi.fn((host: string, _port: number, query: 'HOST_INFO' | null) => new Promise<OscQueryFetchResult>((resolve, reject) => {
      pending.push({ host, query, resolve, reject })
    }))
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    expect(pending.map(entry => `${entry.host}?${String(entry.query)}`)).toEqual(['192.168.1.20?HOST_INFO'])
    // 最初の読み込みが失敗し、再試行の読み込みが始まる
    pending[0]!.reject(new Error('connect ETIMEDOUT'))
    await made.settle()
    made.fire(1_000)
    await made.settle()
    expect(pending.map(entry => `${entry.host}?${String(entry.query)}`)).toEqual(['192.168.1.20?HOST_INFO', '192.168.1.20?HOST_INFO'])
    // 読んでいる最中にアドレスが変わる(今のアドレスは読めていないので、すぐ移る)
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.21', port: 9100 })
    expect(made.last().targets[0]).toMatchObject({ host: '192.168.1.21', oscPort: null })
    // 旧アドレスの HOST_INFO が後から返っても使わない(新アドレスの名前空間を取りに行かない)
    pending[1]!.resolve({ kind: 'json', value: { ...HOST_INFO, OSC_PORT: 1111 } })
    await made.settle()
    expect(pending).toHaveLength(2)
    expect(made.targets.destinations()).toEqual([])
    made.fire(100)
    await made.settle()
    expect(pending.map(entry => entry.host)).toEqual(['192.168.1.20', '192.168.1.20', '192.168.1.21'])
    pending[2]!.resolve({ kind: 'json', value: { ...HOST_INFO, OSC_PORT: 2222 } })
    await made.settle()
    expect(pending[3]?.host).toBe('192.168.1.21')
    pending[3]!.resolve({ kind: 'json', value: NAMESPACE })
    await made.settle()
    expect(made.targets.destinations()).toEqual([{ host: '192.168.1.21', oscPort: 2222, name: 'Unity' }])
  })

  it('reconnects the WebSocket when WS_PORT or the PATH extensions change', async () => {
    let info: Record<string, unknown> = { ...HOST_INFO, WS_PORT: 9200 }
    const { targets, settle, watchers, fire, last } = setup({ hostInfo: () => ({ kind: 'json', value: info }) })
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await settle()
    expect(watchers.map(watcher => watcher.port)).toEqual([9200])
    info = { ...HOST_INFO, WS_PORT: 9300 }
    targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'ui-1')
    fire(100)
    await settle()
    expect(watchers.map(watcher => [watcher.port, watcher.closed])).toEqual([[9200, true], [9300, false]])
    // 同じ接続先なら張り直さない
    targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'ui-1')
    fire(100)
    await settle()
    expect(watchers).toHaveLength(2)
    // PATH_* に対応しなくなったら閉じる
    info = { ...HOST_INFO, WS_PORT: 9300, EXTENSIONS: {} }
    targets.handleUiFrame({ v: 1, type: 'osc.queryRefresh' }, 'ui-1')
    fire(100)
    await settle()
    expect(watchers[1]!.closed).toBe(true)
    expect(last().targets[0]!.pathEvents).toBe(false)
    // 古い接続からの知らせは無視する
    watchers[0]!.onPathEvent('PATH_CHANGED')
    watchers[0]!.onClose('late')
    expect(last().targets[0]!.pathEvents).toBe(false)
  })

  it('backs off WebSocket reconnects on their own, even while HTTP keeps succeeding', async () => {
    const { targets, settle, watchers, fire, timers } = setup()
    targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await settle()
    const delays: number[] = []
    for (let round = 0; round < 4; round += 1) {
      watchers.at(-1)!.onClose('refused')
      // 読み込みは終わっているので、残っているタイマーは WebSocket のつなぎ直しだけ
      const timer = timers.find(entry => entry.ms >= 1_000)
      delays.push(timer!.ms)
      fire(timer!.ms)
      await settle()
    }
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000])
    // つながったら間隔を戻す
    watchers.at(-1)!.onOpen?.()
    watchers.at(-1)!.onClose('refused')
    expect(timers.some(entry => entry.ms === 1_000)).toBe(true)
  })

  it('keeps one target per endpoint and caps the targets one host can announce', async () => {
    const { targets, settle, last } = setup()
    targets.serviceFound({ instance: 'a', host: '192.168.1.20', port: 9100 })
    targets.serviceFound({ instance: 'alias-of-a', host: '192.168.1.20', port: 9100 })
    for (let index = 0; index < 12; index += 1) targets.serviceFound({ instance: `n${String(index)}`, host: '192.168.1.20', port: 9200 + index })
    await settle()
    expect(last().targets.map(target => target.id)).toEqual(['a', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6'])
  })

  it('keeps a shared target until the last instance announcing its endpoint goes away', async () => {
    const { targets, settle, last, fetches } = setup()
    targets.serviceFound({ instance: 'A', host: '192.168.1.20', port: 9100 })
    targets.serviceFound({ instance: 'B', host: '192.168.1.20', port: 9100 })
    await settle()
    expect(last().targets.map(target => target.id)).toEqual(['A'])
    const reads = fetches.length
    targets.serviceLost('A')
    expect(last().targets.map(target => [target.id, target.status])).toEqual([['A', 'ready']])
    expect(fetches.length).toBe(reads)
    expect(targets.destinations()).toHaveLength(1)
    targets.serviceLost('B')
    expect(last().targets).toEqual([])
    // 消えた後に同じ名前がまた現れたら、新しいターゲットとして読む
    targets.serviceFound({ instance: 'B', host: '192.168.1.20', port: 9100 })
    await settle()
    expect(last().targets.map(target => [target.id, target.status])).toEqual([['B', 'ready']])
  })

  it('moves one instance of a shared target to its new endpoint without dropping the others', async () => {
    const { targets, settle, last } = setup()
    targets.serviceFound({ instance: 'A', host: '192.168.1.20', port: 9100 })
    targets.serviceFound({ instance: 'B', host: '192.168.1.20', port: 9100 })
    await settle()
    targets.serviceFound({ instance: 'B', host: '192.168.1.20', port: 9200 })
    await settle()
    expect(last().targets.map(target => [target.id, target.httpPort])).toEqual([['A', 9100], ['B', 9200]])
    targets.serviceLost('A')
    expect(last().targets.map(target => target.id)).toEqual(['B'])
  })

  it('drops mDNS targets that fall outside the target range and takes them back when found again', async () => {
    let allowed = true
    const made = setup()
    const targets = createOscQueryTargets({
      configTargets: [],
      client: made.client,
      isAllowedHost: () => allowed,
      mdnsState: () => 'running',
      publish: () => undefined,
      fetchTimeoutMs: 1_000,
      refreshDebounceMs: 100,
      logInfo: () => undefined,
      logWarn: () => undefined,
    })
    targets.serviceFound({ instance: 'A', host: '192.168.1.20', port: 9100 })
    await made.settle()
    allowed = false
    targets.revalidate()
    expect(targets.destinations()).toEqual([])
    allowed = true
    targets.serviceFound({ instance: 'A', host: '192.168.1.20', port: 9100 })
    await made.settle()
    expect(targets.destinations()).toHaveLength(1)
    targets.close()
  })

  it('fits the palette into a size budget and counts what it dropped', () => {
    const item = { address: '/a', type: 'f', access: 3 as const, description: null, extendedType: null, range: [], kind: 'number' as const, hold: true }
    const size = JSON.stringify(item).length + 1
    const fitted = fitPalette([item, { ...item, address: '/b' }, { ...item, address: '/c' }], [{ address: '/x', type: 't', reason: 'unsupported-type' }], size * 2)
    expect(fitted.items.map(entry => entry.address)).toEqual(['/a', '/b'])
    expect(fitted.unsupported).toEqual([])
    expect(fitted.dropped).toBe(2)
    expect(fitted.bytes).toBe(size * 2)
  })

  it('keeps only the descriptions of kept items within the same budget (D-179)', () => {
    const item = { address: '/m/a/x', type: 'f', access: 3 as const, description: null, extendedType: null, range: [], kind: 'number' as const, hold: true }
    const size = JSON.stringify(item).length + 1
    const descriptions = [{ address: '/m/a', description: '山田' }, { address: '/m/b', description: '鈴木' }]
    const fitted = fitPalette([item, { ...item, address: '/m/b/x' }], [], size + JSON.stringify(descriptions[0]).length + 1, descriptions)
    // /m/b/x は予算で落ちたので、その行の説明も載せない
    expect(fitted.items.map(entry => entry.address)).toEqual(['/m/a/x'])
    expect(fitted.descriptions).toEqual([{ address: '/m/a', description: '山田' }])
    expect(fitPalette([item], [], size, descriptions.slice(0, 1))).toMatchObject({ descriptions: [], dropped: 1 })
  })

  it('shares a total palette budget across targets', async () => {
    // 1 項目およそ 1.5 KB の候補を 800 個(1 MiB を少し超える)返す名前空間
    const contents = Object.fromEntries(Array.from({ length: 800 }, (_, index) => [`n${String(index)}`, { TYPE: 's', ACCESS: 3, RANGE: [{ VALS: Array.from({ length: 6 }, () => 'v'.repeat(240)) }] }]))
    const { targets, settle, last } = setup({ namespace: () => ({ kind: 'json', value: { CONTENTS: contents } }) })
    for (let index = 0; index < 10; index += 1) targets.serviceFound({ instance: `u${String(index)}`, host: `192.168.1.${String(20 + index)}`, port: 9100 })
    for (let round = 0; round < 10; round += 1) await settle()
    const sizes = last().targets.map(target => JSON.stringify(target.palette).length)
    expect(sizes.every(size => size <= 1024 * 1024)).toBe(true)
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(8 * 1024 * 1024)
    expect(last().targets.every(target => target.dropped > 0)).toBe(true)
  })

  it('handles a watch that fails synchronously', async () => {
    const made = setup()
    made.client.watch = vi.fn((_host: string, _port: number, handlers: { onClose: (reason: string) => void }) => {
      handlers.onClose('cannot connect')
      return { close: () => undefined }
    })
    made.targets.serviceFound({ instance: 'u', host: '192.168.1.20', port: 9100 })
    await made.settle()
    expect(made.last().targets[0]).toMatchObject({ status: 'ready', pathEvents: false })
    expect(made.timers.some(entry => entry.ms === 1_000)).toBe(true)
  })
})
