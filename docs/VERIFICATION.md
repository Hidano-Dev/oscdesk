# VERIFICATION.md — 手動検証手順

各 Phase の完了時に、その Phase の動作確認手順を追記する。コマンドはリポジトリ root で実行する(PowerShell 想定)。

**認証が無いため、検証端末と Unity(または mock-unity)は信頼できる同一 LAN に置き、インターネットや信頼できないネットワークへ公開しない。**

> **サーフェス定義などの撤去(HID-491・D-175・D-176)の後の読み方**: サーフェス定義・編集モード・設計図(Catalog)・LAN の走査・実行時の一覧(Unity の一覧・キーの一覧)・版 1 の OSC パッドのフレーム・保持値の再送(初回の到達・回復・「再送」)・未送信の印は撤去した。画面はパッド(版 2)だけで、送るのは「同期」のタブの同期と、入れたときの自動の再送だけである。これらを確かめる節には先頭に「(D-175 で撤去した機能。手順は記録として残す)」の印を付け、手順は当時の記録として残している(いまの版では実行できない)。いまの確認は「基本の手動検証」と「HID-491」の節を見る。
>
> **NiceGUI 版の撤去(D-162)の後の読み方**: UI はブリッジが配る SPA(`http://<IP>:7080/`)だけで、起動するプロセスはブリッジ 1 つである。HID-463 より前の節の「UI」「ブラウザで UI を開く」は SPA と読み替え、「ブリッジと UI を起動する」はブリッジ(ランチャー)を起動することと読む。それらの節の「自動テスト」に挙がる Python のテスト(`test_*.py`・pytest)と、「両言語」「TS と Python」の判定は NiceGUI 版と一緒に撤去した(残っているのは TS の側のテストだけ)。SPA の画面の確認は HID-463〜HID-479 の節、撤去そのものの確認は「HID-469」の節を見る。

## 基本の手動検証(ブリッジ + SPA + Unity)

ブリッジ 1 プロセスと、ブリッジが配る SPA(ブラウザの UI)で Unity を操作する構成の確認手順(D-162)。操作対象は OscDesk 側で保存する OSC パッド(版 2)の部品で決まり、値の正はブリッジが持つ(DESIGN.md D-163・D-167・D-169・D-175)。

### セットアップ

1. setup を手で実行する必要はない。下の起動ランチャーが、起動前に依存関係とビルド成果物(ブリッジ・mock-unity・SPA)を確かめ、足りないか古ければ(clone 直後や、依存・ソースが変わる pull の後) `launchers/setup-oscdesk.ps1` を自動で実行してから起動する(D-068)。確認だけをしたいときは `-CheckOnly` を付ける(揃っていれば終了コード 0、足りなければ 2)。setup を明示的にやり直すときは、リポジトリ root で次を実行する(`launchers\setup-oscdesk.bat` のダブルクリックでもよい)。

   ```powershell
   .\launchers\setup-oscdesk.ps1
   ```

2. Unity を使う場合は `oscdesk-unity` を Unity Editor で開き、「HID-164: Unity の汎用 OSC レシーバ(OscReceiver)」の手順 1〜2 のとおり `OscReceiver` を付けた GameObject を用意して Play Mode にする。mock-unity で代替する場合は、次の起動で `-Mock` を付ける(ping/pong とエコーだけを返す)。

### 検証用ランチャー(`launchers/start-oscdesk-verify.ps1`)

手動検証の準備は検証用ランチャーが行う(HID-222)。config の手編集や、見本の定義の手作業での切り出しは要らない。

- `protocol/pad-document-samples.json` の見本のパッド(版 2。`-Sample`、既定 `full-example`)を `surfaces/pads/<-Name>.json`(既定 `stage`。`-Sample` を指定したときの既定は見本名)に置き、それを起動時に採用する(サーフェス定義の見本は D-175 で撤去した)。**同名のファイルが既にあれば上書きせずにそのまま使う**(検証の途中でパッドを手で変えて起動し直す手順のため)。見本から作り直すときは `-Reset` を付ける(元のファイルはブリッジの上書きと同じく `surfaces/pads/.backups/` へ `<名前>.<日時>.json` で退避され、名前ごとに直近 20 件が残る。以前の形 `<名前>.2026-12-10T10-00-00-000Z.json` の退避は数えないので、要らなければ手で消す。HID-572)
- 追跡対象の `config/oscdesk.config.json` は書き換えない。`logs/verify/oscdesk.verify.config.json` に一時 config を生成し、`launchers/start-oscdesk.ps1 -ConfigPath` で起動する。`-Diagnostics` で `config/oscdesk.debug.config.json` を元にし、診断 NDJSON を出す
- `-Secondary` で副系 `backup`(`127.0.0.1:7092`)を宛先に足す
- `-Mock` で mock-unity を別ウィンドウで起動する(主系 7090、`-Secondary` なら副系 7092 も)。mock-unity のウィンドウには受信ログが出る。手順で「mock-unity を止めて起動し直す」ときは、そのウィンドウで Ctrl+C を押し、冒頭に表示されたコマンドを(必要なら `--boot-id` などを足して)打ち直す。ランチャーのウィンドウを閉じると mock-unity も止まる。Unity の一覧の応答を足す `-OptionsReply` / `-SecondaryOptionsReply` は、実行時の一覧と一緒に撤去した(D-175)
- ブリッジの出力(`Pad "…" adopted` / `Syncing …` など)は、起動ウィンドウに `[bridge]` 付きで流れる(通常起動の `launchers/start-oscdesk.ps1` も同じ)

`launchers\start-oscdesk-verify.bat` をダブルクリックすると、引数なし(見本のパッド `full-example` を `stage` として採用、mock なし)で起動する。

### 起動と LAN 端末からの接続

1. Unity が待ち受けている状態で(mock-unity なら `-Mock` を付けて)、リポジトリ root から起動する。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1          # Unity を使う
   .\launchers\start-oscdesk-verify.ps1 -Mock    # mock-unity で代替する
   ```

   ブリッジが起動し、`接続先 URL(ブラウザ・スマホで開く):` の下に SPA の URL(LAN 用の `http://<LAN の IP>:7080/` と `http://localhost:7080/`)が表示される。起動するプロセスはブリッジ 1 つ(`-Mock` なら加えて mock-unity)だけである。

   ウィンドウの × ボタンで閉じた後、`netstat -aon | find "7091"` に node.exe が残らないことを確認する(子プロセスは Job Object で親と道連れになる)。念のため孤立した `oscdesk-bridge.js` の node.exe を手で作ってから起動すると、`前回の起動で残っていたプロセスを停止しました: node.exe PID …` と表示され、ポート使用中にならずに起動することを確認する。

2. 同じ LAN の別の PC またはスマートフォンで、起動ウィンドウに表示された `http://<この PC の LAN IP>:7080/`(SPA)を開く。ブリッジに接続され、「パッド」のタブに採用中のパッド `stage` の部品が描画されることを確認する。LAN IP が複数表示された場合は、検証端末と同じネットワークのアドレスを選ぶ。

3. 画面を数秒表示したままにし、Unity の表示が「接続中」になって RTT の数値が出ることを確認する。「未接続」のままなら、Unity の送信先・ブリッジの UDP 受信ポート 7091・Windows ファイアウォールを確認する(`docs/UNITY_PROTOCOL.md` §6.3)。

### ping/pong・エコーバック・保持値の同期

1. ブリッジから `/sys/ping` が送られ、Unity から `/sys/pong` が返り、画面の RTT・連続喪失回数が更新されることを確認する。Unity を一時停止して約 5 秒待つと「未接続」になり、再開すると「接続中」に戻ることも確認する。
2. パッドのスライダー、トグル、ボタンを操作する。操作値が Unity に届き、同じ値がエコーバックされることを確認する(NDJSON で送信 out と同じアドレスの受信 in が対になる)。スライダーを保持中に別の値が届いても表示が飛ばず、指を離した後に揃うことも確認する。
3. スライダーを既定値と違う値にしてから、Unity の Play Mode を止めて再開する(mock-unity なら止めて起動し直す)。自動の再送は既定で切なので、何も送られないことを確認する。「同期」のタブで Unity の PC へ同期すると、起動ウィンドウのブリッジの出力に `Syncing N pad value(s) to "unity" (…, manual).` が出て、Unity に操作した値が届くことを確認する。ボタンは同期されない(D-165・D-169)。
4. 別の LAN 端末のブラウザでも同じ URL を開く。部品が崩れずに描画され、片方の端末で操作した値がもう片方にも反映されることを確認する(D-032 で失った実ブラウザ検査 E2E の代替として、目視で残すブラウザ描画確認)。

### ログと標準出力の観測場所

- NDJSON はリポジトリ root の `logs/diagnostics/` に出力される(debug 起動時。`launchers\start-oscdesk-debug.bat`、または検証用ランチャーに `-Diagnostics`)。ファイルは `oscdesk-*.ndjson` で、1 行が 1 JSON である。`ping`/`pong` と値の送受信を見る。

  ```powershell
  Get-ChildItem logs/diagnostics
  Get-Content (Get-ChildItem logs/diagnostics/*.ndjson | Sort-Object LastWriteTime | Select-Object -Last 1).FullName -TotalCount 20
  ```

- ブリッジの標準出力は `OSCDESK_BRIDGE_READY {...}`、起動エラー、`(INFO, BRIDGE) Syncing ...`、エコーと保持値の食い違いの `(WARN, BRIDGE)` などを見る場所である。ランチャー(`launchers/start-oscdesk*.ps1`)はブリッジを非表示で起動するが、その出力を起動ウィンドウに `[bridge]` 付きで中継する(起動完了行の JSON は除く。標準エラーは黄色)。以下の節で「ブリッジの標準出力に … が出る」とあるのは、この表示のことである。

### 完了条件

この手順を上から実施し、LAN 端末からの描画、ブリッジ接続、Unity の ping/pong と接続状態、値のエコーバック、Unity 再起動後の保持値の同期、ならびに対応する NDJSON とブリッジ標準出力を確認できれば、ブリッジ 1 プロセスと SPA の構成の主要機能を手動で確認できたものとする。機能ごとの詳細な手順は、下の Issue ごとの節を参照する。

## Unity EditMode テストの実行方法

Unity の受け口(UPM パッケージ `com.hidano.oscdesk`)と検証用の Unity プロジェクトは別リポジトリ [Hidano-Dev/oscdesk-unity](https://github.com/Hidano-Dev/oscdesk-unity) にある(D-136)。EditMode テストの実行方法(Editor の Test Runner と batchmode)と Unity CI は、そのリポジトリの `README.md` を参照する。この EditMode テストは本リポジトリの `corepack pnpm test` には接続されていない。以下の節で「`oscdesk-unity` を開く」とあるのは、そのリポジトリのクローン(リポジトリ直下が Unity プロジェクト)を Unity 6000.0.36f1 で開くことを指す。

## HID-160: サーフェス定義の保存・読み込み・配信(ブリッジ)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-store.test.ts` / `surface-manager.test.ts` / `tests/e2e/surface-definition.e2e.test.ts` / 両言語のワイヤ見本)。信頼できる LAN 内でのみ試すこと(認証なし)。

1. `.\launchers\start-oscdesk-verify.ps1 -Mock -Reset` で起動する(`full-example` を `stage` として採用。上の「検証用ランチャー」)。
2. WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)で `{"v":1,"type":"surfaceRequest"}` を送る。**期待**: `surfaceList`(`active: "stage"`)と `surface`(`revision: 1`)が返る。
3. クライアントを 2 つ接続し、片方から `surfaceSave`(`name` を `stage`、`definition` の `name` を変えたもの)を送る。**期待**: 両方に `surface`(`revision: 2`)と `surfaceList` が届き、`surfaces/.backups/` に直前の内容が `stage.<時刻>.json` で残る。
4. `definition` に未知キーを足して送る。**期待**: 送った側だけに `notice`(`surface-rejected`)が届き、`surfaceRequest` の結果は変わらない。`stage.json` は書き換わらない。
5. `name` に `../x`・`CON`・`.backups` を入れた `surfaceSave` を送る。**期待**: `invalid-frame` の `notice` が返り、`surfaces/` の外にもファイルは作られない。
6. `curl http://127.0.0.1:7080/surfaces`、`curl -OJ http://127.0.0.1:7080/surfaces/stage.json`、`curl -X PUT --data-binary @stage.json http://127.0.0.1:7080/surfaces/uploaded.json` を実行する。**期待**: 一覧とダウンロードができ、PUT で全クライアントに `surface`(`name: "uploaded"`)が届く。壊れた JSON は 400、検証に通らない定義は 422 になる。
7. `surfaces/stage.json` を壊して(`{` だけにして)ブリッジを再起動する。**期待**: 警告ログが 1 行出て起動は続き、`surfaceRequest` の `active` は `null`。

## HID-161: 保持値と再接続時の再送(ブリッジ)

> (D-175 で撤去した機能。手順は記録として残す。いまは保持値を初回の到達・回復で送り直さず、送るのは「同期」のタブの同期と自動の再送だけ。手順は HID-487・HID-489)

自動テスト: `corepack pnpm test`(`desired-values.test.ts` / `surface-core.test.ts` / `tests/e2e/desired-values.e2e.test.ts` / 両言語のワイヤ見本)。信頼できる LAN 内でのみ試すこと(認証なし)。

1. `.\launchers\start-oscdesk-verify.ps1 -Mock` で起動する(`full-example` は `trigger` と、`default` を持つ `state` を含む)。WebSocket クライアントで `surfaceRequest` を送る。**期待**: `surface`・`surfaceList` の後に `desired`(`full: true`、`state` の既定値だけ。`trigger` は含まれない)が届く。
2. `state` のアドレスへ `osc.message` を送る。**期待**: 全クライアントに `desired`(`full: false`)が届く。`trigger` のアドレスへ送っても `desired` は届かない。
3. mock-unity を止めて起動し直す。**期待**: 数秒以内に、手順 2 で送った値が Unity へ再送され(mock のエコーが `osc.message` フレームで届く)、`trigger` のアドレスは再送されない。
4. Unity 側でエコーが保持値と食い違う値を返すようにする(mock の手動送信等)。**期待**: ブリッジが `Unity echo differs from desired value` の警告を 1 回出し、`desired` は変わらない。

## HID-162: 冗長構成(複数の Unity と宛先ごとの再送)

> (一部は D-175 で撤去した: サーフェス定義・保持値の再送・「再送」タブ・`resend`。2 台の到達性と全台への送信は今も確かめられる。1 台を追いつかせるのはいまは「同期」のタブの同期で、手順は HID-487・HID-489)

自動テスト: `corepack pnpm test`(`surface-core.test.ts` / `schemas.test.ts` / `tests/e2e/redundant-targets.e2e.test.ts` / 両言語のワイヤ見本 / Python の `test_state.py`)。信頼できる LAN 内でのみ試すこと(認証なし)。

1. `.\launchers\start-oscdesk-verify.ps1 -Mock -Secondary` で起動する(mock-unity が 7090 と 7092 の 2 台で立ち、副系 `backup` が宛先に入る)。
2. 「再送」タブを開く(D-094 より前は画面の「Unity 宛先」の下)。**期待**: `unity` と `backup` が 1 台 1 行で並び、それぞれ「主系 / 接続中」「副系 / 接続中」になる。1 台構成の config では `unity` の 1 行だけが出る。
3. サーフェス定義を読み込み、スライダーを動かす。**期待**: 両方の mock-unity が値を受け取る(各 mock のログ、または WebSocket クライアントの `hello.targets` / `link.targets` で確認)。UI に出るエコーは主系の分だけ。
4. 副系の mock-unity だけを止めて起動し直す。**期待**: 数秒以内にブリッジのログに `Resending N desired value(s) to Unity "backup"` が出て、主系には出ない。バッジは一時的に「未接続」になり、戻る。
5. 「再送」タブの `backup` の行の「再送」を押す。**期待**: `to Unity "backup" (requested by UI)` のログが出て、主系へは送られない。「全台へ再送」では両方へ送られる。
6. WebSocket クライアントから `{"v":1,"type":"resend","target":"nope"}` を送る。**期待**: `notice`（`resend-rejected`）が返る。
7. 副系の mock-unity を止めたままスライダーを動かし、起動し直す。**期待**: 起動後に最新の値が副系だけへ再送される。

## HID-164: Unity の汎用 OSC レシーバ(OscReceiver)

> (一部は D-175・D-184 で撤去した: 手順 3 の「定義ファイル」に使うサーフェス定義と、定義のスライダー・GO ボタン。「定義ファイル」の欄そのものも D-184 でパッケージから撤去した。受け口の振り分けは、パッドに同じアドレスの部品を置いて確かめる)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests`。CI の `Unity CI` で全件実行)。UI / ブリッジ側の `corepack pnpm test` の対象外。信頼できる LAN 内でのみ試すこと(認証なし)。

1. `oscdesk-unity` を Unity 6000.0.36f1 で開き、空の GameObject に `OscReceiver` を追加する。`Listen Port` を 7090、`Reply Host` / `Reply Port` を OscDesk ホストの 7091 に設定する(D-095 より前は `uOscServer` / `uOscClient` に設定していた)。
2. 適当なスクリプトに `public void OnMaster(float v)` と `public void OnGo()` を用意し、`Bindings` に `/mix/master`(Float)と `/cue/go`(Trigger)の行を足して、各イベントへ登録する。
3. 「定義ファイル」にサーフェス定義 JSON を設定する。**期待**: 定義にないアドレスの行と、行が無いアドレスが警告で出る。「定義にあって行が無いアドレスの行を追加」で不足分の行が型つきで増える。
4. Play してブリッジと UI を起動し、スライダーを動かし、GO ボタンを押す。**期待**: `OnMaster` が値つきで、`OnGo` が押すたびに呼ばれ、UI の値がエコーで確定する。
5. 登録のないアドレスへ送る(定義にあるが行がないパラメータを操作する)。**期待**: Console には何も出ず(D-102 で既定を変えた)、UI の値はエコーで確定する。`OscReceiver` の `Log Unbound Addresses` をオンにして同じ操作を繰り返すと、`no binding for ...` がそのアドレスにつき 1 回だけ出る。
6. 行の型と合わない値を送る(Int の行へ文字列等)。**期待**: `argument type mismatch` が出てイベントは呼ばれない。

## HID-193: UI のサーフェス定義駆動化

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(Python の `test_state.py` / `test_surface_model.py` / `test_browser_*_events.py` / `test_entry_rules.py`、両言語のワイヤ見本)。信頼できる LAN 内でのみ試すこと(認証なし)。

1. `.\launchers\start-oscdesk-verify.ps1 -Mock -Reset` で起動する(`full-example` を `stage` として採用)。
2. ブラウザで UI を開く。**期待**: 画面上部に「定義: 採用済み — stage (6 件, rev 1)」が出て、最初の画面の部品(スライダー・スイッチ・選択・数値入力・GO ボタン)が縦一列に並ぶ。各部品の初期表示は定義の `default`。
3. スライダーを動かす。**期待**: mock-unity がその値を受け取る。UI を 2 つ開くと、もう一方のスライダーも `desired` で追従する。
4. GO(`trigger`)ボタンを押す。**期待**: 押した瞬間に定義の `value` が 1 回だけ届く(離しても何も送られない)。`standalone: false` のボタンは無効表示で、押しても何も送られない。
5. WebSocket クライアントから `surfaceSave`(`name` を `stage`、ラベルなどを変えた定義)を送る。**期待**: UI が画面を作り直し、操作済みの値は保持値のまま残る。同じ内容の再保存では操作中の欄が壊れない。
6. 数値入力欄に範囲外の値を打って Enter / フォーカス移動する。**期待**: 送信されず、赤字のエラーが出て、欄は直近の値へ戻る。
7. 不正な定義(未知キーを足す)を `surfaceSave` で送る。**期待**: UI に「定義を採用できません」の通知が出て、画面は直前のまま。
8. ブリッジを再起動する。**期待**: UI が再接続し、`surfaceRequest` の応答で画面と値が復元される(再起動前に操作した値はブリッジが保持していないため `default` に戻る)。

## HID-163: UI の画面層(行・列・グループ・タブ・幅)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(Python の `test_layout.py` / `test_surface_model.py`)。実際の折り返しは自動テストでは見えないため、ブラウザで確認する。信頼できる LAN 内でのみ試すこと(認証なし)。

1. HID-193 の手順 1 と同様に起動し、`surfaces/stage.json` を、行(`width` 8 と 4 の control)、`collapsed: true` のグループ、2 つ以上のタブを持つ `tabs`、`width: "auto"` の control を含む定義に差し替える。
2. PC 幅のブラウザで UI を開く。**期待**: 行の子が 8:4 の比で横に並ぶ。`collapsed: true` のグループは閉じて始まり、開くと中の部品が出る。タブを切り替えると中身が変わる。
3. ブラウザ幅を 360px 前後まで狭める(開発者ツールのスマホ表示)。**期待**: 横スクロールが出ず、行の子が折り返して縦に並ぶ。
4. 定義に画面を 2 つ足して `surfaceSave` で送る。**期待**: 最上位にタブが出て、画面を切り替えられる。
5. 数値入力欄に入力中のまま、同じ内容の `surfaceSave` を送る。**期待**: 画面は作り直されず、入力中の値が残る。内容を変えて送ると画面が作り直される。


## HID-165: 定義のブラウザ編集(編集モード)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(Python の `test_surface_editor.py` / `test_editor_page.py` / `test_surface_link.py`)。実ブラウザでの操作感とファイルのダウンロード・アップロードは自動テストでは見えないため、次の手順で確認する。**認証が無いため信頼できる LAN 内でのみ試すこと。**

1. HID-193 の手順 1 と同様にブリッジと UI を起動し、ブラウザで UI を開く。**期待**: 画面上部に「編集モード」スイッチがあり、オフの間は保存・読み込み・配置変更の操作が出ない。
2. 「編集モード」をオンにする。**期待**: 作業コピーの木(画面・部品・パラメータ一覧)と、保存済み・保存名・保存・ダウンロード・アップロードが出る。
3. 部品の「↑ / ↓」で順序を変え、「グループ化」で包み、「閉じて開始」を入れ、幅を選び、隣の部品との「横並び」を押す。**期待**: 木の表示が変わる(保存するまで本番の画面は変わらない)。
4. 「パラメータを追加」で新しい id・アドレス・型を入力して OK する。**期待**: 一覧に増え、「未配置のパラメータ」に出て「置く」で配置できる。範囲を逆(最小 > 最大)にして OK する。**期待**: 赤い通知が出て作業コピーは変わらない。
5. 保存名(例 `stage-b`)を入れて「保存」を押す。**期待**: 本番の画面が新しい配置に作り直され、保存済みの一覧に `stage-b` が増える(`surfaces/stage-b.json` ができる)。不正な保存名(`../x` など)では送信されず通知が出る。
6. 別のブラウザ(別端末)でも UI を開いておき、手順 5 を行う。**期待**: 保存後に他方の画面も作り直される。編集モードで未編集の端末は作業コピーが追従する。
7. 編集モードで変更を入れた(未保存の)端末がある状態で、他方の端末から保存する。**期待**: 変更中の端末に警告が出て作業コピーは保たれ、その端末で「保存」すると上書きの確認が出る。
8. 「ダウンロード」を押す。**期待**: 作業コピーの JSON がダウンロードされる。それを編集して「アップロード」する。**期待**: 作業コピーに読み込まれ(保存するまで採用されない)、不正な JSON では通知が出て作業コピーは変わらない。
9. 保存済みから別の定義を選んで「読み込み」を押す。**期待**: 本番の画面がその定義に切り替わる。未保存の変更があるまま編集モードをオフにする。**期待**: 破棄の確認が出る。

## HID-166: アクション(まとめ送りボタン)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(Python の `test_actions.py`、`tests/e2e/action-batch.e2e.test.ts`、両言語の定義見本)。**認証が無いため信頼できる LAN 内でのみ試すこと。**

1. `.\launchers\start-oscdesk-verify.ps1 -Sample action-sequence -Mock` で起動する(スロットは Unity が応答する実機または受信ログを見られる受信側で確認する)。**期待**: 画面に Slot 1・Slot 2・Mode のスライダー/選択と「Apply all」ボタンが出る(ボタンには定義のラベルだけを出し、件数は付け足さない。D-069)。

2. Slot 1 を動かす。**期待**: Unity には何も送られない(`standalone: false`)。他の端末で UI を開き直しても、この値は共有されない。
3. 「Apply all」を押す。**期待**: `/slot/01` `/slot/02` `/slot/mode` `/cue/apply` が 1 つの bundle で定義順に届く。エコーが揃うと「送信しました(4 件を確認)」が出る。
4. Slot 2 を一度も動かさず(`default` が無い定義に変えて)押す。**期待**: 値が未設定の項目は送られず、警告が出る。
5. エコーを返さない状態(Unity を止める、または宛先を誤る)で押す。**期待**: 約 2 秒後に未達の件数とアドレスの error 通知が出る。再送はされない。
6. ブリッジを止めて押す。**期待**: 「接続していないため送れませんでした」の通知。

## HID-195: Unity 側のマニフェスト機構の撤去

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests`。CI の `Unity CI`)と `corepack pnpm test`。信頼できる LAN 内でのみ試すこと(認証なし)。

1. `oscdesk-unity` を Unity 6000.0.36f1 で開く。**期待**: コンパイルエラーが無く、`Assets/` に `OscSurfaceBridge/` が無い。Missing Script の警告も出ない。
2. Test Runner の EditMode で Run All する。**期待**: `OscDesk.Receiver.Tests` だけが表示され、全件緑。
3. 「HID-164」の手順 1・4 で `OscReceiver` をブリッジと UI につなぐ。**期待**: Unity から `/sys/manifest` が送られず(診断 NDJSON に記録が無い)、ping/pong とエコーで接続中・値の確定が従来どおり動く。


## HID-205: Unity の一覧の宛先ごとの保持と和集合の配信(ブリッジ)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`runtime-options.test.ts` / `surface-core.test.ts` / mock-unity の `responder.test.ts` / `tests/e2e/runtime-options.e2e.test.ts` / 両言語のワイヤ見本)。**認証が無いため信頼できる LAN 内でのみ試すこと。** UI の選択欄にはまだ出ない(HID-206)ので、WebSocket クライアントとブリッジの標準出力で確かめる。

1. 見本 `options-from-shared-address` を `segments` として採用し、違う一覧を返す mock-unity を 2 台(主系と副系 `backup`)立てて起動する。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample options-from-shared-address -Name segments -Mock -Secondary `
     -OptionsReply '/mb/segments/get|/mb/segments|Intro|Song A' -SecondaryOptionsReply '/mb/segments/get|/mb/segments|Song A|Song B'
   ```

2. **期待**: 2 台が接続中になった時点で、ブリッジの標準出力に `Requesting 1 option list(s) from Unity "unity" (Unity first reachable).` と同じ行の `"backup"` 版が出る。
3. WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)で `{"v":1,"type":"surfaceRequest"}` を送る。**期待**: `desired` の後に `runtimeOptions` が届き、`lists[0].targets` が `unity: ["Intro","Song A"]`・`backup: ["Song A","Song B"]`、`choices` が両パラメータとも `["(none)","Intro","Song A","Song B"]` になる。`/mb/segments` と `/mb/segments/get` の `osc.message` フレームは届かない。
4. `{"v":1,"type":"osc.message","address":"/member/1/segment","args":[{"type":"s","value":"Song B"}]}` を送る。**期待**: 副系にしか無い名前でも `desired`(`full: false`)に入り、両方の mock-unity が受け取る。
5. 副系の mock-unity を止める。**期待**: `link` で `backup` が `lost` になっても、`runtimeOptions` は送り直されず、手順 3 の `surfaceRequest` を送り直しても `backup` の一覧が残っている。
6. 副系を別の一覧(例: `'/mb/segments/get|/mb/segments|Song C'`)で起動し直す。**期待**: `Requesting ... "backup" (Unity recovered).` が出て主系には出ず、`runtimeOptions` の `pending` に `backup` の `added: ["Song C"]`・`removed: ["Song A","Song B"]` が載る(HID-327 以降。`lists`・`choices` はまだ変わらない)。`{"v":1,"type":"runtimeOptionsApply"}` を送ると、`runtimeOptions` の `backup` が `["Song C"]` に置き換わる。`choices` は `["(none)","Intro","Song A","Song C"]` になり、手順 4 の `Song B` は保持値に残る(`surfaceRequest` の `desired` で確認。主系を再起動すると `Song B` が再送される)。
7. `{"v":1,"type":"runtimeOptionsRefresh"}` を送る。**期待**: `Requesting ... (requested by UI).` が両方の宛先について出る。一覧が変わらなければ `runtimeOptions` は届かない。
8. 定義から `optionsFrom` を外して保存する(`surfaceSave`)。**期待**: `runtimeOptions` が `lists: []`・`choices: []` で届き、以後ブリッジは一覧の要求を送らない(`/mb/segments` に届くものは通常のエコーとして扱われる)。

## HID-206: Unity の一覧を UI の選択欄に重ねる

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`test_runtime_options.py` / `test_surface_model.py` / 両言語のワイヤ見本)。**認証が無いため信頼できる LAN 内でのみ試すこと。** 準備は「HID-205」の手順 1 と同じコマンドで起動する(mock-unity を 2 台、`segments` 定義、副系の設定)。

1. ブラウザで UI を開く。**期待**: 「セグメント」欄(`optionsFrom` を持つ欄)の候補が `(none)` / `Intro` / `Song A` / `Song B` になり、状態カードの下に「一覧を更新」ボタンが出る。`optionsFrom` を持たない定義を読み込むとボタンは出ない。
2. 「セグメント」欄で `Song B`(副系にしか無い名前)を選ぶ。**期待**: 両方の mock-unity が受け取り、欄は `Song B` のまま。
3. 副系を別の一覧(`Song C` だけ)で起動し直し、「一覧を更新」を押す。**期待**: 「Unity に一覧を要求しました」の通知が出る。HID-327 以降は「新しい一覧があります」が出るので「反映」を押す。画面を作り直さずに候補が `(none)` / `Intro` / `Song A` / `Song C` に変わる。欄は消えずに `Song B(一覧に無い)` と表示され、OSC は送られない。
4. 手順 3 のあと、ブラウザをもう 1 つ開く。**期待**: 新しいページでも同じ候補と `Song B(一覧に無い)` が出る。
5. 副系を `Song B` を含む一覧で再起動して「一覧を更新」を押す(HID-327 以降は続けて「反映」を押す)。**期待**: 候補に `Song B` が戻り、欄の表示が `Song B(一覧に無い)` から `Song B`(通常の選択表示)に戻る。
6. 欄を操作している最中(メニューを開いた状態)に別の端末で「一覧を更新」を押す。**期待**: 選んだ値は失われず、選択後に通常どおり 1 回だけ送信される。
7. ブリッジを止めて「一覧を更新」を押す。**期待**: 「ブリッジに接続していないため要求できませんでした」の通知が出る。

## HID-207: OscReceiver から Unity の一覧が届く

> (D-175 で撤去した機能。手順は記録として残す。受け口が一覧を返す仕組みは残っていても、ブリッジは一覧を要求せず、届いても使わない)

自動テスト: CI の `Unity CI`(`OscDesk.Receiver.Tests`。`OscStringList` の見積りと上限、`optionsFrom.request` の取り込みと A5)。**認証が無いため信頼できる LAN 内でのみ試すこと。** 実 Unity(`oscdesk-unity`)で行う。

1. 定義の `parameters` に `optionsFrom: { "address": "/mb/segments", "request": "/mb/segments/get" }` を持つ `s` の state を 1 つ置き、`OscReceiver` の「定義ファイル」に設定する。インスペクタに「定義にあるアドレスに対応する行がありません: /mb/segments/get」(A5)が出て、`/mb/segments` については出ない。**期待**: 「定義にあって行が無いアドレスの行を追加」で `/mb/segments/get` が Trigger の行として足される。
2. その Trigger 行に、`GetComponent<OscReceiver>().SendStrings("/mb/segments", new[] { "(none)", "Intro", "Song A" })` を呼ぶ自前の public 関数を登録する。Play してブリッジと UI を `launchers/start-oscdesk.ps1` で起動する。**期待**: UI の選択欄の候補が `(none)` / `Intro` / `Song A` になる(ブリッジの `runtimeOptions`)。
3. UI の「一覧を更新」を押す。**期待**: Unity の関数が 1 回呼ばれ、候補は変わらない。関数の中身を `Song B` を足す形に変えて Play し直し、同様に押すと候補に `Song B` が加わる(HID-327 以降は「新しい一覧があります」の「反映」を押してから加わる)。
4. 構成変更の自発送信として、Play 中に同じ関数を直接呼ぶ(例: ボタンから)。**期待**: 要求なしで UI の候補が更新される(HID-327 以降は、変わった一覧が「新しい一覧があります」に出て、「反映」で更新される)。
5. 61,000 バイトを超える一覧(例: 20,000 件)を `SendStrings` に渡す。**期待**: false が返り、Console に「一覧を送りませんでした … 大きすぎます」が出る。UI の候補は変わらない。

## HID-211: 保持値のブリッジ再起動をまたいだ復元(ブリッジ)

> (D-175 で撤去した機能。手順は記録として残す。パッドの保持値のブリッジ再起動をまたいだ復元は HID-487 の手順 8)

自動テスト: `corepack pnpm test`(`desired-values.test.ts` / `desired-values-file.test.ts` / `surface-core.test.ts` / `config.test.ts` / `tests/e2e/desired-values-persistence.e2e.test.ts`)。**認証が無いため信頼できる LAN 内でのみ試すこと。** 保存ファイルの中身も、認証の無い UI の操作で書き換わる。

1. 前回の `surfaces/.values/stage.values.json` があれば消し、`.\launchers\start-oscdesk-verify.ps1 -Mock -Reset` で起動する(`full-example` は `trigger` と、`default` を持つ `state` を含む)。以降の「起動し直す」は `-Reset` を付けずに同じコマンドで行う(手順 4 で変えた `stage.json` を残すため)。**期待**: 1 秒以内に `surfaces/.values/stage.values.json` ができ、`format: "oscdesk-desired-values"`・`version: 2`(HID-215 で 1 から上げた。`records` は空)・`surface: "stage"` と `state` の既定値が入っている(`trigger` は入らない)。
2. UI で `state` の値を動かす(スライダーをドラッグし続ける等)。**期待**: 操作をやめてから 1 秒以内にファイルの `values` が最後の値になる。ドラッグ中の書き込みは 0.5 秒に 1 回程度に間引かれ、フォルダに `*.tmp` が残らない。
3. 操作から 1 秒以上待ってブリッジを止め(ランチャーのウィンドウを閉じる等)、起動し直す。**期待**: 標準出力に `Restored N of N saved desired value(s) for surface "stage".` が出る。UI の表示値は手順 2 の値のままで、mock-unity(実機なら Unity)には初回の到達で手順 2 の値が送られる(`Resending ... (Unity first reachable)`)。`trigger` は送られない。
4. ブリッジを止め、`surfaces/stage.json` の `state` のパラメータの 1 つの `id` を変える(または保存値が外れるように `range` を狭める)。起動し直す。**期待**: そのパラメータだけが定義の `default` で始まり、他は手順 2 の値が戻る(`Restored N-1 of N ...`)。
5. ブリッジを止め、`surfaces/.values/stage.values.json` を `{` だけにして起動する。**期待**: `(WARN, BRIDGE) Desired values for surface "stage" not restored (starting from defaults): ...` が 1 行出て、起動は続き、全パラメータが `default` から始まる。壊れたファイルは起動時の採用の直後に既定値の内容で書き直される。
6. 稼働中に UI の編集モードで別の定義(例 `stage-b`)を読み込む。**期待**: 値は従来どおりメモリ上の値が引き継がれ(D-045。ファイルからは読まない)、`surfaces/.values/stage-b.values.json` ができる。`stage.values.json` は切り替え前の値のまま残る。

## HID-209: OscReceiver の受信観測(最終受信時刻と途絶/再開イベント)

1. `OscReceiver` の `Silence Timeout Seconds` を 3 にし、`onLinkLost` / `onLinkResumed` に `Debug.Log` を呼ぶ関数を登録して Play Mode にする。
2. ブリッジを起動して接続する。`/sys/ping` が届く間はどちらのログも出ないこと。
3. ブリッジを停止して 3 秒以上待つと `onLinkLost` が 1 回だけ呼ばれること。
4. ブリッジを再起動すると `onLinkResumed` が 1 回だけ呼ばれること。
5. 自動テスト(`OscLinkMonitorTests`)は CI の `Unity CI` で実行される。

## HID-214: レコード型パラメータの定義の受理/拒否

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-definition.test.ts` / `surface-record.test.ts` / `test_surface_definition.py` / 両言語のワイヤ見本。`protocol/surface-definition-samples.json` のレコード関連 77 件を TS と Python が同じ判定にする)。**認証が無いため信頼できる LAN 内でのみ試すこと。** 保持値と UI のレコード表は HID-215 / HID-216 で扱うので、ここではブリッジの HTTP で定義の検証だけを確かめる(UI はまだ record ノードを描画できない)。

1. 見本から定義を取り出す(不正な見本も取り出せる)。

   ```powershell
   foreach ($n in 'records-basic', 'record-state-field-without-default', 'action-node-row-scope') { node scripts/verify-surface.mjs export $n "logs/verify/$n.json" }
   ```

2. ブリッジを起動し(`launchers\start-oscdesk-debug.bat` 等)、`curl.exe -X PUT --data-binary "@logs/verify/records-basic.json" "http://127.0.0.1:7080/surfaces/members.json?activate=0"` を送る。**期待**: 200 で保存され、`surfaces/members.json` ができる。
3. `record-state-field-without-default.json` と `action-node-row-scope.json` を同様に PUT する。**期待**: どちらも 422 で、本文に `state record field requires default` / `row-scoped action must be placed in rowActions` が含まれ、ファイルは保存されない。
4. `surfaces/members.json` を消す(手順 1 の JSON は追跡対象外の `logs/verify/` にあるので残してよい)。

## HID-210 / HID-217: OscReceiver の名前空間・レコードの行

> (一部は D-175・D-184 で撤去した: 定義のレコードと、Unity の一覧から行を作る手順。手順 2・3 の「定義ファイル」・A5・A6・「Record の行のフィールド id を定義に合わせる」は D-184 でパッケージから撤去した。名前空間の移動の手順は今も使える)

受信の観測(HID-209)は上の節を参照(D-060)。

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests`。CI の `Unity CI` で全件実行。`OscRecord` の取り出し、Record の行の振り分けと拒否、`records` の取り込み、A5・A6)。UI / ブリッジ側の `corepack pnpm test` の対象外。**認証が無いため信頼できる LAN 内でのみ試すこと。** 実 Unity(`oscdesk-unity`、6000.0.36f1)で行う。ブリッジ・UI がレコードに対応する前でも、WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)から `osc.message` フレームで同じメッセージを送れば確かめられる。

1. 「HID-164」の手順 1 で `OscReceiver` を置いた既存のシーンを開く。**期待**: Missing Script にならず、対応表と登録した関数が残っている。Add Component の検索で `OscReceiver` を探すと 1 つだけ出る。自前のスクリプトから `OscReceiver` を参照している場合は `using OscDesk.Receiver;` が無いとコンパイルエラーになる(破壊的変更)。
2. 定義に `records` を足す(`member` = `/vp/member`、`state`、フィールド `active`(bool)・`slot`(i)・`ip`(s)・`segment`(s)、`keysFrom: { "address": "/vp/members/list", "request": "/vp/members/request" }`)。`OscReceiver` の「定義ファイル」に設定する。**期待**: インスペクタに `/vp/member` と `/vp/members/request` の A5 が出て、`/vp/members/list` については出ない。「定義にあって行が無いアドレスの行を追加」で `/vp/member` が Record の行(`Record Fields` = `active` `slot` `ip` `segment`)、`/vp/members/request` が Trigger の行として増える。
3. `/vp/member` の行の `Record Fields` から `segment` を消す。**期待**: A6(フィールド id が定義と違う)が出る。「Record の行のフィールド id を定義に合わせる」を押すと元の 4 つに戻り、A6 が消える。登録した関数は残る。
4. `UNITY_PROTOCOL.md` §5 の例の `MemberHost` を置き、`OnMember` を `/vp/member` の行に **Dynamic OscRecord** で、`OnMembersRequested` を `/vp/members/request` の行に登録して Play する。`{"v":1,"type":"osc.message","address":"/vp/member","args":[{"type":"s","value":"メンバーA"},{"type":"i","value":1},{"type":"i","value":3},{"type":"s","value":"192.168.0.21"},{"type":"s","value":"(none)"}]}` を送る。**期待**: Console に `メンバーA active=True slot=3 ip=192.168.0.21` が出る。WebSocket クライアントに同じアドレス・同じ引数のエコー(`osc.message` フレーム)が届く。
5. 先頭をキーでなくした `{"v":1,"type":"osc.message","address":"/vp/member","args":[{"type":"i","value":1}]}` と、フィールドが 2 つしか無いメッセージを送る。**期待**: `OnMember` は呼ばれず、Console に `record mismatch for /vp/member (record): 先頭の引数がキーの s ではありません(Int32)` / `フィールドの数が行の設定と違います(受信 2 個、設定 4 個)` が出る。どちらもエコーは届く。
6. `{"v":1,"type":"osc.message","address":"/vp/members/request","args":[]}` を送る(ブリッジがレコードに対応した後は、UI の「一覧を更新」や Unity の初回到達で送られる)。**期待**: `OnMembersRequested` が呼ばれ、ブリッジへ `/vp/members/list` に `s` 2 個の一覧が届く(debug 起動なら NDJSON で確認できる)。

## HID-215: レコードのキーごとの保持値・行の生成・再送・保存(ブリッジ)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`runtime-options.test.ts` / `desired-values.test.ts` / `desired-values-file.test.ts` / `surface-core.test.ts` / `tests/e2e/record-values.e2e.test.ts` / `tests/e2e/desired-values-persistence.e2e.test.ts`)。**認証が無いため信頼できる LAN 内でのみ試すこと。** UI のレコード表はまだ無い(HID-216)ので、WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)とブリッジの標準出力、mock-unity で確かめる。

1. 前回の `surfaces/.values/members.values.json` があれば消し、見本 `records-basic` を `members` として採用し、キーの一覧を返す mock-unity と一緒に起動する(`--options-reply` は optionsFrom と同じ仕組みで keysFrom にも使える)。以降の「起動し直す」は `-Reset` を付けずに同じコマンドで行う。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample records-basic -Name members -Reset -Mock -OptionsReply '/vp/members/request|/vp/members/list|Alpha|Bravo'
   ```

2. **期待**: 初回の到達で、ブリッジの標準出力に `Requesting 2 option list(s) from Unity "unity" (Unity first reachable).` に続いて `Sending 2 new record row(s) to Unity "unity".` が出て、mock-unity が `/vp/member` を `Alpha` と `Bravo` の 2 メッセージ(`s:キー i:0 i:1 s:"" s:"(none)"`)で受ける。
3. WebSocket クライアントで `{"v":1,"type":"surfaceRequest"}` を送る。**期待**: `desired`(`full: true`)の `values` に `/mix/master` と、`/vp/member` が `Alpha` / `Bravo` の 2 エントリ(`args` の先頭がキー)で並ぶ。続く `runtimeOptions` に `keys: [{"record":"member","keys":["Alpha","Bravo"]},{"record":"memberUpdate","keys":["Alpha","Bravo"]}]` と `fieldChoices: [{"record":"member","field":"segment","options":["(none)"]}]` があり、`lists` に `/vp/members/list` が含まれる。`/vp/members/list` と `/vp/members/request` の `osc.message` フレームは届かない。
4. `{"v":1,"type":"osc.message","address":"/vp/member","args":[{"type":"s","value":"Bravo"},{"type":"i","value":1},{"type":"i","value":7},{"type":"s","value":"10.0.0.5"},{"type":"s","value":"Song X"}]}` を送る。**期待**: `desired`(`full: false`)に `Bravo` の 1 エントリだけが届く(`Song X` は静的な `options` に無いが `optionsFrom` を持つので保持される)。`slot` を 99 にした同じ形を送ると、mock-unity には届くが `desired` は届かない(値域外は保持しない)。
5. `{"v":1,"type":"resend"}` を送る。**期待**: `Resending 3 desired value(s) ...` が出て、mock-unity が `/mix/master` と `/vp/member` をキーごとに 1 メッセージずつ(計 3 個)受ける。`/vp/member/update` は送られない。
6. mock-unity を止め、一覧から `Bravo` を外し `Charlie` を足して起動し直す(`'/vp/members/request|/vp/members/list|Alpha|Charlie'`)。**期待**: 回復の再送で `Alpha` と `Bravo`(一覧から消えても行は残る)が送られ、続く一覧の受信で `Charlie` の行だけが新しく作られて送られる。`desired`(`full: false`)は `Charlie` の 1 エントリ。
7. 1 秒以上待って `surfaces/.values/members.values.json` を開く。**期待**: `version: 2` で、`records` に `member` の行が `Alpha` / `Bravo` / `Charlie` の 3 件、各行の `fields` が `id`・`type`・`arg` で並ぶ(`memberUpdate` は無い)。
8. ブリッジを止めて起動し直す。**期待**: `Restored 4 of 4 saved desired value(s) for surface "members".` が出て、手順 3 の `surfaceRequest` の `desired` に手順 4 の `Bravo` の値が戻っている(一覧に無い `Bravo` も戻る)。初回の到達で 4 個がキーごとに送り直される。
9. ブリッジを止め、`surfaces/members.json` の `slot` の `range` を `[1, 4]` に狭めて起動し直す。**期待**: `Bravo` の行は `slot` だけが `default`(1)に戻り、他のフィールド(`active`・`ip`・`segment`)は保存値のまま。
10. `version: 1` の古いファイル(`records` 欄の無い HID-211 の形式)を置いて起動する。**期待**: 警告は出ずにパラメータの値が戻り、次の保存で `version: 2` に書き直される。

## HID-216: UI のレコード表(行 = キー)と行・全行のアクション

> (D-175 で撤去した機能。手順は記録として残す。パッドの表の行と全行のアクションは HID-489 の手順 4・7)

自動テスト: `corepack pnpm test`(`test_records.py`。モデルの畳み込み・行の順と印・行単位の送信と間引き・エコーの振り分け・row / all アクションの展開と上限・編集モードでの保持・NiceGUI の表の要素生成)。**認証が無いため信頼できる LAN 内でのみ試すこと。** ブリッジ側のキーの一覧の配信(`runtimeOptions.keys` / `fieldChoices`)とレコードの保持値は HID-215 で入る。HID-215 が入る前のブリッジでは、手順 2 で表の見出しと「行がありません(Unity のキーの一覧待ち)」が出るところまでを確かめる。

1. 前回の `surfaces/.values/members.values.json` があれば消し、見本 `records-basic` を `members` として採用し、キーの一覧とセグメントの一覧を返す mock-unity と一緒に起動する(既存の `--options-reply` をキーの一覧にもそのまま使う)。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample records-basic -Name members -Reset -Mock `
     -OptionsReply '/vp/members/request|/vp/members/list|メンバーA|メンバーB', '/vp/segments/request|/vp/segments/list|Intro|Song A'
   ```

2. ブラウザで UI を開く。**期待**: 「メンバー」の表が出て、見出しが「メンバー名」「Active」「Slot」「Seg」。行は `メンバーA` → `メンバーB` の順で、値は定義の `default`(Active off、Slot 1、Seg `(none)`)。各行の末尾に「Update」、表の下に「UPDATE ALL」「ALL ACTIVE」(定義のラベルのまま。「(全行)」は付かない。D-069)、状態カードの下に「一覧を更新」が出る。Seg の候補は `(none)` / `Intro` / `Song A`。
3. `メンバーA` の Active をオンにする。**期待**: mock-unity が `/vp/member s:"メンバーA" i:1 i:1 s:"" s:"(none)"` を 1 メッセージで受け取る(行の全フィールド。debug 起動なら NDJSON で確認できる)。表は作り直されず、他の行の値も変わらない。Slot のスライダーをドラッグすると、送信は間引かれ、離した時点の値が最後に必ず送られる。
4. `メンバーB` の行の「Update」を押す。**期待**: `osc.batch` 1 個で `/vp/member s:"メンバーB" …` → `/vp/member/update s:"メンバーB"` の順に届き、エコーが揃うと「「Update」を送信しました(2 件を確認)」が出る。
5. 「ALL ACTIVE」を押す。**期待**: 全行の `/vp/member` が表示順に Active=1 で 1 個の bundle で届き、表の Active が全行オンになる。「UPDATE ALL」は行ごとに `/vp/member` → `/vp/member/update` の順になる。
6. mock-unity を `メンバーB` を含まない一覧(`'/vp/members/request|/vp/members/list|メンバーA'`)で起動し直し、「一覧を更新」を押す。**期待**: 画面を作り直さずに `メンバーB` の行が末尾へ移り、キーの下に「(一覧に無い)」が出る。値は保持値のまま残る。操作中(入力欄にフォーカスがある等)の欄は壊れない。
7. mock-unity を新しい名前を含む一覧(`'…|メンバーA|メンバーB|メンバーC'`)で起動し直し、「一覧を更新」を押す。**期待**: `メンバーC` の行が `default` の値で増え、`メンバーB` の印が消えて一覧の順に戻る。
8. 編集モードに切り替え、レコード表を上下に動かして保存する。**期待**: 「レコード表: メンバー (member)」と「レコード(編集は JSON で行います)」の一覧が出る。保存した定義(ダウンロードで確認)に `records` と `scope` 付きのアクションがそのまま残る。
9. 不要なら `surfaces/members.json` と `surfaces/.values/members.values.json` を消す(config は書き換えていないので戻すものは無い)。

## HID-253: レコード表の列のアクション(列の直下のフッター行)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-definition.test.ts` と `test_surface_definition.py` の見本 `records-column-action*` の受理/拒否と報告文言の一致、`test_records.py` の列への畳み込み・フッター行の生成と押下の展開)。**認証が無いため信頼できる LAN 内でのみ試すこと。**

1. 前回の `surfaces/.values/members.values.json` があれば消し、見本 `records-column-actions`(`records-basic` の Active 列に「All Active」「All Inactive」を置き、表の外には「Update All」だけを置いたもの)を `members` として採用して起動する。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample records-column-actions -Name members -Reset -Mock `
     -OptionsReply '/vp/members/request|/vp/members/list|メンバーA|メンバーB', '/vp/segments/request|/vp/segments/list|Intro|Song A'
   ```

2. ブラウザで UI を開く。**期待**: 「メンバー」の表の枠内で、最後の行(`メンバーB`)の下にフッター行が 1 行あり、Active 列の直下に「All Active」「All Inactive」が各行のトグルと同じ幅・高さのカードに収まって並ぶ。キー・Slot・Seg・行のアクションの欄の直下は空。「Update All」は表の外(下)に出て、列のアクションとは別の位置にある。狭い画面では、フッター行も行と一緒に表の中だけで横スクロールする。
3. 「All Active」を押す。**期待**: 全行の `/vp/member` が表示順に Active=1 で 1 個の bundle で届き、表の Active が全行オンになる。「All Inactive」を押すと同様に全行が Active=0 になる。
4. mock-unity を `メンバーC` を足した一覧で起動し直し、「一覧を更新」を押す。**期待**: 行が増えてもフッター行は表の最後(`メンバーC` の下)に残り、「All Inactive」を押すと `メンバーC` も含めた全行へ届く。
5. `logs/verify/` に `records-column-action-row-scope` を書き出して PUT する(`node scripts/verify-surface.mjs export records-column-action-row-scope logs/verify/records-column-action-row-scope.json` の後に `curl.exe -X PUT --data-binary "@logs/verify/records-column-action-row-scope.json" "http://127.0.0.1:7080/surfaces/bad.json?activate=0"`)。**期待**: 422 で、本文に `column action must have scope all` が含まれ、ファイルは保存されない。
6. 不要なら `surfaces/members.json` と `surfaces/.values/members.values.json` を消す。

## HID-255: 編集モードのスイッチの当たり判定

> (D-175 で撤去した機能。手順は記録として残す)

> この節は撤去した NiceGUI 版の UI の記録(D-162)。SPA の確認は「HID-469」の節を見る。

自動テスト: `corepack pnpm test`(`test_editor_page.py`。スイッチがラベルを持たず、表示用のラベルが別要素で、行が横に伸びないこと)。**認証が無いため信頼できる LAN 内でのみ試すこと。**

1. `.\launchers\start-oscdesk-verify.ps1 -Mock` で起動し、ブラウザ(PC とスマホ幅の両方)で UI を開く。**期待**: 状態カードの下にトグルと「編集モード」の文字が並んで見える。
2. 「編集モード」の文字、およびその右側の空白(行の右端まで)を押す。**期待**: 編集モードに入らない(トグルはオフのまま、保存などの編集用の操作が出ない)。
3. トグル本体を押す。**期待**: 編集モードに入り、作業コピーの木と保存などの操作が出る。もう一度トグルを押すとオフに戻る。

## HID-254: レコード表の行の高さをそろえる

> (D-175 で撤去した機能。手順は記録として残す)

> この節は撤去した NiceGUI 版の UI の記録(D-162)。SPA の確認は「HID-469」の節を見る。

> 見た目は HID-280(D-072)で置き換えた。現行の確認は「HID-280」節で行う。以下は当時の手順として残す。

自動テスト: 当時は `test_records.py` の `test_record_row_cells_share_the_row_height`(行の stretch、入力欄・選択の dense、カードとボタンの伸長)。見た目の高さは自動テストでは測らないので、ブラウザで確かめる。**認証が無いため信頼できる LAN 内でのみ試すこと。**

1. HID-216 の手順 1 と同じく `records-basic` を `members` として mock-unity と一緒に起動する。続けて `surfaces/members.json` の `record` ノードの `columns` から `slot` を外し、`{ "field": "ip" }` を足して保存し、起動し直す(入力欄・選択・スイッチ・ボタンの並ぶ行にするため)。
2. ブラウザで UI を開く。**期待**: 各行で Active のスイッチのカード、IP の入力欄のカード、Seg の選択のカード、「Update」ボタンの矩形の上端と下端がそろう(既定の画面で高さ 72px 前後)。キーの名前は行の縦中央に出る。
3. `slot` の列を戻して起動し直す。**期待**: スライダーを含む行では、すべての欄とボタンがスライダーのカードの高さにそろう(行の中では揃い、スイッチの高さより高くなる。D-070 の既知の限界)。
4. 確認後、`surfaces/members.json` を見本に戻す(`-Reset` で作り直すか、ファイルを消す)。

## HID-256 / HID-257: 送信 OSC のログと通知の履歴

自動テスト: `corepack pnpm test`(`sent-log.test.ts`。記録の間引き・まとめ送りの印・件数上限・既存分の分割と `full`・引数の切り詰め・surface-core が渡す送信契機(ping は渡さない)。`sent-log.e2e.test.ts`。実ブリッジで UI の送信とまとめ送りが `osc.sentLog` で全 UI へ届き、後から接続した UI に既存分が届く。`test_sent_log.py` / `test_notify_history.py`。フレームの検証・表示キャッシュ・通知の履歴・`ui.notify` の直接呼び出しが無いこと・ドロワーの表)。**認証が無いため信頼できる LAN 内でのみ試すこと。** 設計は `DESIGN.md` D-067。

1. 見本を採用して mock-unity と一緒に起動する。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Mock -Secondary
   ```

2. ブラウザで UI を開き、ヘッダーの「ログ」を押す。**期待**: 右からドロワーが開き、「送信ログ」が選ばれている。Unity が初めて到達した時点の再送(契機「再送」)が宛先 `unity` / `backup` ごとに並ぶ。`/sys/ping` は出ない。
3. スライダーを数秒ドラッグする。**期待**: 送信ログの先頭に契機「操作」・宛先 `unity, backup` の 1 行が出て、「回数」が増えていく(同じアドレスへの連続送信は 1 秒の窓で 1 行にまとまる)。表は 0.5 秒ごとに更新され、ドラッグ中も画面が重くならない。
4. アクション(まとめ送り)のボタンを押す。**期待**: 契機「まとめ送り」の行がバッチ内のメッセージ数だけ並び、「まとめ送り」の欄に `#<番号> 1/N`〜`N/N` が出る。
5. 別の端末(または別タブ)で同じ URL を開いて「ログ」を押す。**期待**: それまでの送信ログが同じ内容で出る(ブリッジが接続時に既存分を送る)。片方で操作すると、もう片方の送信ログにも 0.5 秒以内に出る。
6. 存在しない名前で保存する(編集モードで保存名に `../x` を入れて「保存」)など、トーストが出る操作をする。ドロワーの「通知履歴」に切り替える。**期待**: 時刻・種類(エラー・警告・情報など)・本文の行が新しい順に出る。トーストが消えた後も残る。別の端末の通知履歴には出ない(履歴はページごと)。「消去」で空になる。ページを再読み込みすると通知履歴は空になるが、送信ログは残る(ブリッジから届き直す)。
7. ブリッジを止めて起動し直す。**期待**: UI の再接続後、送信ログは起動し直した後の記録だけになる(古い記録は捨てられる)。送信ログはブリッジのメモリにだけあり、保存されない。完全な証跡が要るときは `-Diagnostics` で起動し、`logs/diagnostics/*.ndjson` の送信(out)を見る。

## HID-258: ランチャーの launchers/ への移動と起動時の自動 setup

1. リポジトリ直下を見る。**期待**: ランチャーは `start-oscdesk.bat` だけで、用途別ランチャー(`start-oscdesk-debug` / `-touchosc` / `-verify`)と `setup-oscdesk` は `launchers/` に、共通部品は `launchers/lib/` にある。
2. 環境が揃った状態で `.\launchers\start-oscdesk.ps1 -CheckOnly` を実行する。**期待**: 「環境の確認: 揃っています。」が出て終了コード 0。`launchers\start-oscdesk-debug.ps1` / `-touchosc.ps1` / `-verify.ps1` に `-CheckOnly` を付けても同じ(debug は使う config の絶対パスも出る)。直下の `start-oscdesk.bat -CheckOnly` も同じ表示になる。
3. `packages/shared/src/index.ts` の更新日時を新しくする(PowerShell で `(Get-Item packages\shared\src\index.ts).LastWriteTime = Get-Date`)。`-CheckOnly` を実行する。**期待**: 「ブリッジのビルド成果物がソースより古くなっています」「mock-unity のビルド成果物がソースより古くなっています」が出て終了コード 2。`-SkipSetup` を付けて起動すると、同じ理由のエラーで止まる。
4. そのまま `start-oscdesk.bat` をダブルクリックする。**期待**: 「setup を自動で実行します...」の後に setup の手順(D-162 からは依存の導入と全パッケージのビルドの 2 手順)が同じウィンドウに流れ、完了するとブリッジが起動して接続先 URL(SPA の `:7080/`)が出る。もう一度 `-CheckOnly` を実行すると揃っている。
5. (D-162 で撤去)UI の Python 仮想環境(`packages/nicegui-ui/.venv`)の作り直しを確かめる手順だった。いまのランチャーと setup は `.venv` を確かめも作りもしない(「HID-469」の手順 1)。
6. `launchers\setup-oscdesk.bat` を単体でダブルクリックする。**期待**: setup だけが走り、最後に「=== セットアップ完了 ===」が出てウィンドウが止まる(何度実行してもよい)。
7. `corepack pnpm test` を実行する。**期待**: `tests/guards/launcher-scripts.test.ts`(`.bat` が ASCII だけ・`.ps1` が UTF-8 BOM 付き・直下のランチャーは `start-oscdesk.bat` だけ・各 bat の呼び先の `.ps1` が存在する)を含めて緑。

## HID-280: レコード表の欄をカードで包まず低い 1 段にそろえる

> (D-175 で撤去した機能。手順は記録として残す)

> この節は撤去した NiceGUI 版の UI の記録(D-162)。SPA の確認は「HID-469」の節を見る。

自動テスト: `corepack pnpm test`(`test_records.py` の `test_record_row_cells_are_compact_and_unboxed`。カードが flat で影が無いこと、入力欄・選択・スイッチの dense、行の縦中央寄せと下罫線)。見た目の高さは自動テストでは測らないので、ブラウザで確かめる。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. HID-254 の手順 1 と同じく、`records-basic` を `members` として mock-unity と一緒に起動し、`record` ノードの `columns` の `slot` を `{ "field": "ip" }` に置き換えて起動し直す。
2. ブラウザで UI を開く。**期待**: Active のスイッチ・IP の入力欄・Seg の選択に枠(カード)が無く、行の下に薄い罫線が引かれている。行の高さは 40px 前後(HID-254 の 72px のおよそ半分)で、スイッチ・入力欄・選択・「Update」ボタンが行の縦中央にそろう。入力欄と選択には下線が残る。
3. 確認後、`surfaces/members.json` を見本に戻す(`-Reset` で作り直すか、ファイルを消す)。
## HID-281 / HID-282: 列の一括トグルと表の右の縦長ボタン

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-definition-samples.json` の `records-column-toggle-*` / `records-table-action-*` を TS と Python の両方で判定、`test_records.py` の一括トグルの表示と送信・縦長ボタンの配置と送信・編集モードでの保持)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 見本 `records-column-toggle-and-table-actions` を `members` として採用し、mock-unity と一緒に起動する。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample records-column-toggle-and-table-actions -Name members -Reset -Mock `
     -OptionsReply '/vp/members/request|/vp/members/list|メンバーA|メンバーB|メンバーC', '/vp/segments/request|/vp/segments/list|Intro|Song A'
   ```

2. ブラウザで UI を開く。**期待**: 「メンバー」の表の見出しの直下(行の並びの上。HID-286 で下から移した)の Active 列に「All Active」の文字と、その下にスイッチが 1 つある(ボタンは無い)。表の右側に、行の並びと同じ高さの縦長のボタン「Update All」(二重矢印のアイコンの下にラベル)がある。表の外に「UPDATE ALL」のボタンは無い。PC の画面幅では表が横スクロールせず、各行の「Update」まで見える。
3. 「All Active」のスイッチをオンにする。**期待**: 全行の Active がオンになり、スイッチもオンのまま。mock-unity が `/vp/member` を行の数だけ 1 bundle で受け取る(`/vp/member/update` は送られない)。
4. `メンバーB` の Active だけをオフにする。**期待**: 「All Active」のスイッチはオフの表示になり、下に「一部オン」が出る(D-094 より前は中間の不定の表示)。続けてスイッチを押す。**期待**: 全行がオンになる。もう一度押すと全行がオフになり、スイッチもオフになる。
5. 縦長の「Update All」を押す。**期待**: 行ごとに `/vp/member` → `/vp/member/update` の順で、全行分が 1 bundle で送られる。
6. ブラウザの幅をスマホ程度に狭める。**期待**: 表だけが横スクロールし、縦長のボタンは表の右に見えたまま。ページ全体には横スクロールが出ない。
7. 確認後、`surfaces/members.json` を見本に戻す(`-Reset` で作り直すか、ファイルを消す)。
## HID-283: 通常の画面でのレコードの行の追加・削除と、UI で管理するキー

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(見本 `records-ui-keys` と誤例 5 件を TS と Python の両方で判定、ワイヤの見本 `upstream-record-key-*`、`surface-core.test.ts` の D-075、`desired-values-file.test.ts` の `keyLists`、`tests/e2e/record-keys.e2e.test.ts`、`test_records.py` の追加・削除)。受け口は `oscdesk-unity` の EditMode(`OscReceiverCoreTests` の Strings の行と `"ui"` の Strings の行の提案)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 見本 `records-ui-keys` を `members` として採用し、mock-unity と一緒に起動する(前回の `surfaces/.values/members.values.json` があれば消す)。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample records-ui-keys -Name members -Reset -Mock `
     -OptionsReply '/vp/members/request|/vp/members/list|メンバーA|メンバーB', '/vp/segments/request|/vp/segments/list|Intro|Song A'
   ```

2. ブラウザで UI を開く。**期待**: 「メンバー」の表の各行のキーの左に × があり、表の下に「追加するメンバー名」の入力欄と「追加」がある。「MB」の表は「行がありません(下の欄から追加してください)」で、下に入力欄と「追加」、右に縦長の「MB Sync」がある。
3. MB の入力欄に `MB 1` と打って Enter、続けて `MB 2` を「追加」で足す。**期待**: `MB 1` → `MB 2` の順に行ができ、値は `default`(Active オン・Address `127.0.0.1`・Port `22000`)。mock-unity の受信ログに `/mb/keys` と各行の `/mb/values` が出る(HID-323 以降、`/mb/keys` は行の ID の並びで、`/mb/values` は `s:<ID> s:"MB 1" ...`。D-087)。同じ名前・空白だけの名前は足されず、理由がトーストで出る(右上の「ログ」の通知履歴にも残る)。
4. `MB 3`、`MB 4` を足す。**期待**: 4 行で「追加」と入力欄が押せなくなる(上限 4)。
5. `MB 1` の × を押し、メニューの「「MB 1」を削除」を押す。**期待**: `MB 1` の行が消え、「追加」が再び押せる。mock-unity に `MB 2`・`MB 3`・`MB 4` の行の ID の 3 つを並べた `/mb/keys` が届く。別のブラウザで開いている画面からも行が消える。
6. 「メンバー」の表で `ゲスト` を足す。**期待**: `ゲスト` の行が「(一覧に無い)」付きで足される。`メンバーA` の Active をオンにしてから × で削除する。**期待**: × のメニューに「Unity の一覧にある名前は、行が残り既定値に戻ります」が出る。削除すると `メンバーA` の行は残り、Active がオフ(既定値)に戻る。`ゲスト` を削除すると行ごと消える。
7. ランチャーのウィンドウを閉じ、手順 1 を `-Reset` なしで実行し直す。**期待**: MB の行が `MB 2` → `MB 3` → `MB 4` の順に戻り、mock-unity に一覧が行の値より先に届く。
8. 確認後、`surfaces/members.json` と `surfaces/.values/members.values.json` を消す(または `-Reset` で作り直す)。
## HID-286: 列の一括操作を行の上へ、キーの列を広く・スイッチの列を狭く

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`test_records.py` の `test_column_actions_sit_in_a_bulk_row_above_the_rows`・`test_key_column_is_wide_and_switch_columns_are_fixed_narrow`)。見た目の幅は自動テストでは測らないので、ブラウザで確かめる。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. HID-281 / HID-282 節の手順 1 と同じく、見本 `records-column-toggle-and-table-actions` を `members` として mock-unity と一緒に起動し、キーの一覧に `chkakamatteaias2` のような 16 文字程度の名前を入れる(`-OptionsReply '/vp/members/request|/vp/members/list|メンバーA|chkakamatteaias2'`)。
2. ブラウザで UI を開く。**期待**: 「All Active」の文字とスイッチが、表の見出しの直下・最初の行の上にある(行の並びの下には何も無い)。Active の列はスイッチの幅に詰まり、キーの列は広く、16 文字程度の名前が 1 段に収まる。PC の画面幅では表が横スクロールしない。
3. 確認後、`surfaces/members.json` を見本に戻す(`-Reset` で作り直すか、ファイルを消す)。

## HID-300: 一覧の近くの「Sync」で、その一覧だけを取り直す

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-core.test.ts` の Sync の送り分けと拒否、mock-unity の `responder.test.ts` の応答の順送り、`tests/e2e/runtime-options-sync.e2e.test.ts`、`test_runtime_options.py` / `test_records.py` の Sync のボタンと通知、両言語のワイヤ見本 `upstream-runtime-options-refresh-one-request`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 前回の `surfaces/.values/members.values.json` があれば消し、見本 `records-basic` を `members` として採用し、mock-unity と一緒に起動する。セグメントの一覧は同じ組を 2 つ書き、最初の要求には空、2 回目からは `Intro` / `Song A` を返させる(起動時に MB と未接続だった Unity を模す。D-077)。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample records-basic -Name members -Reset -Mock `
     -OptionsReply '/vp/members/request|/vp/members/list|メンバーA|メンバーB', '/vp/segments/request|/vp/segments/list', '/vp/segments/request|/vp/segments/list|Intro|Song A'
   ```

2. ブラウザで UI を開く。**期待**: 「メンバー」の表の見出しで、「メンバー名」と「Seg」の横にだけ「Sync」が出る(「Active」「Slot」には出ない。行の欄ごとにも出ない)。Seg の候補は `(none)` だけ。状態カードの下の「一覧を更新」も従来どおり出る。
3. 「Seg」の横の「Sync」を押す。**期待**: 「Unity に一覧を要求しました(/vp/segments/request)。一覧の中身が変わったときだけ候補が入れ替わります」の通知が出て(右上の「ログ」の通知履歴にも残る)、画面を作り直さずに Seg の候補が `(none)` / `Intro` / `Song A` になる。HID-327 以降は、通知が「…。一覧が変わっていれば「新しい一覧があります」に出ます」になり、最初の空の一覧が初報として反映済みなので、取り直した一覧は「新しい一覧があります」に出る。「反映」を押すと候補が替わる。ブリッジの出力に `Requesting 1 option list(s) from Unity "unity" (sync requested by UI: /vp/segments/request).` が出て、「ログ」の送信ログには `request` の `/vp/segments/request` だけが増える(`/vp/members/request` は増えない)。
4. もう一度「Seg」の「Sync」を押す。**期待**: 通知は同じで、一覧が変わらないので候補も画面も変わらない(エラーにはならない)。
5. 「メンバー名」の横の「Sync」を押す。**期待**: 送信ログに `/vp/members/request` だけが増える。一覧が変わらないので行は変わらない。
6. 「一覧を更新」を押す。**期待**: 従来どおり `Requesting 2 option list(s) ... (requested by UI).` が出て、両方の要求が送られる。
7. 見本 `options-from-shared-address` を `segments` として `-Mock -OptionsReply '/mb/segments/get|/mb/segments|Intro|Song A'` で起動し直す。**期待**: 通常の欄の select(セグメント)の横、同じカードの中に「Sync」が出て、押すと `/mb/segments/get` だけが送られる。
8. ブリッジを止めて「Sync」を押す。**期待**: 「ブリッジに接続していないため要求できませんでした」の通知が出る。
9. 確認後、`surfaces/members.json`・`surfaces/segments.json` と `surfaces/.values/` の該当ファイルを消す(または `-Reset` で作り直す)。

## HID-301: 宛先タブ(LAN の走査・送り先の選択・全てのデバイス)

> (一部は D-175 で撤去した: LAN の走査(「更新」・`destinationsScan`・`scanning` / `scannedAt`)と、逆引き・NetBIOS の名前・ARP の MAC。送り先の選択・全てのデバイスの手順は今も使える。一覧に並ぶのはこの PC・OSCQuery で見つけたターゲット・設定の宛先・選んだ端末だけで、「探し直す」は HID-491 の節)

自動テスト: `corepack pnpm test`(`lan-scan.test.ts` のサブネットの計算と ARP 表の読み取り、`destinations.test.ts` の選択・保存・走査の合流と時間上限、`destinations-file.test.ts`、`surface-core-targets.test.ts` の宛先の差し替えとブロードキャストの pong・ユニキャストの再送、`udp-transport.test.ts` の `setBroadcast`、`tests/e2e/destinations.e2e.test.ts` の mock-unity 2 台(127.0.0.2 / 127.0.0.3)での「チェックした端末だけに届く」「再走査で増減が出る」「ブリッジ再起動で選択が戻る」、`test_destinations.py`、ワイヤの見本 `*-destinations-*`)。ブロードキャストが実際に届くかはネットワークに依存するので、手で確かめる。**走査とブロードキャストは LAN の全端末に届く。認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 前回の選択 `surfaces/.values/.destinations.json` があれば消し、mock-unity と一緒に起動する(mock-unity はこの PC の 7090 で待ち受け、127.0.0.1 へ返す)。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Mock
   ```

2. ブラウザで UI を開き、右側の宛先パネル(D-086 より前は画面タブの後ろの「宛先」タブ)を見る。**期待**: 「走査中…」の後に「最終走査 hh:mm:ss」になり(3 秒前後)、この PC の LAN の IP(「この PC」)、`127.0.0.1`(「設定の宛先」、チェック済み)、LAN のほかの端末(MAC つき)が IP の順に並ぶ。先頭に「全てのデバイス(192.168.x.255)」がある。下に「設定ファイルの宛先を使っています」。
3. この PC の LAN の IP にチェックを付け、`127.0.0.1` のチェックを外す。**期待**: 「いま送っている宛先: 192.168.x.y:7090」「保存した選択を使っています」になり、数秒で上部の Unity のバッジが「接続中」になる。スライダーを動かすと mock-unity の受信ログに値が出て、右上の「ログ」の送信ログの宛先が `ip-192-168-x-y` になる。最後の 1 台のチェックを外そうとすると「送信先を 1 台以上選んでください」が出て、チェックが戻る。(この PC のネットワークの外のアドレスやブロードキャストアドレスを個別に選ばせない規則は、自動テストで確かめている。)
4. 「全てのデバイス」にチェックを付ける。**期待**: 個別の端末のチェックボックスがグレーアウトして押せなくなる(チェックの状態は残る)。「いま送っている宛先: 192.168.x.255:7090」になり、Unity のバッジが「接続中」のまま(または数秒で戻る)。スライダーを動かすと mock-unity の受信ログに値が出る(ブロードキャストがこの PC にも届く)。ブリッジの出力に `Resending ... (Unity first reachable at 127.0.0.1)` が出る。
5. ランチャーのウィンドウを閉じ、手順 1 のコマンドだけを実行し直す(`.destinations.json` は消さない)。**期待**: 「全てのデバイス」にチェックが付いたまま起動し、ブリッジの出力に `Restored destinations from "....destinations.json"` と `Unity targets: all-devices 192.168.x.255:7090 (primary)` が出る。
6. 「全てのデバイス」のチェックを外す。**期待**: 手順 3 の個別の選択(この PC の IP)に戻る。「設定ファイルの宛先に戻す」を押す。**期待**: `127.0.0.1` だけにチェックが戻り、「設定ファイルの宛先を使っています」になり、`surfaces/.values/.destinations.json` が消える。
7. 走査の増減: スマートフォンなどを同じ LAN につないでから「更新」を押す。**期待**: その端末の IP が一覧に増える。端末を LAN から外し、数分おいて「更新」を押す。**期待**: 一覧から消える(OS の ARP 表に古いエントリが残る間は残る。D-078 の既知の限界)。走査中は「更新」が押せない。
8. 任意(別の PC の Unity): 別の PC で `OscReceiver` を置いた Unity を動かし(`OscReceiver` の `Reply Host` はこの PC の LAN の IP)、その PC の IP だけを選ぶ。**期待**: その台が「接続中」になり、保持値が届き、エコーが UI に映る。「全てのデバイス」に切り替えても同じく届き、エコーが映る(受け口が `0.0.0.0` で待ち受けていること。`docs/UNITY_PROTOCOL.md` §4)。
9. 確認後、`surfaces/.values/.destinations.json` を消す(または手順 6 の「設定ファイルの宛先に戻す」)。

## HID-302: OSC パッド(自由にアドレスと引数を書いて撃つボタンの格子)

> (D-175 で撤去した機能。手順は記録として残す。版 1 の OSC パッドのフレーム(`osc.pad`・`osc.padRequest`・`osc.padEdit`)と画面。いまのパッド(版 2)は HID-489)

自動テスト: `corepack pnpm test`(`protocol/osc-pad-samples.json` を TS の `osc-pad.test.ts` と Python の `test_osc_pad.py` で判定、ワイヤの見本 `downstream-pad*`・`upstream-pad-*`、`pad-manager.test.ts`、`surface-core.test.ts` の D-080、`tests/e2e/osc-pad.e2e.test.ts`(保存 → ブリッジ再起動後も採用が残る、押下で mock-unity に指定のアドレスと引数が届く)、`test_osc_pad.py` の編集規則とタブの操作)。押した見た目・格子とInspector の配置・押下の手応えは自動テストでは測らないので、ブラウザ(PC とスマホ)で確かめる。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. mock-unity と一緒に起動する(定義はどれでもよい。パッドは定義とは別に採用される)。前回の `surfaces/pads/` があれば消しておく。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample records-ui-keys -Name members -Reset -Mock
   ```

2. ブラウザで UI を開き、定義の画面タブの後ろの「OSC パッド」タブを開く。**期待**: 「パッドを編集」のスイッチ(文字は押せない)と「パッド: 未選択」、「パッドがありません。…」が出る。
3. 「パッドを編集」をオンにする。**期待**: 4 × 4 の空きマス(+)と、右に灰色の Inspector、上に「保存済み」「切り替え」「保存名」「保存」「新規」が出る。(行数・列数は HID-322 / D-084 でスイッチの下の「格子」へ移した。)
4. 左上の + を押す。**期待**: ボタン `b1` ができて黄色の枠で選ばれ、Inspector に「ボタン (b1)」「OSC」の見出しが出る。次を編集する。
   - ラベルを `Fire` にする(マスの文字がその場で変わる)。背景色をカラーピッカーで赤にする(文字は読める色に変わる)。「画像を選ぶ」で 256 KiB 以下の PNG を選ぶ(マスに画像が出てラベルが下端の帯に乗る)。300 KiB 程度の画像や SVG は断られトーストが出る
   - アドレスに `/sys/ping` と打つ。**期待**: 欄の下に「/sys と /oscdesk は予約されています」が出て、マスのアドレスは変わらない。`/fx/fire` にする
   - 「引数を追加」を 3 回押し、型を `i` / `f` / `s` にして値を `1` / `0.5` / `メンバーA` にする。`i` に `1.5` や `2147483648` を打つと欄の下に理由が出る。行末の ⋮ から並べ替え・削除ができる
   - (位置の編集は HID-322 / D-084 で撤去し、設定のコピーに置き換えた。手順は HID-322 の節を参照)行数を減らしてはみ出すボタンがあると断られる
5. 保存名に `take-01` と入れて「保存」を押す。**期待**: 「未保存の変更があります」が消え、`surfaces/pads/take-01.json` ができる。
6. 「パッドを編集」をオフにする(実行モード)。`Fire` を押す。**期待**: 押し込んだ瞬間(離す前)にマスが縮んで暗くなり、mock-unity の受信ログに `/fx/fire i:1 f:0.5 s:"メンバーA"` が出る。右上の「ログ」の送信ログに契機「OSC パッド」で 1 件ずつ(連打してもまとめずに)残る。右クリックでは送らない。実行モードでは Inspector も保存の操作も出ない。
7. スマホで同じ URL を開き、「OSC パッド」タブで `Fire` を指で叩く。**期待**: 触れた瞬間に送られる(指を離すまで待たない)。ダブルタップで拡大されず、長押しでメニューが出ない。「パッドを編集」をオンにすると Inspector が格子の下に回り、横スクロールしない。
8. 編集モードでラベルを変えたまま「パッドを編集」をオフにする。**期待**: 破棄の確認が出て、「やめる」なら編集を続け、「破棄する」なら保存済みの内容に戻る。別の名前(`take-02`)で保存し、「保存済み」から `take-01` を選んで「切り替え」を押す。**期待**: 全端末の OSC パッドが `take-01` に替わる。
9. ランチャーのウィンドウを閉じ、手順 1 を実行し直す。**期待**: 「OSC パッド」タブに最後に切り替えた `take-01` が出て、押すと送られる(押下は保持値に載らないので、起動直後に mock-unity へ `/fx/fire` が再送されない)。
10. 確認後、`surfaces/pads/` を消す。

## HID-322: OSC パッドの Inspector の整理と宛先タブの見やすさ(D-084 / D-085)

> (一部は D-175 で撤去した: 版 1 の OSC パッドの Inspector と、走査で引いた端末の名前。宛先タブの見やすさの手順は、走査の部分を除いて今も使える)

自動テスト: `corepack pnpm test`(`test_osc_pad.py` のコピー・貼り付けと画像の上限・表示の外のボタン・実行モードの格子の大きさ・Inspector の折りたたみ、`destinations.test.ts` のネットワークごとの全てのデバイスと端末名の引き直し、`hostname-lookup.test.ts`、`destinations-file.test.ts` の旧形式の読み込み、`test_destinations.py` のまとめ・検索・ネットワークのチェック、ワイヤの見本 `*-destinations-networks`)。見た目と、実際の LAN で名前が引けるかは手で確かめる。**走査・名前の問い合わせ・ブロードキャストは LAN に届く。認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. HID-302 の手順 1 と同じく mock-unity と一緒に起動し、「OSC パッド」タブでボタンを 2〜3 個置いたパッドを `take-01` として保存しておく(右下のマスにも 1 つ置く)。
2. 「パッドを編集」をオフにしたまま、スイッチの下の「格子」で行数を 1 減らす。**期待**: 編集モードに入らずに格子が小さくなり、「(この画面の表示だけ。保存しません)」と「表示の外に 1 個のボタンがあります」が出る。別のブラウザの「OSC パッド」タブは元の大きさのまま。行数を戻すと隠れたボタンが元の位置に出る(パッドから消えていない)。
3. 「パッドを編集」をオンにする。**期待**: 格子は保存された大きさで出て、「(パッドと一緒に保存します)」になる。Inspector には「パッド」の見出しが無い。
4. ボタンを押す。**期待**: Inspector に「ボタン (b1)」の見出しの下に「ラベル」、字下げされた子の見出し「外観(任意)」(畳まれていて、補足に背景色や「画像あり」が出る)と「OSC」(開いている)が並ぶ。「位置」の行は無い。「外観(任意)」を開いてから別のボタンを選んでも開いたまま。
5. 「コピー」を押す。**期待**: 格子の上に「「…」の設定をコピーしています。…」と「コピーをやめる」が出て、空きマスの印が貼り付けの印に変わる。空きマスを押すと、同じラベル・色・画像・アドレス・引数のボタン(id は新しいもの)ができて選ばれる。続けて別の空きマスにも貼り付けられる。
6. 別のボタンを選んで「貼り付け」を押す。**期待**: そのボタンの位置と id はそのままで、設定がコピーした内容に置き換わる。「コピーをやめる」を押すと空きマスの印が + に戻り、「貼り付け」が押せなくなる。画像の大きいボタンを何度も貼り付けて合計 4 MiB を超えると「パッド全体の画像が 4 MiB を超えます」で断られる。
7. 右側の宛先パネル(D-086 より前は「宛先」タブ)を見る。**期待**: 先頭に検索欄と「全てのデバイス(…)」があり、その下にネットワークごとの見出し(`192.168.x.0/24(インタフェース名)`)、「このネットワークの全てのデバイス(192.168.x.255)」、そのネットワークの端末が字下げされて並ぶ。端末のチェックボックスの文字は名前(引けた場合。この PC は OS のコンピューター名)で、IP は右の補足に回る。MAC は一覧に出ず、行にマウスを載せたときのツールチップにだけ出る。名前は「走査中…」が終わるまで(3 秒程度余分に)引かれる。ルーターや DNS が名前を返さない端末は IP のままになる。
8. 検索欄に端末名の一部や IP の一部を入れる。**期待**: 一致しない端末は薄くなってチェックできなくなる(チェック済みの端末はチェックが付いたまま)。× で消すと戻る。
9. 「このネットワークの全てのデバイス」にチェックを付ける。**期待**: 「いま送っている宛先」にそのネットワークのブロードキャストアドレスが加わり、そのネットワークの端末がグレーアウトする(ブロードキャストで届くので個別には送らない。ただし「設定の宛先」はポートが違うと届かないので選べるまま)。ほかのネットワークの端末は選べる。mock-unity に操作が届く。ブリッジを再起動しても選択が戻る(`surfaces/.values/.destinations.json` に `networks` が入る)。最後のネットワークを外して個別の端末も残っていなければ設定ファイルの宛先に戻る。「全てのデバイス」を付けている間はネットワークのチェックもグレーアウトする。
10. 確認後、`surfaces/pads/` と `surfaces/.values/.destinations.json` を消す。

## HID-326: 宛先パネルの常時表示と正規表現の検索(D-086)

自動テスト: `corepack pnpm test`(`test_destinations.py` の正規表現の検索・読めない正規表現の扱い・タブを開かずに操作できること、`test_layout.py` のタブの並び)。見た目は手で確かめる。**走査は LAN に届く。認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `launchers\start-oscdesk-verify.ps1` で起動し、横幅の広い(1024px 以上の)ブラウザで UI を開く。**期待**: タブ列に「宛先」が無く(定義の画面と「OSC パッド」だけ)、画面の右側に「送信先」のパネルが出ている。
2. 画面タブ・「OSC パッド」タブを切り替える。**期待**: どのタブでも右側のパネルが出たままで、端末のチェックを付け外しできる(「いま送っている宛先」が変わり、mock-unity に操作が届く)。
3. 本体を下までスクロールする。**期待**: 右側のパネルはヘッダーのすぐ下に留まって見え続ける。端末が多いときはパネルの中だけがスクロールする。
4. 検索欄に `^192\.168\.0\.(1|42)$` のような正規表現を入れる。**期待**: 一致する端末だけが選べるまま残り、ほかは薄くなってチェックできなくなる(チェック済みの端末はチェックが付いたまま)。`unity` のような文字の一部も従来どおり当たる。
5. 検索欄に `192.168.(` を入れる。**期待**: 検索欄の下に「正規表現として読めないため、文字どおりに探しています」が出て、絞り込みは文字どおりの部分一致になる。× で消すと表示が消えて一覧が戻る。`^(a|aa)+$` のような重い式を入れても画面は固まらない(重さで打ち切ったときは「正規表現の照合に時間がかかりすぎるため、文字どおりに探しています」が出る)。
6. ブラウザの幅を 1000px 程度より狭く(スマホなど)する。**期待**: パネルが本体の上に回り、高さが画面の 4 割ほどに抑えられて中だけスクロールする。本体はパネルの下に続く。
7. 幅 1600px 未満のブラウザで「ログ」を開く。**期待**: 送信ログのドロワーで本体の置き場が狭くなると、パネルが本体の上に回り、本体の部品が潰れない。ログを閉じると右側に戻る。
8. 長い名前のサーフェスを採用するなどしてヘッダーのバッジを折り返させ、本体を下へスクロールする。**期待**: パネルの「送信先」と「更新」がヘッダーの裏に隠れない。
9. 確認後、`surfaces/` の見本(`stage.json` と `.values/`)と `surfaces/.values/.destinations.json` を消す。

## HID-323: UI で管理する行の ID と Name の変更(D-087)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(ワイヤの見本 `downstream-runtime-options-ui-row-names*`・`upstream-osc-record-row-with-id`・`upstream-record-key-rename*`、`surface-record.test.ts`・`runtime-options.test.ts` の ID と Name、`surface-core.test.ts` の改名・Name の揃え直し・version 2 の移行、`desired-values-file.test.ts` の version 3 と version 2 の読み込み、`tests/e2e/record-keys.e2e.test.ts` の改名・再起動・移行、`test_records.py` の ID で指す行・改名の確認・Name の欄)。受け口は `oscdesk-unity` の EditMode(`OscReceiverCoreTests` の Record Row Ids と A7)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. HID-283 の手順 1 と同じく、見本 `records-ui-keys` を `members` として mock-unity と一緒に起動する(`-Reset` で前回の保持値を消す)。
2. MB の表で `MB 1` と `MB 2` を足し、`MB 1` の Port を `1234` にする。**期待**: MB の表のキーの列(Name)は入力欄になっている。「メンバー」の表(Unity の一覧の表)のキーの列は名前の表示のまま。mock-unity の受信ログの `/mb/values` は `s:<ID> s:"MB 1" i:1 s:"127.0.0.1" i:1234` の形(ID は UUID)。
3. `MB 1` の Name の欄を `MB A` に書き換えて Enter を押す。**期待**: 行は同じ位置のまま Name が `MB A` になり、Port は `1234` のまま。別のブラウザの画面でも `MB A` になる。mock-unity に同じ ID の `/mb/values s:<ID> s:"MB A" ... i:1234` が届き、`/mb/keys` は届かない(一覧は ID の並びで変わらない)。× のメニューも「「MB A」を削除」になる。
4. Name の欄を `MB 2` に書き換えて Enter、空白だけにして欄の外を押す。**期待**: どちらも送られず、「「MB 2」は既にあります」「名前を入力してください」がトーストと通知履歴に出て、欄は `MB A` に戻る。
5. ランチャーのウィンドウを閉じ、手順 1 を `-Reset` なしで実行し直す。**期待**: MB の行は `MB A` → `MB 2` の順で、`MB A` の Port は `1234`。mock-unity には手順 2 と同じ ID で届く。`surfaces/.values/members.values.json` は `version: 3` で、`keyLists` に `rows: [{ "id", "name" }]` がある。
6. 旧形式からの移行: ランチャーを閉じ、`surfaces/.values/members.values.json` を `version: 2` の形(`keyLists: [{ "address": "/mb/keys", "keys": ["MB 1"] }]`、`records` の `/mb/values` の行の `key` が `"MB 1"`、Port の `arg` を `1234`)に書き換えてから手順 1 を `-Reset` なしで実行する。**期待**: MB の表に `MB 1` の行が Port `1234` のまま出る。ファイルは次の保存で `version: 3` に書き直され、`MB 1` に ID が振られている。
7. Unity(`oscdesk-unity`)で確かめる場合: `/mb/values` の Record の行の `Record Row Ids` をオンにし(インスペクタの A7 に従い「Record の行のフィールド id を定義に合わせる」でもよい)、`OscRecord` を受ける関数で `record.Id` と `record.Key` をログに出す。**期待**: 手順 3 の改名の前後で `record.Id` が同じで、`record.Key` が `MB 1` → `MB A` に変わる。`Record Row Ids` をオフに戻すと、A7 の警告が出る。
8. 確認後、`surfaces/members.json` と `surfaces/.values/members.values.json` を消す(または `-Reset` で作り直す)。

## HID-327: Unity の一覧の手動反映(D-088)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`runtime-options.test.ts` の初報の自動反映・反映待ち・一覧ごとの反映・ブロードキャストのホストごとの保持、`surface-core.test.ts` の反映待ちの配信・`runtimeOptionsApply`・反映のときの行の作成、`tests/e2e/runtime-options-hold.e2e.test.ts` の「別の一覧で起動し直した Unity は反映まで行も選択肢も変えず、反映で全 UI へ配って新しい行を Unity へ送る」、`tests/e2e/runtime-options-sync.e2e.test.ts`、`test_runtime_options.py` の「新しい一覧があります」、両言語のワイヤ見本 `downstream-runtime-options-pending*`・`upstream-runtime-options-apply-*`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 前回の `surfaces/.values/members.values.json` があれば消し、見本 `records-basic` を `members` として採用し、mock-unity と一緒に起動する。メンバーの一覧は同じ組を 2 つ書き、最初の要求には `メンバーA` / `メンバーB`、2 回目からは `メンバーA` / `メンバーC` を返させる(後から構成の変わった Unity、または誤って起動した別のプロジェクトを模す)。

   ```powershell
   .\launchers\start-oscdesk-verify.ps1 -Sample records-basic -Name members -Reset -Mock `
     -OptionsReply '/vp/members/request|/vp/members/list|メンバーA|メンバーB', '/vp/members/request|/vp/members/list|メンバーA|メンバーC', '/vp/segments/request|/vp/segments/list|Intro|Song A'
   ```

2. ブラウザで UI を開く。**期待**: 「メンバー」の表に `メンバーA` / `メンバーB` の行が出る(初報は自動で反映される)。「新しい一覧があります」は出ない。mock-unity の受信ログに 2 行分の `/vp/member` が出る。
3. 別のブラウザ(またはタブ)でも UI を開いておく。最初の画面で「一覧を更新」を押す。**期待**: 「Unity に一覧を要求しました。一覧が変わっていれば「新しい一覧があります」に出ます」の通知が出る。両方の画面に「新しい一覧があります」が出て、`/vp/members/list(メンバー の行 …)` の下に「unity の一覧が変わりました(追加: メンバーC / 削除: メンバーB)」が出る。表の行は `メンバーA` / `メンバーB` のままで、mock-unity に `メンバーC` の `/vp/member` は届かない。ブリッジの出力に `Holding option list "/vp/members/list" from Unity "unity" until it is applied from the UI.` が出る。
4. 2 つ目の画面で、その一覧の「反映」を押す。**期待**: 両方の画面で「新しい一覧があります」が消え、表に `メンバーC` の行が既定値で足される(`メンバーB` の行は保持値を持つので「(一覧に無い)」付きで残る)。mock-unity に `メンバーC` の `/vp/member` が届き、「ログ」の送信ログに `row` として残る。ブリッジの出力に `Applied held option list(s) "/vp/members/list" by UI request.` が出る。
5. もう一度「一覧を更新」を押す。**期待**: 一覧は反映済みと同じなので「新しい一覧があります」は出ない。
6. 「全てのデバイス」で確かめる場合(この PC とは別に、mock-unity か Unity を動かせる PC が LAN にもう 1 台要る): 両方の PC で受け口を起動し、宛先パネルで「全てのデバイス」を選ぶ。**期待**: 先に答えた PC の一覧が反映され、後から答えた PC の一覧は「all-devices(<その PC の IP>) の一覧が変わりました(…)」として反映待ちになる。「すべて反映」を押すと、両方の PC の一覧の和集合になる。
7. 手順 3 の状態(反映待ちあり)でブリッジのプロセスだけを止める。**期待**: 「新しい一覧があります」は消える(切断中は古い表示を出さない)。ブリッジを起動し直すと反映待ちは無くなり、起動後の初報が反映される(反映済みの一覧は保存しない)。
8. 確認後、`surfaces/members.json` と `surfaces/.values/members.values.json` を消す(または `-Reset` で作り直す)。

## HID-331: 送信先パネルの幅・親子のチェック・検索の非表示、OSC パッドの編集画面の配置(D-089)

> (一部は D-175 で撤去した: 版 1 の OSC パッドの編集画面の配置。送信先パネルの幅・親子のチェック・検索の手順は今も使える)

自動テスト: `corepack pnpm test`(`test_destinations.py` の `selection_without` / `selection_with`(親を外して残りを個別の選択へ展開する)、全てのデバイス・ネットワークの間に子にもチェックが付いて操作できること、検索で一致しない端末を隠し「表示中の全てのデバイス」が表示中の端末だけを付け外しすること、`test_osc_pad.py` の案内が格子の上に出てボタンを選ぶまで Inspector を出さないこと・コピーが空きマスの挙動を変えず「貼り付け」だけで使われること)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `.\launchers\start-oscdesk-verify.ps1 -Sample records-ui-keys -Name demo -Reset -Mock` で起動し、幅 960px 以上のブラウザで UI を開く。
2. 送信先パネルの左端の縦線にマウスを乗せ、左右へドラッグする。**期待**: 縦線が青くなり、パネルの幅が変わる(本体が潰れる手前で止まる)。ページを開き直しても幅が保たれる(このブラウザだけ)。幅 960px 未満の画面ではつまみは出ず、パネルは本体の上に出る。
3. 本体が長い画面で、送信先パネルの上でホイールを回して最後までスクロールし、さらに回す。**期待**: ページ全体はずれない。本体が短い画面(OSC パッドのタブなど)ではページ全体に縦のスクロールバーが出ない。
4. 「全てのデバイス」の文字にマウスを乗せる。**期待**: 文字にはブロードキャストアドレスが無く、ツールチップに「送り先: 192.168.x.255」が出る。「このネットワークの全てのデバイス」も同じ。
5. 「全てのデバイス」にチェックを付ける。**期待**: ネットワークと各端末のチェックがすべて付き、どれも操作できる(グレーアウトしない)。続けて端末を 1 台外す。**期待**: 「全てのデバイス」とその端末のネットワークのチェックが外れ、ほかの端末のチェックは付いたまま(個別の選択になる)。
6. 検索欄に IP の一部(例: `192.168.0.1`)を入れる。**期待**: 一致しない端末とネットワークは一覧から消え、先頭は「表示中の全てのデバイス」、ネットワークは「このネットワークの表示中のデバイス」になる。「表示中の全てのデバイス」を付けると表示中の端末だけにチェックが付き、外すと表示中の端末だけが外れる(隠れている端末の選択は残る。検索を消すと見える)。
7. 「メンバー」「MB」の表の下の追加欄。**期待**: 入力欄と「追加」ボタンが同じ幅・同じ高さで横に並ぶ。
8. 「OSC パッド」のタブで「パッドを編集」をオンにする。**期待**: 「格子のボタンを押すと編集できます。…」の案内が格子の上に出て、格子の幅は実行モードと同じ(右側に Inspector の場所を取らない)。ボタンを押すと Inspector が出る(出る場所と格子の幅は HID-334 の手順を参照)。
9. Inspector の「引数を追加」を押す。**期待**: 型の選択欄と値の欄の上端と高さがそろう。
10. Inspector の「コピー」を押す。**期待**: 格子の上の案内に「「…」の設定をコピー済みです」が足される。空きマスの印は「+」のままで、押すと仮の設定のボタンが足される。足したボタンで「貼り付け」を押すと、コピーした設定で置き換わる。

## HID-332: プロジェクトファイルの書き出し・読み込みと未送信の表示(D-090)

> (D-175 で撤去した機能。手順は記録として残す。プロジェクトファイルは版 3 になり、未送信の印は無くなった(D-176)。いまの手順は HID-491 の節)

自動テスト: `corepack pnpm test`(`project-file.test.ts` の形式の受理・拒否、`project-manager.test.ts` の書き出し・取り込み・検証で断るときに何も書き換えないこと、`surface-core-import.test.ts` の取り込みで保持値を置き換えて Unity へ送らない・全宛先への `resend` まで自動の再送を止める・ブリッジ再起動後も止めたまま、`desired-values-file.test.ts` の `unsentSince`、`tests/e2e/project-file.e2e.test.ts` の「取り込んだ値は mock-unity の再起動でも送られず、`resend` で届く」、`test_project_file.py` のアップロードの検査・ページごとのダウンロード・未送信の帯、両言語のワイヤ見本 `downstream-project*`・`downstream-desired-status-*`・`upstream-project-*`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `.\launchers\start-oscdesk-verify.ps1 -Sample records-ui-keys -Name demo -Reset -Mock` で起動し、ブラウザで UI を開く。値を 1 つ変え、「MB」の表に行を 1 つ足して Name とポートを変える。「OSC パッド」のタブでボタンを 1 つ作って保存する。
2. 状態カードの下の「プロジェクト」で「書き出す」を押す。**期待**: `demo-<日時>.oscdesk-project.json` がダウンロードされ、「プロジェクトを書き出しました(定義「demo」・パッド「…」)」が出る。ファイルをテキストエディタで開くと、`surface.values` に変えた値と MB の行(`keyLists` に ID と Name)が、`pad` に作ったボタンが入っている。実行モードのままでも書き出せる。
3. 値を別の値に変え、MB の行を消す。パッドのボタンのラベルを変えて保存する。
4. 実行モードでは「読み込む」が出ないことを確かめてから、編集モードをオンにする。**期待**: 「読み込む」が出る。手順 2 のファイルを選ぶ。**期待**: 確認のダイアログに定義「demo」と値・行の件数、パッドの名前とボタンの数、上書きすること、「読み込んでも Unity へは送りません」が出る。「やめる」を押すと何も変わらない。
5. もう一度選んで「読み込む」を押す。**期待**: 「プロジェクトを読み込みました(…)。保持値はまだ Unity へ送っていません」が出て、手順 2 の値・MB の行(同じ Name・ポート)・パッドのラベルに戻る。別のブラウザで開いた画面も同じ内容に替わる。「プロジェクト」に橙色の帯「読み込んだプロジェクトの保持値を、まだ Unity へ送っていません(… に読み込み)。…」と「Unity へ送る」が出る。mock-unity の受信ログと「ログ」の送信ログに、読み込んだ値は出ない(送られていない)。
6. mock-unity のウィンドウを閉じて起動し直す(Unity の再起動を模す)。**期待**: 到達が回復しても値は送られず、ブリッジの出力に `Not resending desired values to Unity "unity" (Unity recovered): the imported project has not been sent yet.` が出る。帯は出たまま。
7. ブリッジのプロセスを止めて起動し直す。**期待**: 画面は読み込んだ値のまま、帯も出たまま(`surfaces/.values/demo.values.json` に `unsentSince` がある)。
8. 帯が出たまま、編集モードで別の保存済みの定義(例: 見本の `records-basic` を別名で保存したもの)を読み込む。**期待**: 帯が消え、その定義の画面と(保存ファイルがあれば)その値になる。`surfaces/.values/demo.values.json` には `unsentSince` が残り、切り替え先のファイルには書かれない。その定義の一覧に新しいキーが現れても従来どおり送られる。続けて `demo` を読み込み直す。**期待**: 読み込んだプロジェクトの値と帯が戻り、Unity へは送られない。
9. 帯が出ている間に「一覧を更新」を押す。**期待**: 「読み込んだプロジェクトをまだ Unity へ送っていないため、一覧を要求しませんでした。…」と出て、mock-unity と送信ログに要求(`request`)は出ない。mock-unity を再起動しても、回復の契機で要求は送られない。一覧に新しいメンバーが現れた場合(mock-unity が自発的に送る場合など)も、表に新しい行は出るが mock-unity にその行の `/vp/member` は届かない。
10. 「Unity へ送る」を押し、確認で「送る」を押す。**期待**: 帯が消え、mock-unity と送信ログ(`resend`)に保持値がすべて届き、続けて一覧の要求(`request`)が送られる。以後、mock-unity を再起動すると従来どおり再送される。`demo.values.json` から `unsentSince` が消える。
11. 定義のファイル(`surfaces/demo.json`)を「読み込む」で選ぶ。**期待**: 「これはサーフェス定義のファイルです。定義は編集モードの「アップロード」で読み込んでください」と出て、何も変わらない。壊れた JSON・別の種類の JSON も理由を出して断る。
12. 定義もパッドも採用していない状態(新しい `surfaces` フォルダで起動など)で「書き出す」を押す。**期待**: 「プロジェクトを書き出せません: empty: …」が 1 回だけ出て、15 秒後に「応答がありませんでした」は重ねて出ない。パッドだけのプロジェクトを読み込んだときの完了の通知には「保持値はまだ Unity へ送っていません」が付かない。上限(一覧 1000 行・展開後 2 万行・見積もり 8 MiB)を超える状態で「書き出す」を押すと「プロジェクトを書き出せません: invalid: …」が出て、ファイルはダウンロードされない(書き出せたファイルは必ず読み込める)。
13. 確認後、`surfaces/demo.json`・`surfaces/.values/demo.values.json`・作ったパッド(`surfaces/pads/`)を消す(または `-Reset` で作り直す)。保存済みの定義・パッドを上書きした直前の内容は `.backups/` に残っている。

## HID-334: アプリ全体の Inspector の領域(D-091)

> (D-175 で撤去した機能。手順は記録として残す。版 1 の OSC パッドの Inspector と定義の画面のタブ。いまのパッドの Inspector は HID-479・HID-489)

自動テスト: `corepack pnpm test`(`test_osc_pad.py` のボタンを選ぶと送信先パネルの場所に Inspector が出て送信先パネルが隠れること・閉じる/削除/編集の終了/タブの切り替えで送信先パネルへ戻りタブへ戻ると出し直すこと、`test_layout.py` のタブの切り替えが知らされること)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `.\launchers\start-oscdesk-verify.ps1 -Sample records-ui-keys -Name demo -Reset -Mock` で起動し、幅 960px 以上のブラウザで UI を開く。
2. 「OSC パッド」のタブで「パッドを編集」をオンにする。**期待**: 右側は送信先パネルのまま。格子の上に「格子のボタンを押すと、送信先パネルの場所(Inspector)で編集できます。…」が出る。
3. 格子のボタン(無ければ空きマスの「+」で足す)を押す。**期待**: 右側の送信先パネルが「Inspector — OSC パッドのボタン」に替わり、ボタンの設定が出る。格子の幅とボタンの位置は手順 2 から変わらない。送信先パネルの左端のつまみで Inspector の幅も変えられる。
4. 手順 3 の前に送信先パネルを途中までスクロールしておく。Inspector の中身をスクロールしても見出し(「Inspector」と「×」)は動かない。右上の「×」を押す。**期待**: ボタンの選択(黄色の枠)が外れ、右側が送信先パネルに戻る。それまでの送信先の選択・検索欄の文字・スクロールの位置はそのまま(Inspector のスクロールが持ち込まれない)。
5. もう一度ボタンを選んでから、定義の画面のタブ(例: 先頭のタブ)へ移る。**期待**: 右側は送信先パネルに戻る。「OSC パッド」のタブへ戻ると、同じボタンの Inspector が出る。
6. ボタンを選んだまま「削除」を押す。**期待**: 送信先パネルに戻る。ボタンを選んでから「パッドを編集」をオフにする(未保存なら「破棄する」)。**期待**: 送信先パネルに戻る。
7. ブラウザの幅を 960px 未満(スマホ相当)にし、手順 3 のようにボタンを選ぶ。**期待**: Inspector は本体の上の送信先パネルと同じ高さ(40vh)の場所に出て、格子の大きさも上下の位置も変わらない。ページを下へスクロールしても Inspector はヘッダーの下に貼り付いたまま見える(中だけスクロール)。「×」で閉じると送信先パネルに戻り、送信先パネルはスクロールすると従来どおり流れていく。

## HID-335: 送信先の端末に名前(別名)を付ける(D-092)

> (一部は D-175 で撤去した: 走査で分かった MAC で名前を覚える手順。いまは MAC が分かるのはこの PC(と前に覚えた MAC)だけで、ほかの端末の名前は host で覚える。名前を付ける・消す手順は今も使える)

自動テスト: `corepack pnpm test`(`device-aliases.test.ts` のキーの決め方・照合・ファイルの保存と復元、`destinations.test.ts` の MAC で覚えた名前が IP の変化と再起動をまたいで付くこと・MAC の分からない端末は host で覚えること・一覧に無い端末と不正な名前を断ること、`destinations.e2e.test.ts` の実プロセスでの保存と再起動後の復元、`test_destinations.py` の別名を見出しにすることと名前のダイアログ)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 通常起動(`start-oscdesk.bat`)でブリッジと UI を立ち上げ、ブラウザで UI を開く。送信先パネルが走査を終えるまで待つ。
2. 名前の出ていない(IP のままの)端末の行の鉛筆ボタンを押す。**期待**: 「<IP> の名前」のダイアログが開き、MAC の分かる端末なら「MAC xx:xx:… で覚えます(IP が変わっても同じ名前で出ます)」、分からない端末なら「MAC が分からないため <IP> で覚えます(IP が変わると名前は外れます)」と出る。
3. 名前(例: `ステージ左 iPad`)を日本語入力で打つ。変換を確定する Enter ではダイアログは閉じない(iPad の Safari でも確かめる)。「決定」(または確定後の Enter)を押す。**期待**: ダイアログが閉じ、その端末の見出しが名前に変わり、補足に IP が出る。別のブラウザで開いた UI にも同じ名前が出る。逆引きなどで引けた名前のある端末に付けたときは、補足に引けた名前と IP の両方が出る。
4. 検索欄に付けた名前の一部を入れる。**期待**: その端末が残る。
5. 65 文字以上の名前は入力欄で打てない(入力欄の文字数の上限。絵文字は 1 文字で 2 と数える)。ブリッジに断られたとき(例: 通知「端末の名前を変更できません」)は、ダイアログが開いたまま入力が残る。
6. ブリッジのウィンドウを閉じて起動し直す(UI も開き直す)。**期待**: 走査の前から、選択中・設定の宛先の端末には付けた名前が出る。走査の後、ほかの端末にも名前が出る。保持値の保存先(既定 `surfaces/.values/`)に `.device-aliases.json` があり、MAC の分かる端末は `mac:…`(`host` に最後に見えた IP)、分からない端末は `host:…` のキーで書かれている。
7. (できれば)名前を付けた端末の IP を DHCP の再取得などで変え、「更新」で走査し直す。**期待**: MAC で覚えた端末は新しい IP の行に同じ名前が出る。名前を付けて選択中にした端末の電源を切って「更新」すると、行は「直近の走査で見つかりません」になるが名前は残る。その間に名前を変え、電源を入れて「更新」しても変えた名前のまま。
8. ブリッジを止めて `.device-aliases.json` の 1 件の `alias` を空文字にして起動し直す。**期待**: ブリッジのウィンドウに `ignored 1 invalid` の警告が出て、ほかの名前は残る。ファイルを JSON として壊して起動し直すと警告が出て名前は出ず、名前を付けても「端末の名前を保存できませんでした」と出てファイルは書き換わらない(直して起動し直すと元の名前が戻る)。
9. 鉛筆ボタンからダイアログを開き「名前を消す」を押す(入力欄を空にして「決定」でもよい)。**期待**: 見出しが元(引けた名前か IP)に戻り、`.device-aliases.json` からその端末のキーが消える。

## HID-353: OscReceiver の自前の UDP / OSC(uOSC の撤去、D-095)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests` の `OscCodecTests`・`OscBinarySamplesTests`・`OscUdpTransportTests`。ループバックの実ソケットで、送信元ポート・ICMP Port Unreachable の後の受信・停止とポートの解放を確かめる)と、`corepack pnpm test` の `osc-binary-samples.test.ts`(同じ `protocol/osc-binary-samples.json` を TS の `osc-codec` で確かめる)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `oscdesk-unity` を Unity 6000.0.36f1 で開く。**期待**: Package Manager に uOSC(`com.hecomi.uosc`)が無く、Console にコンパイルエラーが無い。上の「HID-164」の手順 1〜6 がそのまま通る(`Listen Port` / `Reply Host` / `Reply Port` で設定する)。
2. Play 中に `launchers\start-oscdesk-debug.bat` でブリッジと UI を起動する。**期待**: UI の Unity の表示が「接続中」になり RTT が出る。スライダーとまとめ送りのボタンの操作が UnityEvent に届き、エコーで確定する。ブリッジのウィンドウに `Ignored /sys/pong from non-Unity source` が出ない。
3. **ICMP の後も受け続ける**: Play したままブリッジのウィンドウを閉じ、10 秒以上待ってから(その間の pong に ICMP Port Unreachable が返る)ブリッジを起動し直す。**期待**: 数秒以内に「接続中」に戻り、保持値が再送されて Unity に届く。Console に例外や「待ち受けられません」が出ない。同じことを mock ではなく別の PC のブリッジ(`Reply Host` を LAN の IP)でも確かめる。
4. **ポートの競合**: 別の Unity(または `ncat -u -l 7090` など)で 7090 を使ったまま Play する。**期待**: Console に「UDP ポート 7090 で待ち受けられません」のエラーが 1 回出る。相手を止めて OscReceiver を無効→有効にすると待ち受けが始まる。
5. **uOSC からの移行**: D-095 より前の Unity プロジェクト(uOSC が入っていて、GameObject に `uOscServer` / `uOscClient` が付いたシーン)で、この版の `OscReceiver.cs` / `Core/` / `Editor/` に差し替える。**期待**: `OscReceiver` のインスペクタに uOSC が残っている旨の警告と「uOSC の設定を取り込んでコンポーネントを外す」が出る。押すと `uOscServer.port` が `Listen Port` に、`uOscClient.address` / `port` が `Reply Host` / `Reply Port` に写り、uOSC のコンポーネントが外れる(Undo で戻せる)。保存後に `com.hecomi.uosc` を manifest から外しても Missing Script が出ない。
6. **IL2CPP**: Build Settings で Windows(と、使うなら macOS / Linux)を選び、Player Settings の Scripting Backend を IL2CPP にして、`OscReceiver` を置いたシーンをビルドする。ビルドしたアプリを起動し、手順 2・3 を行う。**期待**: 受信・送信・pong・エコーが Editor と同じに動き、ブリッジを閉じて起動し直した後も受け続ける。ログ(`Player.log`)に `SocketException` や `NotSupportedException` が出ない。Windows のファイアウォールの確認ダイアログが出たら、プライベートネットワークで許可する。

## HID-354: 受け口の UPM パッケージ(`com.hidano.oscdesk`、D-096)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests`。`oscdesk-unity` の manifest の `testables` で CI の `Unity CI` が実行。`OscReceiverPackageTests` がスクリプトの GUID・アセンブリ名・インスペクタ拡張の結び付きを確かめる)と、`oscdesk-unity` の `scripts/check-package.ps1`(Unity CI の最初の段。見本の写しと本リポジトリの `protocol/` の一致・`.meta` の揃い・版と CHANGELOG。D-136 で `tests/guards/unity-package.test.ts` から移した。サンプルの行が OscDesk のパレットに出て操作できることは手順 3 で確かめる)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `oscdesk-unity` を Unity 6000.0.36f1 で開く。**期待**: Package Manager の In Project に **OscDesk Receiver**(`com.hidano.oscdesk`、Custom / 埋め込み)が出て、Console にコンパイルエラーが無い。`Assets/` に `OscReceiver/` が無い。Test Runner の EditMode に `OscDesk.Receiver.Tests` が出て全件緑
2. 既存のシーン(パッケージ化の前に `OscReceiver` を付けて保存したもの)を開く。**期待**: Missing Script にならず、対応表と登録した関数が残っている
3. パッケージの **Samples** から **Minimal Receiver** を Import し、`Assets/Samples/.../MinimalReceiver.unity` を開いて Play する。`start-oscdesk.bat`(mock-unity なし)でブリッジと UI を起動し、OSCQuery のパレットから `/sample/value`(スライダー)と `/sample/hello`(ボタン)をパッドに置く(サンプルの定義 JSON は D-184 で外した)。**期待**: Unity の表示が「接続中」になり RTT が出る。スライダーを動かすと Console に `[MinimalReceiver] /sample/value = …`、ボタンで `[MinimalReceiver] /sample/hello` が出て、エコーで確定する
4. **レジストリから入れた形**: `oscdesk-unity` のリポジトリ直下で `cd Packages/com.hidano.oscdesk` → `npm pack --pack-destination <リポジトリの外のフォルダ>` で作った `.tgz` を(パッケージの中に作ると、開いている Unity が取り込んで `.meta` を作ってしまう)、空の Unity 6000.0 プロジェクトの manifest に `"com.hidano.oscdesk": "file:<.tgz の絶対パス>"` と `"testables": ["com.hidano.oscdesk"]` で入れる(`.tgz` は読み取り専用で入るので、npmjs から入れたときと同じく `.meta` の欠けが見える)。**期待**: Console に「has no meta file」や コンパイルエラーが出ず、EditMode の `OscDesk.Receiver.Tests` が全件緑(oscdesk リポジトリの外でも通る)。手順 3 と同じくサンプルでブリッジと ping / エコーが通る
5. 公開後(`oscdesk-unity` の `docs/UPM_PACKAGE.md`): 空の Unity 6000.0 プロジェクトに npmjs のスコープ付きレジストリと `"com.hidano.oscdesk": "<版>"` を足すだけで、手順 3・4 と同じ結果になる

## HID-357: 名前の一覧の正規化と、変わったときだけ送る部品(D-098)

> (D-175 で撤去した機能。手順は記録として残す。受け口の部品の記録として残す。ブリッジ側の相手(実行時の一覧)が無い)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests` の `OscNameListTests`(フォークのホストの 3 つの正規化を設定違いで再現)・`OscNameListFeedTests`・`OscNameListPublisherTests`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `oscdesk-unity` の Minimal Receiver のシーン(HID-354 の手順 3)で、`OscReceiver` と同じ GameObject に `OscNameListPublisher` を追加し、`Receiver` に `OscReceiver`、`Address` に `/sample/names`、`Reserved Names` に `(none)` を設定する。`publisher.AddSource(() => names)` で `List<string>` を渡す一時的なスクリプトを置き、`names` を Inspector の配列などから変えられるようにする。定義に `s` の `state` パラメータ(`options: ["(none)"]`、`optionsFrom: { address: "/sample/names", request: "/sample/names/request" }`)を足し、`OscReceiver` に `/sample/names/request` の Trigger の行を足して On Trigger に `OscNameListPublisher.SendNow` を登録する
2. Play してブリッジと UI を起動する。**期待**: 到達の初報でブリッジが要求を送り、Console に「N 件を /sample/names へ送りました(request)」が出て、UI の選択欄に `(none)` と一覧の名前が並ぶ。`names` に `" "`・`"(none)"`・重複を入れると、それらは選択肢に出ず、Console に除いた理由の警告が出る
3. Play したまま `names` に名前を足す。**期待**: 3 秒以内に「(changed)」で送られ、UI に「新しい一覧があります」(D-088)が出る。変えずに待っても Console に送信のログも警告も重ならない。`OscNameListPublisher` のチェックを外すと、「Sync」でも送らない。UI の「Sync」で要求すると、一覧が同じでも「(request)」で送られる

## HID-359: `[OscAddress]` の宣言からの配線(D-100)

> (D-184 で、配線の元にするサーフェス定義のファイルをやめ、`[OscAddress]` の宣言から行を足すようにした。手順はその形に直した)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests` の `OscReceiverWiringTests`。宣言だけで宣言したすべてのアドレスの行(Value 4 型・Trigger・Strings・Record)が足されて永続リスナーが付くこと、別の型の行が既にあれば行を足さずに警告すること、2 回目は何も変えないこと、手で登録したリスナーを残すこと、型の合わない・登録できない宣言と関数の無い行を警告すること)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `oscdesk-unity` を Unity 6000.0.36f1 で開き、新しいシーンに空の GameObject を置いて `OscReceiver` を追加する。同じ GameObject に、`[OscAddress("/sample/value")] public void OnValue(float v)` と `[OscAddress("/sample/hello")] public void OnHello()` を持つスクリプトを付ける(サンプル `MinimalReceiverLogger` と同じ形でよい)
2. インスペクタの「[OscAddress] から行を追加して配線」を押す。**期待**: `/sample/value`(Float)と `/sample/hello`(Trigger)の行ができ、それぞれの `On Float` / `On Trigger` に手順 1 の関数が Runtime Only で登録される。インスペクタの下と Console に「行を追加」「リスナーを登録」の変更が出て、A4(関数が登録されていない)の警告が消える
3. もう一度押す。**期待**: 「変更はありません」で、リスナーは増えない。手でイベントに足した別の関数も残る
4. 手順 1 の `OnValue` の引数を `int` に変えて押し直す。**期待**: 「行 /sample/value の型は Float ですが、… は Int の行で受ける形」の警告が出て、登録は足されない(既に付いたリスナーは消さない)
5. シーンを保存して開き直し、Play で OscDesk(`start-oscdesk.bat`)からスライダーとボタンを操作する。**期待**: 登録した関数が呼ばれる(配線がシーンに保存されている)

## HID-381: 受け口のアドレスのパターン(D-106)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests` の `OscAddressPatternTests`。各記法の一致・不一致、読めないパターンの完全一致への切り替え、パターンでないアドレスの振り分けが変わらないこと、256 行の上限と警告)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `oscdesk-unity` を Unity 6000.0.36f1 で開き、`OscReceiver` に Trigger の行 `/effect/spark1/stop`・`/effect/spark2/stop`・`/effect/smoke/stop` を足し、それぞれの `On Trigger` に `Debug.Log` で行が分かる関数を登録して Play する
2. OscDesk の定義と OSC パッドはまだパターンの文字(`*` `?` `[` `]` `{` `}` `,`)を受け付けないので、OSC を自由に送れるツール(TouchOSC・`oscsend` など)から `OscReceiver` の `Listen Port`(既定 7090)へ、引数なしの `/effect/spark*/stop` を送る。**期待**: `spark1` と `spark2` の行の関数だけが呼ばれ、`smoke` は呼ばれない
3. `/effect/{spark1,smoke}/stop` と `/effect/spark[!1]/stop` を送る。**期待**: それぞれ `spark1` と `smoke`、`spark2` だけが呼ばれる
4. `/effect/spark[1/stop`(読めないパターン)を送る。**期待**: どの行も呼ばれず、Console に警告も出ない

## HID-382: 受け手の Registry と基底コンポーネント(D-107)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests` の `OscRegistryTests`)と PlayMode(`OscDesk.Receiver.PlayModeTests` の `OscTargetPlayModeTests`。batchmode では `-testPlatform PlayMode` で実行する。CI は EditMode だけ)。OscDesk から OSC を送って確かめる手順は HID-384 の節。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `oscdesk-unity` を Unity 6000.0.36f1 で開き、`OscTarget` を継承した確認用のスクリプト(README の `SparkEffect` の例でよい)を作って空の GameObject `spark1` に付ける。**期待**: インスペクタの「受け付けるアドレス」に `/effect/spark1/stop`(Trigger)と `/effect/spark1/rate`(Float)が出る。`Target Name` に `a b` を入れると、使えない名前の警告が出る
2. 手順 1 で入れた `Target Name` を空に戻してから Play する。Play したまま Hierarchy で `spark1` を複製し(Ctrl+D。名前は `spark1 (1)` になる)、複製のインスペクタの `Target Name` に `spark1` を入れる(Play の開始時の自動の付け直し(HID-383)より後に重ねるため、実行中に重ねる)。**期待**: Console に「/effect/spark1/stop は既に登録されているので受け付けませんでした(先に登録: spark1)」の警告が操作の数だけ出て、複製のインスペクタに「登録できなかったアドレスがあります」が出る

## HID-383: 重複した対象名の付け直し(D-109)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests` の `OscTargetNameDeduplicatorTests`。保存時・Play の開始時の付け直し、重複が無いときに何も変えないこと、Undo で戻ること)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `oscdesk-unity` を Unity 6000.0.36f1 で開き、HID-382 の手順 1 の `SparkEffect` を付けた GameObject `spark1` を Hierarchy で複製する(Ctrl+D。名前は `spark1 (1)` になるので、`Target Name` に `spark1` を入れて重ねる)
2. シーンを保存する(Ctrl+S)。**期待**: Console に「対象名を "spark1" から "spark1_2" に付け直しました(/effect/spark1/stop が同じシーンの別の対象と重なったため…)」が出て、後に並ぶ方の `Target Name` が `spark1_2` になり、インスペクタにも同じ文が出る。Ctrl+Z で `spark1` に戻る(戻したまま保存すると、また付け直される)
3. もう一度 `Target Name` を `spark1` に戻し、保存せずに Play する。**期待**: Play の開始時に同じく付け直され、Console に「既に登録されている」の警告が出ない。Play を止めるとシーンは未保存(付け直した名前のまま)になっている
4. 別のシーンにも `spark1` を置き、両方のシーンを開いて(片方を加算で開く)Play する。**期待**: シーンをまたいだ重なりは付け直されず、「シーン … と … で重なっています」の警告が出る

## HID-379: Unity からの設計図の送信(Catalog、D-114)

> (D-175 で撤去した機能。手順は記録として残す。受け口が設計図を送っても、ブリッジは `/sys/catalog/*` を捨てる)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests` の `OscCatalogTests`。`protocol/catalog-samples.json` の写しで CRC と正規形が TS と一致すること、項目の kind・type・キー、1 フレームの変化が 1 データグラムにまとまること、全体の begin … end と件数・要約値、60 KiB での分割の境界、重複の印)と PlayMode(`OscReceiverPlayModeTests` の `Catalog_*`。起動時と Sync の要求で全体が届くこと、生成・破棄で add / remove と digest が 1 回ずつ届くこと)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. HID-384 の手順 1〜3 のシーン(`SparkEffect` と `OscSpawner`)を Play し、OscDesk(`start-oscdesk.bat`)を起動する。**期待**: ブリッジが Unity の PC 名(`Catalog Name`、空なら端末名)の設計図を受け、`/effect/spark1/stop`・`/effect/spawner/spawn`(trigger・s)などが並び、照合が一致(`verified: true`)になる
2. `/effect/spawner/spawn ,s "spark2"` を送る。**期待**: 設計図に `/effect/spark2/*` が増え、照合が一致のまま。`destroy` で消える
3. UI の Sync を押す。**期待**: 全体が送り直され、照合が一致になる

## HID-384: `OscReceiver` の振り分けの Registry への移行(D-108)

自動テスト: Unity の EditMode(`OscDesk.Receiver.Tests` の `OscRouterTests` と既存のテストすべて)と PlayMode(`OscDesk.Receiver.PlayModeTests` の `OscReceiverPlayModeTests`。ループバックの UDP で、対応表の行・エコー・pong・`/sys/ignored`・`/sys/failed`・`OscTarget` と `OscSpawner`・行と操作の重なり・無効化での登録の解除を確かめる)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 既存のシーン(`oscdesk-unity` の Minimal Receiver、またはフォークのホストのシーン)を Unity 6000.0.36f1 で開き、何も変えずに Play して OscDesk(`start-oscdesk.bat`)から操作する。**期待**: 到達性・スライダー・ボタン・送信結果の点灯が HID-384 より前と同じ(対応表の行は Registry 経由でも同じに呼ばれる)。Console に「対応表の行 … は既に登録されている」が出ない
2. 同じシーンに、HID-382 の手順 1 の `SparkEffect` を付けた GameObject `spark1` を置いて Play し、OSC を自由に送れるツールから `OscReceiver` の `Listen Port` へ `/effect/spark1/stop` を送る。**期待**: `SparkEffect.Stop` が呼ばれ、エコーが返る
3. `OscSpawner` を付けた GameObject `spawner`(`Package Name` = `effect`、`Prefab` に `SparkEffect` を付けた Prefab)を置き、`/effect/spawner/spawn ,s "spark2"` を送る。**期待**: `spark2` の名前で生成され、`/effect/spark*/stop` で `spark1` と `spark2` の両方の `Stop` が呼ばれる。同じ `spawn ,s "spark2"` をもう一度送ると生成されず、ブリッジに `/sys/failed`(`/effect/spawner/spawn`, `name in use`)が届き、Console に `failed for /effect/spawner/spawn (string): name in use` が出る。`/effect/spawner/destroy ,s "spark2"` で消える


## ブラウザ発の WebSocket 接続の拒否(HID-309 / D-082)

1. 通常起動(`start-oscdesk.bat`)でブリッジと UI を立ち上げる。UI がブリッジに接続できている(画面のリンク表示が接続中)ことを確かめる。
2. 別のサイトの http ページ(https のページは混在コンテンツとして `ws://` への接続自体がブラウザに止められ、ブリッジに届かない。例: 別ポートで立てた簡単な http ページ)のブラウザの開発者ツールのコンソールで `new WebSocket('ws://<ブリッジのIP>:7080')` を実行する。**期待**: 接続は開かず(`onerror` / `onclose`)、ブリッジのウィンドウに `(WARN, BRIDGE) Rejected browser-originated WebSocket handshake` と `origin` が出る。
3. 手順 1 の UI は接続を保ったまま操作できる(拒否の影響を受けない)。

ブリッジ自身が配った SPA のページ(`http://<ブリッジのIP>:7080/`)からの接続は受ける(D-138)。手順は「HID-463: SPA の基盤と宛先パネル」。

## HID-371: 設計図の Sync(プロトコルとブリッジ。D-104)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `catalog.test.ts`(要約値)・`catalog-manager.test.ts`・`tests/e2e/catalog.e2e.test.ts`・`wire-samples.json`。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** UI の表示は続きの PR で足す。

1. mock-unity を設計図つきで起動する: `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --catalog-json '{"name":"PC1","items":[{"address":"/a/x","kind":"state","type":"f","props":[]}]}'`。ブリッジを起動する
2. ブラウザの代わりに WebSocket クライアントで `ws://127.0.0.1:7080` へ接続し、`{"v":1,"type":"catalogRequest"}` を送る。**期待**: `catalog` フレームが届き、`pcs[0]` が `name: "PC1"`・`verified: true`・項目 1 件になる
3. mock-unity を `"corruptDigest":true` つきで起動し直して同じことをする。**期待**: `verified: false` の `catalog` と、`catalog-mismatch` の notice が届き、ブリッジのウィンドウに `Catalog digest mismatch` の警告が出る。受け取れた項目は残る

## 送り先ブロックの点灯(HID-376 / D-116)

> (一部は D-175 で撤去した: 手順 2 の定義のスライダー(パッドに `/avatar/blend/smile` のスライダーを置いて確かめる)と、`delivery` の `param`。点灯の手順は今も使える)

自動テスト: `delivery-tracker.test.ts`・`surface-core.test.ts`・`tests/e2e/delivery.e2e.test.ts`(mock 1 台の ok / ignored / failed と、mock 3 台で 1 台だけ届かない・1 台だけ ignored・1 台だけ遅延)・`wire-samples.json` の delivery・pytest の `test_delivery_lights.py`。退色は目で確かめる。

1. mock を `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --known-address /avatar/blend/smile --failing /avatar/toggle/visible=exception` で起動し、`start-oscdesk.bat`(またはブリッジ)で起動して SPA を開く。右側の送信先で 127.0.0.1 のブロックにチェックを付ける
2. 定義のスライダー(`/avatar/blend/smile`)を動かす。**期待**: ブロックの背景が緑に光り、約 10 秒かけて元の色に戻る。動かし続けている間は光り直す
3. 定義に無いアドレスのボタン(例: OSC パッドで `/nope`)を押す。**期待**: 黄に光る(同時のエコーの緑より黄が残る)。`/avatar/toggle/visible` を操作すると赤に光る。赤・黄が光っている間にスライダーを動かしても緑で上書きされず、退色しきってから緑になる
4. チェックを外したブロックは光らない。mock を `--known-address` なしで起動し直すと、どの操作でも緑だけが光る(`/sys/ignored` を返さない受け口)
5. ブラウザを 2 つ開き、片方で操作する。**期待**: 両方のブロックが同じ色で光る。後から開いたブラウザも、光っている最中なら続きの色から退色する
6. 注意: 認証の無い LAN 内でのみ使う

## 処理しなかった受信の報告 `/sys/ignored`・`/sys/failed`(HID-375 / D-105)

自動テスト: vitest の `packages/mock-unity/src/responder.test.ts`(mock の再現)と Unity の EditMode `OscDeliveryReportTests`(`corepack pnpm test` の対象外。Unity CI で実行)。

1. mock で再現する: `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7099 --known-address /a --failing /b=exception` を起動し、別の端末で 7099 を待ち受ける OSC 受信側(または `tests/e2e/helpers` のクライアント)を用意して `/a`・`/b`・`/c` を 7090 へ送る。**期待**: `/a` はエコーのみ。`/b` はエコーの後に `/sys/failed ["/b","exception"]`。`/c` はエコーの後に `/sys/ignored ["/c"]`。`--known-address` と `--failing` を付けなければ、どれもエコーのみ
2. 実機: `oscdesk-unity` を Unity 6000.0.36f1 で開き、`OscReceiver`(`Report Outcomes` 既定オン)を置いて Play する。行の無いアドレス・Float の行に文字列・Record の行に形の違う引数を OscDesk の OSC パッド等から送る。**期待**: 受信側にエコーの後、それぞれ `/sys/ignored`・`/sys/failed`(`type mismatch` / `record mismatch`)が 1 メッセージずつ届く。`Report Outcomes` をオフにすると届かず、エコーと振り分けは変わらない
3. 注意: 認証の無い LAN 内でのみ使う。報告の件数・文字数には上限がある(`docs/UNITY_PROTOCOL.md` §1)

## HID-373: パラメータ ID の語彙と `osc.*` のフレーム(D-110)

> (D-175 で撤去した機能。手順は記録として残す。サーフェス定義の語彙で書いた共通のフレーム(`set` など)は無くなった。`osc.*` のフレームは BRIDGE_PROTOCOL を見る)

自動テスト: `target-adapter.test.ts`(受信の 5 種類への振り分け)・`surface-core.test.ts`(`set` の型・範囲・trigger・単独で送らないものの扱い)・`tests/guards/osc-vocabulary.test.ts`(共通フレームに OSC の語が無いこと)・`tests/e2e/ws-protocol.e2e.test.ts`(`set` が型どおりの OSC で Unity に届き、範囲外を断る)・`test_protocol.py` / `test_state.py`(UI が `set` で送り、`hello.adapters` に従って OSC 専用の機能を出す)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 検証ランチャー(`launchers\start-oscdesk-verify.ps1`)で mock-unity・ブリッジ・UI を起動し、ブラウザで UI を開く
2. スライダー・スイッチ・入力欄・トリガのボタンを操作する。**期待**: 従来どおり値が届いてエコーが戻る。ブラウザのヘッダーの「ログ」で送信ログを開くと、操作したパラメータのアドレスと型(スイッチは `i` の 0/1)で記録されている(UI はパラメータ ID と値だけを送り、アドレスと型はブリッジが決めている)
3. WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)で `{"v":1,"type":"set","param":"<数値のパラメータの id>","value":"x"}` を送る。**期待**: `set-rejected` の notice(`type-mismatch: …`)が返り、Unity へは何も送られない
4. 同じクライアントで最初に届く `hello` に `"adapters":["osc"]` があり、UI に「OSC パッド」のタブと送信ログが出ていることを確かめる

## HID-378: 操作中のロック(D-111)

> (一部は D-175 で撤去した: 定義のパラメータのロック(`{param}`)と `set`。いまのロックはパッドの部品と表の行(`{widget}`・`{widget, key}`)で、手順は HID-489 の手順 6)

自動テスト: `lock-manager.test.ts`(取得・延長・期限切れ・持ち主だけの解放・切断での解放・行単位)・`surface-core.test.ts`(ロック中の部品への `set` / まとめ送り / `osc.message` の拒否と、持ち主の変更の通過)・`tests/e2e/ws-protocol.e2e.test.ts`(2 つの WebSocket クライアントで、片方の操作中にもう片方の変更が断られ、期限切れの後は通る)・`test_state.py`(ほかのページのロックの判定と、送る値に操作したページの holder が付くこと)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 検証ランチャー(`launchers\start-oscdesk-verify.ps1`)で起動し、2 台の端末(または 2 つのブラウザ)で UI を開く
2. 端末 A でスライダーを押したまま動かす。**期待**: 端末 B の同じスライダーが無効になり、下に「操作中: <端末 A の IP>」が出る。端末 A の操作は従来どおり届く
3. 端末 A でスライダーを放す。**期待**: すぐに端末 B のスライダーが有効に戻り、「操作中」の表示が消える
4. 端末 A でスライダーを押したまま、端末 A のブラウザのタブを閉じる(または通信を切る)。**期待**: 遅くとも 2〜3 秒で端末 B のスライダーが有効に戻る(期限の無いロックは残らない)
5. 入力欄でも同じことを確かめる(フォーカスしている間がロック中)。Record の表の行は次の節(HID-390)で確かめる

## HID-390: Record の表の行のロック(D-111)

> (D-175 で撤去した機能。手順は記録として残す。表の行のロックはいまはパッドの表の行(`{widget, key}`))

自動テスト: `test_records.py`(行ごとのロックの判定・行の送信(`setRow`)に操作したページの holder が付くこと・進行中の行の持ち主を別のページへ替えないこと・表のホールドでの取得と 0.5 秒ごとの延長と解放・ほかのページがロック中の行の無効化と「操作中」の表示・断った操作の表示の戻し・画面の作り直しでの解放)。ブリッジ側の行のロックと拒否は HID-378 の節の自動テストが受け持つ。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. Record の表がある定義(例: `protocol/surface-definition-samples.json` の `records-basic`)を採用し、行が 2 つ以上ある状態で 2 台の端末(または 2 つのブラウザ)から UI を開く
2. 端末 A で行 1 のスライダーを押したまま動かす。**期待**: 端末 B の行 1 の欄と行のボタン(送信・行のアクション)が無効になり、キーの列の下に「操作中: <端末 A の IP>」が 1 つだけ出る。端末 B の行 2 はそのまま操作でき、端末 A の操作は従来どおり届く
3. 端末 A でスライダーを放す。**期待**: すぐに端末 B の行 1 が有効に戻り、「操作中」の表示が消える
4. 端末 A で行 1 の入力欄にフォーカスしたまま、端末 B の行 1 を見る。**期待**: フォーカスしている間は無効のまま。フォーカスを外すと戻る
5. 端末 A で行 1 のスライダーを押したまま、端末 A のタブを閉じる。**期待**: 遅くとも 2〜3 秒で端末 B の行 1 が有効に戻る

## HID-386: 設計図のタブと、設計図からの既定の画面(D-112)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `blueprint-surface.test.ts`(項目からパラメータと既定の画面への変換・知らない kind / type を出さない・設計図に無いパラメータの判定・`catalogAdopt` と `blueprintStatus`)・`tests/e2e/catalog.e2e.test.ts`(mock-unity の設計図から画面を作って採用し、保存した画面を作り直しで上書きしない)・`test_blueprint_panel.py`。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. mock-unity を設計図つきで起動する: `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --catalog-json '{"name":"PC1","items":[{"address":"/fx/light/level","kind":"state","type":"f","props":[{"key":"min","arg":{"type":"f","value":0}},{"key":"max","arg":{"type":"f","value":1}}]},{"address":"/fx/light/go","kind":"trigger","type":"i","props":[]}]}'`。ブリッジと UI を起動してブラウザで開く
2. 「設計図」タブで「設計図を取り直す」を押す。**期待**: `PC1(127.0.0.1)`・2 項目・「一致」の行が出る
3. 「この設計図から画面を作る」を押す。**期待**: 画面が `blueprint-PC1-<8 桁の 16 進>` に切り替わり、「fx / light」のグループにスライダーとボタンが並ぶ。スライダーを動かすと mock-unity にその値が届く
4. 編集モードで並べ替えるか部品を 1 つ足して保存し、もう一度「この設計図から画面を作る」を押す。**期待**: 保存した画面のまま(作り直さない)。足した部品は薄く表示され、「この PC には無い」が出る
5. mock-unity を `"corruptDigest":true` つきで起動し直して取り直す。**期待**: 行が「食い違い(…)」になる
6. 食い違いのまま右側の送信先パネルを見る(D-118。自動テスト: pytest の `test_destinations.py`)。**期待**: 127.0.0.1 のブロックの枠が赤くなり、印(!)が出る(マウスを載せると「設計図がこの PC の送ったものと一致していません…」)。一覧の上に「設計図が一致していない PC: 1 台」が出る。背景は光らない(到達の点灯とは別)。ブロックの大きさと一覧の並びは変わらず、チェックの操作中に表示が作り直されない。検索で 127.0.0.1 を隠しても一覧の上の台数は残る。mock-unity を `"corruptDigest"` なしで起動し直して「設計図を取り直す」を押すと、行が「一致」になり、枠・印・台数が消える

## HID-385: 生成の記録と、再起動した PC への復元(D-115。HID-487 で撤去した。D-166・D-169)

この節の手順は撤去前の記録として残す(`--spawner` と「記録に合わせる」はもう無い)。

自動テスト: `spawn-record.test.ts`(名前の割り当て・PC ごとの記録と消去・削除通知とクラッシュの印・起動の合図での復元の対象・「記録に合わせる」の差分)・`surface-core-spawns.test.ts`(set からの生成・起動の合図での生成と値の再送・一部の PC にだけ出したもの・取り込んだプロジェクトの扱い・`reconcile`)・`catalog-manager.test.ts`(Sync の答えと起動の合図の区別。HID-396 で、要求を送り続ける間・要求の直後に再起動した PC と新しく現れた PC の begin を起動の合図にすること、要求 1 回に答えは 1 通)・`surface-core-spawns.test.ts` の HID-396 の節(送信元の PC が ping に答え始めた時刻。ユニキャストと、ブロードキャストの応答ホストごと)・`tests/e2e/spawn-record.e2e.test.ts`(mock-unity 2 台を 127.0.0.1 と 127.0.0.2 に立て、片方を再起動するとその台にだけ生成と値の再送が届き、一部の PC にだけ出したものはほかの PC に復元されない)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 生成担当を再現する mock-unity を 2 台立てる(別の IP の PC として): `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --spawner /effect/spawner --announce-catalog` と `node packages/mock-unity/dist/mock-unity.js --listen-host 127.0.0.2 --listen-port 7092 --reply-host 127.0.0.1 --reply-port 7091 --spawner /effect/spawner --announce-catalog`。設定の `unity.secondary` に `{ "name": "backup", "host": "127.0.0.2", "sendPort": 7092 }` を足してブリッジと UI を起動し、ブラウザで開く
2. 編集モードで、アドレス `/effect/spawner/spawn`・型 `s`・種類 `trigger`・値 `spark` のボタンと、`/effect/spawner/destroy`・値 `spark1` のボタンを足して保存する
3. 生成のボタンを 2 回押す。**期待**: 「spark1 を生成しました」「spark2 を生成しました」の通知が出て、両方の mock-unity の標準出力に `MOCK_UNITY_SPAWNED spark1` / `spark2` が出る(名前の番号はブリッジが振る)
4. 2 台目の mock-unity を止めて起動し直す。**期待**: 起動し直した台にだけ `MOCK_UNITY_SPAWNED spark1` / `spark2` が出て、ブリッジの標準出力に `Restoring 2 spawned object(s) on 127.0.0.2` と、その台への `Resending … to Unity "backup"` が出る。1 台目には何も届かない
5. 消すボタン(`spark1`)を押してから 2 台目を起動し直す。**期待**: 起動し直した台には `spark2` だけが生成される
6. 1 台目を起動し直して何も生成しない状態にし(生成し直しが届く前に止めるなど、記録とずらす)、「再送」タブの `unity` の行の「記録に合わせる」を押す。**期待**: 「生成の記録に合わせました(unity: spawned N, destroyed M)」が出て、1 台目にだけ記録にあるものが生成される
7. 「プロジェクト」でプロジェクトを書き出して読み込む。**期待**: 確認のダイアログに「生成の記録 N 件」が出る。読み込んだ後に mock-unity を起動し直しても生成されず、「Unity へ送る」を押すと各台へ生成されてから値が届く
8. (HID-396)「Unity へ送る」で手順 7 の状態を解いてから、2 台目の mock-unity を止めて、`backup` が「未接続」になるまで(約 5 秒)待つ。「設計図」タブの「設計図を取り直す」を押し、続けて 5 秒以内に 2 台目を起動し直す。**期待**: Sync の直後でも、起動し直した台に記録にあるものが生成され、ブリッジの標準出力に `Restoring … on 127.0.0.2` が出る。1 台目には生成が届かない(動いている台の Sync の答えは起動の合図にしない)。「設計図を取り直す」を 1 秒おきに押し続けながら同じことをしても、結果は同じ

## HID-374: ネットワークの設定(サーバーが使うネットワーク・ターゲットがいる範囲・接続してよいブラウザの範囲、D-113)

> (一部は D-175 で撤去した: ターゲットがいる範囲で走査の範囲を絞る手順。範囲はいまは宛先の一覧・個別に選べるホスト・mDNS で見つけた OSCQuery のターゲットに効く。ほかの手順は今も使える)

> この節は撤去した NiceGUI 版の UI の記録(D-162)。SPA の確認は「HID-468」と「HID-469」の節を見る(URL の `:8080` は SPA の `:7080/` に当たる。UI のプロセスが返していた 503 と、保存前の予告は SPA には無い)。

自動テスト: `corepack pnpm test`(`network-settings.test.ts` の CIDR の判定・自分を締め出す変更の拒否・localhost の常時許可・設定の保存と読み戻し・付け替えの順序、`lan-scan.test.ts` / `destinations.test.ts` の範囲での走査と選択の絞り込み、`udp-transport.test.ts` の同じポートでの付け替え、`ui-hub.test.ts` の範囲の外の送信元の拒否と既存接続の切断、`network-settings.e2e.test.ts` の実プロセスでの拒否と付け替え、`test_network_settings.py` の UI の判定とネットワークのタブ)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。許可リストは認証の代わりではない(同じ LAN の機器はアドレスを名乗り直せる)。**

用意: サーバー PC(ブリッジと UI を動かす)と、同じ LAN の別の端末を 2 台(スマホ A・B など)。各端末の IP を控える。

1. 通常起動(`start-oscdesk.bat`)でブリッジと UI を立ち上げ、サーバー PC のブラウザで `http://localhost:8080` を、スマホ A で `http://<サーバー PC の IP>:8080` を開く。タブの「ネットワーク」を開く。**期待**: 「状態: 保存していません(既定のまま)」、サーバーが使うネットワークは「すべてのネットワーク」、ターゲットがいる範囲は空(自動)、接続してよいブラウザの範囲は `0.0.0.0/0` と `::/0`。「このブラウザ」にスマホ A の IP が出る(サーバー PC では `127.0.0.1`)。
2. **自分を締め出す変更は断られる**: スマホ A で、接続してよいブラウザの範囲を `10.255.255.0/24`(スマホ A を含まない範囲)だけにする。**期待**: 入力欄の下に「このままではこのブラウザ(…)が範囲の外になるため、ブリッジは保存を断ります」が出る。「保存して適用」を押すと、通知「ネットワークの設定を変更できません: この変更をすると、操作しているブラウザ(<スマホ A の IP>)が接続できなくなります」が出て、設定は変わらない(サーバー PC の画面も元のまま)。
3. **許可リストで絞る**: スマホ A で、範囲を `<スマホ A の IP>`(1 台)だけにして保存する。**期待**: 両方のブラウザの「状態」が「保存済み」になり、範囲が `<スマホ A の IP>/32` と表示される。スマホ B で `http://<サーバー PC の IP>:8080` を開くと、「このブラウザ(接続元 …)からは OSCDesk に接続できません」の 403 の画面になる。スマホ B で先に UI を開いていた場合は、保存した直後にそのページが読み込み直されて同じ画面になる。スマホ A とサーバー PC は操作を続けられる。ブリッジのウィンドウに `Rejected an HTTP request ...`(UI 経由ではなくブリッジのポート 7080 に直接つないだとき)や `Closed N WebSocket connection(s) outside the allowed browser range` が出ることがある。
4. **localhost は常に通る**: サーバー PC のブラウザ(`http://localhost:8080`)で、接続してよいブラウザの範囲を空にして保存する。**期待**: 保存できる(localhost だけになる)。スマホ A も 403 の画面になる。サーバー PC からは操作を続けられ、「すべて許可」→「保存して適用」で元に戻せる。サーバー PC で `http://<サーバー PC の LAN の IP>:8080` を開いた場合は localhost ではないので範囲の判定を受けることも確かめる。
5. **再起動をまたいで残る**: 範囲を `<スマホ A の IP>` だけにした状態でブリッジのウィンドウを閉じ、起動し直す。**期待**: スマホ B は起動直後から 403 のまま(UI がブリッジから許可リストを受け取るまでの間は、localhost 以外は「ブリッジから…受け取るまで」の 503 になる)。保持値の保存先(既定 `surfaces/.values/`)に `.network-settings.json` があり、3 つの設定が書かれている。`config/oscdesk.config.json` は書き換わっていない。
6. **サーバーが使うネットワークを変えても切れない**: 「すべて許可」に戻してから、Unity(または `launchers\start-oscdesk-verify.ps1` の mock-unity)を別の PC で動かし、宛先を選んで「Unity 接続中」にする。スマホ A で、サーバーが使うネットワークをその Unity と同じネットワークの NIC(例 `Ethernet (192.168.1.10)`)にして保存する。**期待**: スマホ A・サーバー PC の画面は切れず(ヘッダーの「ブリッジ: 接続済み」のまま)、数秒以内に Unity の表示も「接続中」に戻り、スライダーの操作がエコーで確定する。別の NIC(Wi-Fi など)を選ぶと、その NIC からは Unity に届かないので「Unity 未接続」になるが、ブラウザの接続はやはり切れない。「すべてのネットワーク」に戻すと回復する。
7. **同じ PC の Unity**: サーバー PC の Unity(返信先 `127.0.0.1`)へ送る構成で、サーバーが使うネットワークを LAN の NIC にする。**期待**: Unity からの pong が届かず「Unity 未接続」になる(特定のアドレスで待ち受けると 127.0.0.1 へ返る応答を受けないため。画面の説明文のとおり)。`localhost (127.0.0.1)` か「すべてのネットワーク」を選ぶと回復する。
8. **ターゲットがいる範囲**: 送信先パネルで「更新」して端末の一覧を出してから、ターゲットがいる範囲に LAN の一部(例 `192.168.1.0/28`)を書いて保存する。**期待**: 走査し直さずに、範囲の外の端末が送信先パネルの一覧から消え、範囲の外で選んでいた端末は選択から外れる(ブリッジのウィンドウに `dropped host(s)` の警告)。「更新」で走査しても範囲の外の端末は出ない。範囲の外の IP をチェックしようとしても断られる。設定ファイルの宛先(`unity.host`)は範囲の外でも選べる。範囲にこの PC のどのネットワークにも重ならない CIDR(例 `172.31.0.0/24`)だけを書くと、送信先パネルのネットワークと「全てのデバイス」が無くなる。範囲を空にして保存すると元(自動)に戻る。
9. **不正な入力**: ターゲットがいる範囲に `192.168.1.5`(接頭辞なし)や `abc` を書いて保存する。**期待**: 通知「ターゲットがいる範囲「…」は IPv4 の CIDR(例 192.168.1.0/24)ではありません」が出て、設定は変わらない。
10. 保持値の保存先へ書けない状態(フォルダを読み取り専用にするなど)で設定を変える。**期待**: 通知「ネットワークの設定を保存できませんでした(ブリッジを止めるまで効きます)」が出て、「状態」が「ファイルへ書けなかったため…」になる。設定はその場では効いている。
11. **DNS の再束縛への備え(Host の検査)**: サーバー PC の hosts ファイルに `127.0.0.1 oscdesk-test.example` を足し、ブラウザで `http://oscdesk-test.example:8080` を開く。**期待**: 「OSCDesk はこの名前(oscdesk-test.example:8080)では開けません」の 403 になる。`http://localhost:8080`・`http://<この PC の IP>:8080`・`http://<この PC のホスト名>:8080` では開ける。確かめたら hosts の行を消す。
12. **ほかのブラウザが先に変えた後の古い画面**: スマホ A とスマホ B で同時にネットワークのタブを開く。A で範囲を変えて保存した後、B で(画面を開き直さずに)別の範囲を書いて保存する。**期待**: B の画面は A の保存で新しい設定に替わっていて、B の保存はその設定に対して通る。B の通信を止めて A の保存を受け取れない状態で B から保存した場合など、古い版の画面からの変更は、通知「ほかのブラウザが先に設定を変えました…」が出て設定は変わらない。A が B を範囲の外にした後に B から保存しても、通知「このブラウザ(…)は接続してよい範囲の外です」か 403 の画面になり、B は範囲へ戻れない。

## HID-389: 共通のフレームのパラメータ ID の語彙への移行(定義の版 2 と `bindings.osc`、D-117)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-definition.test.ts` と `test_surface_definition.py` が版 2 の見本 `protocol/surface-definition-samples.json` を同じ判定で読む、`surface-migration.test.ts` の版 1 → 版 2 の移行と往復、`project-file.test.ts` の版 2 と版 1 のプロジェクト、`surface-core.test.ts` のエコー・`setRow`・`batch`・一覧の id、`surface-manager.test.ts` の本体と結び付けの分割と版 1 のファイルの書き直し、`tests/guards/osc-vocabulary.test.ts` の移行待ちの一覧が空であること、E2E の保持値・行・一覧・プロジェクト・設計図・まとめ送り)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

用意: `launchers\start-oscdesk-verify.ps1` で mock-unity・ブリッジ・UI を起動し、ブラウザで UI を開く。

1. **版 1 のファイルの書き直し**: ブリッジを止め、保管フォルダ(既定 `surfaces/`)に版 1 の定義(パラメータに `address` を書いた `"version": 1` の JSON。例: 以前の手順で作った定義)を置いて起動し、その定義を読み込む。**期待**: 画面が以前と同じに出る。ブリッジの標準出力に `Upgraded "<名前>" to the current format` が出て、ファイルが `"version": 2` と最上位の `bindings.osc` を持つ形に書き換わり、`.backups/` に元の版 1 のファイルが残る。もう一度読み込んでもこのログは出ない
2. **アドレスの編集と保存**: 編集モードでパラメータを 1 つ足し、OSC のアドレスの欄に `/verify/new` を書いて保存する。**期待**: 保存したファイルの本体(`parameters`)には `address` が無く、`bindings.osc.parameters` に `{ "id": "<id>", "address": "/verify/new" }` が載る。足したパラメータを操作すると mock-unity に `/verify/new` が届く。アドレスを空にしたまま保存しようとすると、理由が示されて保存されず、画面は保存前のまま(結び付けの欠けた定義はブリッジも断る)
3. **値の操作とエコー**: スライダー・スイッチ・ボタンを操作する。**期待**: 表示がエコーで確定し、別のブラウザにも同じ値が出る。ブリッジのウィンドウのログに `set-rejected` は出ない。開発者ツールの WebSocket の流れでは、UI へ届く `desired` と `echo` がパラメータ id と値(`{"param":"…","value":…}`)で書かれ、OSC のアドレスを含まない
4. **レコードの行**: レコード表のある定義で、行の欄を編集する・行を追加する(UI で管理する一覧なら Name を変える)。**期待**: mock-unity には `[s:キー(ID), (s:Name), フィールド…]` の 1 メッセージが届き、UI の表は他のブラウザでも同じに揃う。改名の後に古い画面から行を編集しても、Unity には今の Name で届く
5. **まとめ送り**: `selector`(版 1 の `match`)を含むアクションを押す。**期待**: mock-unity に 1 つの bundle で届き、「送信しました(N 件を確認)」が出る。後から当たるアドレスのパラメータを足して保存し、もう一度押すと、足したものも bundle に入る
6. **一覧**: 一覧(`optionsFrom` / `keysFrom`)を持つ定義で、一覧の近くの Sync と「新しい一覧があります」の反映を行う。**期待**: 以前と同じに選択肢と行が揃う(フレームでは一覧を id で指す)
7. **プロジェクトファイル**: 「プロジェクト」で書き出す。**期待**: ダウンロードしたファイルが `"version": 2` で、保持値が `{"param":…,"value":…}` と `rows`、OSC パッドが `osc.pad` に入っている。値を変えてからそのファイルを読み込むと、書き出したときの値に戻り、「まだ Unity へ送っていない」の帯が出る。以前に書き出した版 1 のプロジェクトファイルも読み込める(定義は版 2 に移って保存される)
8. **設計図**: `--announce-catalog` 付きの mock-unity で「設計図」タブを開き、「設計図を取り直す」と「この設計図から画面を作る」を押す。**期待**: 項目の数と照合の結果が以前と同じに出て、作った画面を操作できる(フレームの項目はアドレスでなく `param` で届く)
## HID-380: 拡張パッケージが定義する型(組み合わせの型・表示ヒント・汎用の部品、D-121)

> (D-175 で撤去した機能。手順は記録として残す。設計図で型のスキーマを受け取る組み合わせの型。パッドの組み合わせの部品は HID-489)

自動テスト: `corepack pnpm test`(`value-type.test.ts` のスキーマの検証・分割と連結・入れ子と可変長の判定・値と引数の変換、`surface-definition.test.ts` と `test_surface_definition.py` が `protocol/surface-definition-samples.json` の `composite-*` を同じ判定で読む、`wire-samples.json` の `*-composite`、`surface-core.test.ts` の送信・保持値・エコー、`blueprint-surface.test.ts` の設計図からの composite のパラメータ、`project-file.test.ts` の保持値の往復、pytest の `test_composite.py` と `test_browser_composite.py`、E2E `catalog.e2e.test.ts` の composite の設計図から画面を作って送る)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

用意: 設計図を送る mock-unity をブリッジと同じ PC で起動する。PowerShell の例(スキーマは `docs/UNITY_PROTOCOL.md` の「組み合わせの型」の形。`schema` の値は JSON の文字列):

```powershell
$color = '{"name":"color","type":"record","hint":"color","fields":[{"id":"r","type":"f","range":[0,1],"default":1},{"id":"g","type":"f","range":[0,1],"default":1},{"id":"b","type":"f","range":[0,1],"default":1},{"id":"a","type":"f","range":[0,1],"default":1}]}'
$light = '{"name":"acme.light","type":"record","fields":[{"id":"level","label":"Level","type":"f","range":[0,1],"default":0.5},{"id":"on","label":"On","type":"bool","default":true}]}'
$rig = '{"name":"rig","type":"record","fields":[{"id":"tint","type":"record","fields":[{"id":"r","type":"f"}]}]}'
$items = @(
  @{ address = '/fx/light/tint'; kind = 'state'; type = 'composite'; props = @(@{ key = 'label'; arg = @{ type = 's'; value = 'Tint' } }, @{ key = 'schema'; arg = @{ type = 's'; value = $color } }) },
  @{ address = '/fx/light/main'; kind = 'state'; type = 'composite'; props = @(@{ key = 'schema'; arg = @{ type = 's'; value = $light } }) },
  @{ address = '/fx/light/rig'; kind = 'state'; type = 'composite'; props = @(@{ key = 'schema'; arg = @{ type = 's'; value = $rig } }) }
)
$catalog = @{ name = 'PC1'; items = $items } | ConvertTo-Json -Depth 8 -Compress
node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --catalog-json $catalog
```

(ブリッジは `launchers\start-oscdesk.ps1` で起動する。設定ファイルの宛先は `127.0.0.1:7090`)

1. **設計図のタブ**: 「設計図」タブで「設計図を取り直す」を押す。**期待**: PC1 が 3 項目・「一致」で出て、「組み合わせの型 3 項目(うち 1 項目は入れ子・可変長などで画面に出せません)」と表示される
2. **画面を作る**: 「この設計図から画面を作る」を押す。**期待**: 「fx / light」の組に Tint(色の選択と A のスライダー)と `/fx/light/main`(ヒントの名前 `acme.light`、Level のスライダーと On のスイッチ)が出る。`/fx/light/rig`(入れ子)は出ない
3. **知っているヒント(color)**: Tint の色の選択で赤を選ぶ。**期待**: mock-unity のログに `/fx/light/tint` の 1 メッセージ `f f f f`(`1, 0, 0, 1`)が届き、エコーで色の表示が確定する。A のスライダーを動かすと、4 つ目の引数だけが変わった 1 メッセージが(間引きながら)届く。別のブラウザにも同じ色が出る
4. **知らないヒント(汎用の部品)**: `/fx/light/main` の On を切る。**期待**: `/fx/light/main` に `f i`(`0.5, 0`)の 1 メッセージが届く(どのフィールドを動かしても全フィールドを送る)。Level を動かしても同じく 2 つの引数で届く
5. **再接続での再送**: mock-unity を止めて起動し直す。**期待**: 再接続で Tint と main の保持値が、フィールドを並べた 1 メッセージずつで再送される
6. **プロジェクトファイル**: 「プロジェクト」で書き出す。**期待**: ファイルの `values` に `{"param":"p_fx_light_tint","value":{"r":1,"g":0,"b":0,"a":1}}` のようなオブジェクトの値が入る。値を変えてから読み込むと書き出したときの値に戻る
7. **編集モード**: 編集モードで Tint のパラメータを開こうとする。**期待**: 「組み合わせの型のパラメータはこのフォームでは編集できません」と出て、フォームは開かない。画面の並べ替え・削除はできる
8. **Unity の受け口**(任意): `oscdesk-unity` の検証用シーンで、`OscTarget` を継承したスクリプトに README の例(`operations.Composite("tint", Color, …)`)を書いて Play し、`OscReceiver` の `Send Catalog` をオンにしておく。OscDesk の「設計図を取り直す」→「この設計図から画面を作る」。**期待**: Tint が色の選択で出て、色を変えると受け手の処理に `OscRecord` の r / g / b / a が届く。引数の数を変えた OSC(OSC パッドで `/effect/<対象名>/tint` に `f` 1 個)を送ると、処理は呼ばれず Console に `failed for … (composite color): type mismatch` が出る

## HID-399: プロジェクトの読み込む前の検査をブリッジへ問い合わせる(D-122)

> (一部は D-175 で撤去した: 確認のダイアログの中身(版 3 の要約と落としたサーフェス定義に変わった。D-176)と、定義のファイルの扱い。いまの手順は HID-491 の節)

自動テスト: `corepack pnpm test`(`project-manager.test.ts` の検査は何も書き換えない・要約・取り込みと同じ理由、`test_project_file.py` の答えが届くまで確認のダイアログを出さない・切断で待ちを終える、`tests/e2e/project-file.e2e.test.ts` の書き出したものの検査、両言語のワイヤ見本 `downstream-project-inspection-*`・`upstream-project-inspect*`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. HID-332 の手順 1〜2 で、定義・値・パッドを含むプロジェクトを書き出す。
2. 編集モードで手順 1 のファイルを「読み込む」で選ぶ。**期待**: 確認のダイアログに、HID-332 の手順 4 と同じ定義名・値と行の件数・パッドの名前とボタンの数が出る(件数はブリッジが数えたもの)。ブリッジの出力に取り込みの行(`Project imported`)は出ず、画面の値も変わらない。
3. ファイルをテキストエディタで開き、`osc.pad.pad.rows` を `0` に書き換えて保存し、読み込む。**期待**: ダイアログは出ず、「プロジェクトを読み込めません: プロジェクトファイルとして取り込めません: invalid: osc.pad.pad.rows: …」が出る(判定はブリッジ。UI は中身を見ない)。
4. 定義のファイル(`surfaces/demo.json`)を選ぶ。**期待**: 「これはサーフェス定義のファイルです。定義は編集モードの「アップロード」で読み込んでください」が出る。
5. 版 1 のプロジェクトファイル(以前に書き出したもの。無ければ省く)を選ぶ。**期待**: ダイアログに件数が出て、「読み込む」で取り込める。
6. ブリッジのプロセスを止めてから、ファイルを選ぶ。**期待**: 「ブリッジに接続していないため読み込めません」が出る。

## HID-400: 定義の編集の規則をブリッジへ移す(D-123)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-editor.test.ts` の編集の規則、`surface-manager.test.ts` の `surfaceEdit` の答え、`test_editor_page.py` の命令の送り方と答えの取り込み、両言語のワイヤ見本 `upstream-surface-edit*`・`downstream-surface-edited*`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. `.\launchers\start-oscdesk-verify.ps1 -Sample records-ui-keys -Name demo -Reset -Mock` で起動し、ブラウザで UI を開いて編集モードをオンにする。
2. 部品の ↑ / ↓・「横並び」・「グループ化」・「解く」・幅・「閉じて開始」・× を順に操作する。**期待**: どれも押した直後に作業コピーの木が変わる(ブリッジの答えを待つが、LAN 内では待ちが目に見えない)。答えを待つ間にもう一度押すと「前の変更を反映しています…」と出て受けない(描いた位置が古いまま別の部品に当たらないように)。
3. 「パラメータを追加」で最小だけを入れて OK を押す。**期待**: 「保存できません: 範囲は最小と最大を両方入力してください」が出て、ダイアログは開いたまま。最大も入れて OK を押す。**期待**: ダイアログが閉じ、パラメータの一覧と「未配置のパラメータ」に出る。最小に `abc` を入れたときは「最小 は数値で入力してください」。
4. 既存のパラメータの id を変えて OK を押す。**期待**: 画面の部品・アクションが新しい id を指したまま残る。
5. 「ダウンロード」した定義を「アップロード」する。**期待**: 「アップロードした定義を作業コピーに読み込みました。保存すると採用されます」。版 1 の定義(パラメータに `address` を書く形)をアップロードしても読み込める。壊れた定義(`screens` を数値にしたものなど)は「定義として不正です: ...」と出て、作業コピーは変わらない。
6. 「保存」で保存し、別のブラウザの画面も替わることを確かめる。
7. ブリッジのプロセスを止めてから部品を動かす。**期待**: 「変更できません: ブリッジに接続していないため変更できません」(または接続が切れた旨)が出て、作業コピーは変わらない。

## HID-401: 表示する部品の木をブリッジが組み立てて配る(D-124)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-view.test.ts` の部品の決め方・アクションの展開・レコード表の列、`surface-manager.test.ts` と `tests/e2e/action-batch.e2e.test.ts` の `surface.view`、pytest の画面のテストは `surface-view-tool.js` でブリッジと同じ部品の木を受けて描く、両言語のワイヤ見本 `downstream-surface*`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

画面の見た目と操作の感触は変わらないことを確かめる(変わったのは「何をどう置くか」を決める場所だけ)。

1. `.\launchers\start-oscdesk-verify.ps1 -Sample full-example -Name demo -Reset -Mock` で起動し、ブラウザで UI を開く。**期待**: 部品(スライダー・スイッチ・選択・入力・ボタン)・タブ・グループ・アクションのボタンが以前と同じ並びと幅で出る。ブリッジの出力にエラーは無く、UI に「画面にできません」は出ない。
2. スライダーをすばやく動かし続け、指を離す。**期待**: つまみが指に付いてきて、離した位置の値で止まる(操作中の保護と送信の間引きは UI に残している。D-124)。送信ログの最後の値が離した位置の値になっている。
3. アクションのボタンを押す。**期待**: 「「…」を送信しました(n 件を確認)」が出る(送り先の展開はブリッジが部品の木に入れたもの)。
4. `.\launchers\start-oscdesk-verify.ps1 -Sample records-ui-keys -Name rows -Reset -Mock` で起動し直す。**期待**: レコード表の列・一括トグル・行の追加と削除(表の下の追加と各行の ×)が以前と同じに出る。行を追加すると、新しい行が既定の値で出る。
5. HID-380 の手順(組み合わせの型)を行う。**期待**: 色の選択とフィールドごとの部品が以前と同じに出る。範囲の端(1.0 など)の色を選んでも、エコーを受けた後に入力欄が範囲外として赤くならない(float32 の丸めの寄せはブリッジが行う)。

## HID-405: 部品の木の大きさの上限と、空の columns(D-125)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `corepack pnpm test`(`surface-view.test.ts` の部品のまとめ・空の columns・上限超の判定、`surface-manager.test.ts` の上限超の保存と取り込みの拒否、`test_import_smoke.py` の再接続の猶予、`test_editor_page.py` の編集画面の行数の区切り)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

手順 2〜4 の定義は JSON を手で書くと長いので、短いスクリプトで作る(例: Node か PowerShell で `{"format": "oscdesk-surface", "version": 2, ...}` を組み立て、`bindings.osc` に結び付けを入れて書き出す)。

1. HID-401 の手順 1〜4 を行う。**期待**: 画面は以前と同じに出る(部品をまとめても見た目は変わらない)。
2. 編集モードで、レコード表のノードに `columns: []` を書いた定義を「アップロード」して保存する。**期待**: 表に全フィールドの列が定義順に出る(列が 0 本にならない)。
3. 同じパラメータを 1 万か所に置いた定義(パラメータのラベルを 2,000 文字にする)を、編集モードで「アップロード」して保存する。**期待**: アップロードは数秒で「作業コピーに読み込みました」になり、編集画面には部品の行が 200 行まで出て「ほかに 9800 件あります」と「さらに 200 件を表示」が出る(押すと 200 行増える)。保存すると、ブラウザは画面を描く間 10 秒前後固まるが、描き終えた後は切断も読み込み直しも起きず、スライダーを操作できる(再接続の猶予 30 秒の間に同じページへ繋ぎ直す。この猶予は撤去した NiceGUI 版の UI のもので、D-162 からは SPA で、描き終えた後に操作できることだけを確かめる)。
4. 64 フィールドのレコードのノードを 2 万個並べた定義を、手順 3 の画面のまま編集モードで「アップロード」して保存する。**期待**: 「定義を採用できません: … too large (… bytes, limit 8388608) …」で断られ、採用中の画面(手順 3 の画面)は変わらない。UI は切断しない。

## HID-402: OSC パッドの編集の規則をブリッジへ移す(D-126)

> (D-175 で撤去した機能。手順は記録として残す。版 1 の OSC パッドの編集命令 `osc.padEdit`。版 2 の編集命令は `osc.padDocumentEdit`(HID-489))

自動テスト: `corepack pnpm test`(`pad-editor.test.ts` の編集の規則、`pad-manager.test.ts` の `osc.padEdit` の答え、`tests/e2e/osc-pad.e2e.test.ts` の実プロセスでの答え、`test_osc_pad.py` の命令の送り方と答えの取り込み、両言語のワイヤ見本 `upstream-pad-edit*`・`downstream-pad-edited*`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

操作の見た目は以前と同じで、規則を当てる場所だけが変わったことを確かめる。

1. `.\launchers\start-oscdesk-verify.ps1 -Sample full-example -Name demo -Reset -Mock` で起動し、ブラウザで UI を開いて「OSC パッド」タブで「パッドを編集」をオンにする。
2. 空きマス(+)を押す。**期待**: `b1`(既にあれば次の空いている番号)のボタンが仮のアドレス `/pad/b1` で足され、Inspector に出る。
3. アドレスの欄に `/sys/ping` と打つ。**期待**: 欄の下に「/sys と /oscdesk は予約されています」が出て、格子のボタンのアドレスは変わらない。続けて `/fx/next` と打つと、理由が消えて格子のボタンの表示が `/fx/next` になる。
4. ラベルの欄に長めの文字列をすばやく打つ。**期待**: 打ち終えた文字列がそのまま格子のボタンに出る(打鍵が落ちない)。
5. 「引数を追加」を押し、値の欄に `1.5` と打つ。**期待**: 欄の下に「整数を入力してください」が出る。型を `f` に変えると値を引き継ぎ、値の欄に `1e300` と打つと「float32 の範囲…」が出る。
6. 画像に PNG を選ぶ。**期待**: ボタンに画像が付く。拡張子を `.png` に変えた SVG(テキスト)を選ぶと「PNG / JPEG / GIF / WebP の画像だけを登録できます」が出る。
7. ボタンを `(2, 2)` などの端に置いてから格子の行数を減らす。**期待**: 「格子の外に出るボタンがあります: …」が出て、選択欄は元の行数に戻る。
8. 「保存」で保存する。**期待**: 「パッド … の保存を要求しました」が出て、実行モードへ戻すとボタンを押せる(送信ログに `origin: pad` で載る)。
9. ブリッジのプロセスを止めてからラベルを変える。**期待**: 欄の下に「ブリッジに接続していないため変更できません」が出て格子のボタンは変わらず、構造の操作(ボタンの追加など)では同じ理由が通知で出る。

## HID-406: 想定外の例外でブリッジを止めない(D-129)

自動テスト: `corepack pnpm test`(`ui-hub.test.ts` の投げるフレームへの `internal-error` の `notice` と接続の維持・投げる HTTP の処理への 500、`udp-transport.test.ts` の投げる OSC の記録と残りの処理)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

想定外の例外は通常の操作では起きないので、手動では「起きないこと」と「普段どおり動くこと」を確かめる。

1. `launchers\start-oscdesk-verify.ps1` で起動し、画面の操作・定義の保存・宛先の選び直しを一通り行う。**期待**: 普段どおり動き、ブリッジのウィンドウに `(ERROR, BRIDGE) Unexpected error while handling ...` が出ない。
2. 万一 `(ERROR, BRIDGE) Unexpected error while handling UI frame "<type>"` が出たら、ブリッジが動き続けていること(画面が切断されず、次の操作が通る)と、操作した画面に `internal-error` の通知が出ることを確かめ、ログの例外を Issue にする。

## HID-463: SPA の基盤と宛先パネル(D-138・D-139・D-140)

> (一部は D-175 で撤去した: 手順 2 の自動の走査、手順 5 の「更新」(いまは「探し直す」)、手順 11 の `PUT /surfaces/…`(いまは 404)。ほかの手順は今も使える)

> HID-463〜HID-472 の節の「NiceGUI 版と並べて確かめる」手順は、移行の途中(D-137)の記録。NiceGUI 版を撤去した後(D-162)は、NiceGUI 版の代わりに別のブラウザか別の端末で開いたもう 1 つの SPA で確かめる(状態の正はブリッジなので、見えるものは同じ)。

自動テスト: `packages/web-ui` の `bridge-link.test.ts`・`destinations-logic.test.ts`・`destinations-store.test.ts`・`app.dom.test.tsx`(happy-dom で画面との結線)、ブリッジの `browser-access.test.ts`・`config.test.ts`、`tests/e2e/web-ui.e2e.test.ts`(配信・gzip・304・Host と Origin の判定・`webUi.enabled: false`)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

1. 通常起動(`start-oscdesk.bat`)でブリッジを立ち上げる(Unity か mock-unity も)。**期待**: 起動ウィンドウの「接続先 URL(ブラウザ・スマホで開く):」の下に `http://<IP>:7080/` と `http://localhost:7080/` が出る(移行の途中は NiceGUI 版の `http://<IP>:8080` と並んで出ていた。D-162 で 8080 は無くなった)。`launchers\start-oscdesk-debug.bat`・`launchers\start-oscdesk-verify.ps1`・`launchers\start-oscdesk-touchosc.bat` でも同じ URL が出る
2. PC のブラウザで `http://<IP>:7080/` を開く。**期待**: 「OscDesk」と「ブリッジに接続中」(緑)、送信先パネルが出る。未走査なら自動で 1 回走査し、端末がネットワークごとに並ぶ。開発者ツールの Network で `app.js` が `Content-Encoding: gzip`(約 45 KB)で届き、読み込み直すと 304 になる。Console にエラーが出ない
3. 端末のチェックを押す。**期待**: 押した直後にチェックが付き(応答を待たない)、上の「いま送っている宛先」に端末が加わる。同時に開いた NiceGUI 版の送信先パネルにも同じ選択が出る(状態の正はブリッジ)。SPA を読み込み直しても選択が残る。NiceGUI 版で選択を変えると SPA にも反映される
4. 「全てのデバイス」・ネットワークの「このネットワークの全てのデバイス」・子の端末を付け外しする。**期待**: 親を付けると子にもチェックが付き、子を外すと親が外れて残りが個別の選択になる(NiceGUI 版と同じ。D-089)。何も残らない外し方は「送信先を 1 台以上選んでください」が出て送られない
5. 検索欄に `\.2\d$` のような正規表現を打つ。**期待**: 一致する端末だけが残り、一覧が配り直されても(「更新」で走査し直す)入力とカーソルが消えない。`(` だけを打つと「正規表現として読めないため、文字どおりに探しています」が出る
6. 端末の ✎ で名前を付けて「決定」を押す。**期待**: 一覧の名前が変わり、ダイアログが閉じる。NiceGUI 版にも同じ名前が出る
7. スマホ(同じ LAN)で `http://<IP>:7080/` を開き、チェックを押す。**期待**: 指で押しやすい大きさで、押した直後にチェックが付く
8. ブリッジのウィンドウを閉じる(またはブリッジだけを止める)。**期待**: SPA の帯が「ブリッジに接続していません(再接続を試みています)」になり、操作が無効になる。ブリッジを起動し直すと自動で「ブリッジに接続中」に戻る
9. PC の SPA の「ネットワーク」タブ(移行の途中は NiceGUI 版の同じタブ)で、接続してよいブラウザの範囲からスマホのアドレスを外して保存する。**期待**: スマホの SPA の帯が赤字で「このブラウザは接続してよいブラウザの範囲の外です…」になる。スマホで読み込み直すと、日本語の案内つきの 403(`このブラウザ(接続元 …)からは OscDesk に接続できません。…`)が出る。範囲を戻すと、開いたままの SPA は自動でつながり直す
10. DNS の再束縛に当たる名前で開けないこと: PC で `http://127.0.0.1.nip.io:7080/`(外の DNS が 127.0.0.1 を返す名前。社内のネットワークで引けなければ hosts に `127.0.0.1 oscdesk-rebind.test` を足して `http://oscdesk-rebind.test:7080/`)を開く。**期待**: `OscDesk はこの名前(…)では開けません。…` の 403 が出て、ブリッジのウィンドウに `Rejected a request with an unexpected Host` が出る。`http://localhost:7080/` と `http://<この PC の名前>:7080/` は開ける。`curl -H "Host: evil.example" http://127.0.0.1:7080/surfaces` も 403 になる
11. ほかのサイトのページから操作できないこと: 別のポートで立てた簡単な http ページの開発者ツールのコンソールで `new WebSocket('ws://<IP>:7080/')` と `fetch('http://<IP>:7080/surfaces/x.json', { method: 'PUT', body: '{}' })` を実行する。**期待**: どちらもブリッジに断られる(ブリッジのウィンドウに `Rejected browser-originated WebSocket handshake` / `Rejected browser-originated HTTP request`)。SPA(`http://<IP>:7080/`)の操作は影響を受けない
12. 設定で SPA を止められること: `config/oscdesk.config.json` を写した一時の config に `"webUi": { "enabled": false }` を足して `launchers\start-oscdesk.ps1 -ConfigPath <その config>` で起動する。**期待**: 起動ウィンドウに SPA の URL が出ず、`http://<IP>:7080/` は 404。ブリッジの WebSocket はそのまま使える(移行の途中は NiceGUI 版をそのまま使えることを確かめていた。D-162 の後はブラウザの UI が無くなるので、この設定は WebSocket のクライアントだけで使う構成向け)

## HID-464: SPA の主画面(D-141・D-142・D-143)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `packages/web-ui` の `surface-logic.test.ts`(値の手触り・エコーの照合・入力の検証・行の並び)・`surface-store.test.ts`(フレームの取り込み・送信・まとめ送り・ロック・切断)・`surface.dom.test.tsx`(happy-dom で画面との結線)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

準備: 部品の種類が揃った定義(スライダー・スイッチ・選択・入力欄・`optionsFrom` の選択・trigger・`standalone: false` の trigger・ヒント color の組み合わせの型・知らないヒントの組み合わせの型・アクション・`keysFrom.source: "ui"` のレコード表(一括トグル・行のアクション・表のアクション)・Unity の一覧から行ができる trigger のレコード・2 つ以上の画面)を採用し、要求を持つ一覧に答える mock-unity(`--options-reply <要求>|<一覧のアドレス>|<名前>...`)とブリッジを起動する。SPA(`http://<IP>:7080/`)を 2 つ(別のブラウザか端末で)並べて開く(移行の途中は SPA と NiceGUI 版の `:8080` を並べていた。以下の「NiceGUI 版」はもう 1 つの SPA と読む)。

1. SPA を開く。**期待**: 「定義待ち…」の後に定義の見出しと「定義: <名前>(N 件, rev R)」が出て、NiceGUI 版と同じ並び(行の中の幅の比・折りたたみのグループ・画面のタブ)で部品が出る。画面が 1 つならタブは出ない。スマホ幅(390px)でもページに横スクロールが出ない(レコード表は表の中だけが横にスクロールする)
2. スライダーを掴んで動かす。**期待**: 動かしている間 Unity(mock-unity)へ 30 Hz 以下で値が届き、離すと最後の値が届く。NiceGUI 版の同じスライダーが動き、無効になって「操作中: <ブラウザと端末の種類>」が出る。離すと NiceGUI 版の無効が解ける。逆に NiceGUI 版で掴んでいる間は SPA のスライダーが無効になり「操作中: <IP>」が出る
3. スイッチ・選択・trigger のボタンを押す。**期待**: それぞれ 1 回ずつ届く。`standalone: false` の trigger は押せない
4. 入力欄にフォーカスして値を打ち、Enter を押す。**期待**: Enter で 1 回だけ届く。打っている間に NiceGUI 版で同じ値を変えても、SPA の欄の打ちかけの文字は書き換わらない(フォーカスを外すと届いた値に揃う)。範囲の外の値を打ってフォーカスを外すと送らずに元の値へ戻り、「形式不正のため送信しませんでした」が出る
5. 色の部品で色を決める。**期待**: 決めたときに RGB(A)の 1 つの値として届く。知らないヒントの組み合わせの型は、どのフィールドを動かしても全フィールドが 1 つの値で届く
6. アクションのボタンを押す。**期待**: 対象が 1 つのまとめ送りで届き、「「<ラベル>」を送信しました(N 件を確認)」が出る。mock-unity を止めて押すと 2 秒後に「… 件のエコーを確認できませんでした」が出る
7. 「一覧を更新」と選択の横の「Sync」を押す。**期待**: 「Unity に一覧を要求しました…」が出て、`optionsFrom` の選択の候補に mock-unity の名前が加わる。候補に無い値は「<値>(一覧に無い)」で残る
8. レコード表の下の欄に名前を打って「追加」を押す(2 行)。**期待**: 行が加わり、欄が空く。同じ名前・上限を超える追加は理由が出て送らない。名前の欄を書き換えて Enter で改名される。× → 「「<名前>」を削除」で消える。どれも NiceGUI 版にも同じく出る
9. 行の欄を変える。**期待**: 行の全フィールドが 1 つの行として届く。欄を操作している間、NiceGUI 版のその行が無効になり「操作中: …」が出る
10. 一括トグル・行のアクション・表の右のアクションを押す。**期待**: 一括トグルは全行に、行のアクションはその行に、表のアクションは表示中の全行にまとめ送りで届く。行の値が混在しているとき一括トグルはオフで「一部オン」が出る
11. 別の画面のタブへ移り、Unity の一覧から行ができる trigger のレコードの「送信」を押す。**期待**: その行が届く。タブを戻しても打ちかけの入力欄や開いたグループはそのまま
12. ブリッジを止めて起動し直す。**期待**: 止めている間 SPA の部品は無効になる。つながり直すと定義・保持値・一覧が戻る。NiceGUI 版の編集モードで定義を保存して採用し直すと、SPA の画面が新しい定義で作り直される(同じ内容の再採用では作り直されず、操作中の部品はそのまま)

## HID-465: SPA の編集モード(D-144)

> (D-175 で撤去した機能。手順は記録として残す)

自動テスト: `packages/web-ui` の `editor-logic.test.ts`・`editor-store.test.ts`・`editor.dom.test.tsx`(`corepack pnpm test` の unit)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

1. `.\launchers\start-oscdesk-verify.ps1 -Sample records-ui-keys -Name demo -Reset -Mock` で起動し、PC のブラウザで `http://<IP>:7080/`(SPA)を 2 つ(別のブラウザかタブで)開く(移行の途中は 2 つ目が NiceGUI 版の `:8080` だった。以下の「NiceGUI 版」はもう 1 つの SPA と読む)。SPA の「編集モード」のチェックを入れる。**期待**: 採用中の定義の作業コピーが開き、「画面: …」の下に配置の木、「パラメータ」「レコード(編集は JSON で行います)」の一覧が出る。パラメータの行に OSC のアドレスが出る。保存名の欄に採用中の定義の名前が入る
2. 部品の ↑ / ↓・「横並び」・「グループ化」・「解く」・幅・「閉じて開始」・× を順に操作する。**期待**: どれも押した直後に木が変わり、「保存していない変更があります」になる。「作業コピーの JSON」を開くと同じ変更が見える。一番下の部品の「横並び」は「変更できません: 後ろに並べる部品がありません」が出て、木は変わらない(幅の select も元の値に戻る)
3. 「パラメータを追加」で最小に `abc` を入れて OK を押す。**期待**: 「保存できません: 最小 は数値で入力してください」が出て、ダイアログは開いたまま。最小と最大を数で入れて OK を押す。**期待**: ダイアログが閉じ、パラメータの一覧と「未配置のパラメータ」に出る。「… を置く」で最初の画面の末尾に部品が置かれる
4. 既存のパラメータの「編集」で id を変えて OK を押す。**期待**: 木の部品が新しい id を指したまま残る。組み合わせの型のパラメータ(あれば)の「編集」は「組み合わせの型のパラメータはこのフォームでは編集できません…」が出て開かない
5. 「ダウンロード」した定義を「アップロード」する。**期待**: 「アップロードした定義を作業コピーに読み込みました。保存すると採用されます」。壊れた JSON は「JSON として読めません: …」、定義として不正なもの(`screens` を数値にしたものなど)は「定義として不正です: …」が出て、作業コピーは変わらない
6. 保存名を変えて「保存」を押す。**期待**: 「<名前> の保存を要求しました」が出て、少し後に「採用中の定義と同じです」になる。NiceGUI 版の画面も新しい定義に替わる。保存名に空白を入れると「保存名は英数字で始まる…」が出て送らない
7. SPA で何か変更してから、NiceGUI 版の編集モードで別の変更を保存する。**期待**: SPA に「編集を始めたあとに、別の端末などが定義を保存しました…」が出て、SPA の「保存」で「別の端末などが先に定義を保存しています。上書きして保存しますか?」を確かめる。SPA を未編集にしておくと、NiceGUI 版の保存がそのまま SPA の作業コピーに反映される
8. 「保存済み」で別の定義を選んで「読み込み」を押す。**期待**: 未編集なら作業コピーと保存名がその定義に替わる
9. 変更してから「編集を終える」を押す。**期待**: 「保存していない変更があります。破棄して編集モードを閉じますか?」が出る。「編集を続ける」で戻り、「破棄する」で閉じる
10. ブリッジのプロセスを止めてから部品を動かす。**期待**: ボタンが無効になる。答えを待つ間に切れたときは「変更できません: ブリッジとの接続が切れました」が出て、作業コピーは変わらない
11. スマホ(同じ LAN)で SPA の編集モードを開く。**期待**: 行のボタンが折り返して指で押せる大きさで並び、横にはみ出さない

## HID-466: SPA の OSC パッドと送信ログ・通知履歴のドロワー(D-147・D-148)

> (一部は D-175 で撤去した: 版 1 の OSC パッドの画面(手順 1〜11・13)。送信ログ・通知履歴のドロワー(手順 12)は今も使える)

自動テスト: `packages/web-ui` の `osc-pad-store.test.ts`・`sent-log-logic.test.ts`・`osc-pad.dom.test.tsx`(happy-dom で画面との結線)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

1. `launchers\start-oscdesk-verify.ps1`(mock-unity つき)で起動し、SPA(`http://<IP>:7080/`)を 2 つ(別のブラウザか端末で)並べて開く(移行の途中は 2 つ目が NiceGUI 版の `:8080` だった。以下の「NiceGUI 版」はもう 1 つの SPA と読む)。**期待**: SPA の送信先パネルの下に「OSC パッド」が出る。採用中のパッドがあれば NiceGUI 版と同じボタンが同じ位置・色で並び、無ければ「パッドがありません。…」が出る
2. SPA で「パッドを編集」をオンにし、空きマス(+)を押す。**期待**: ボタンが足され、選ばれた状態(黄色の枠)になって格子の下に Inspector(「ボタン (b1)」)が出る。見出しに「未保存の変更があります」が出る
3. Inspector のアドレスに `/sys/x` と打つ。**期待**: 打った文字は欄に残り、欄の下に赤字で `/sys と /oscdesk は予約されています` が出る。`/fx/fire` に直すと理由が消え、マスの補助表示が `/fx/fire` に変わる。ラベルを打つとマスの文字がすぐ変わる
4. 「引数を追加」を押し、型 `i` の値に `1.5` と打つ。**期待**: 欄の下に「整数を入力してください」が出る。`3` に直すと消える。型を `f` に変えると値が `3.0` で出る。↑ ↓ ✕ で並べ替え・削除できる
5. 「外観(任意)」を開いて背景色を選ぶ・「画像を選ぶ」で 256 KiB 以下の PNG を選ぶ。**期待**: マスの色・画像がすぐ変わる。256 KiB を超える画像は「画像は 256 KiB までです」が出て送られない
6. 「コピー」→ 別のボタンを選んで「貼り付け」。**期待**: 貼り付け先がコピー元と同じラベル・アドレス・引数・外観になる(id と位置は変わらない)。格子の上の案内に「「…」の設定をコピー済みです」が出る
7. 保存名に `take-01` と打って「保存」を押す。**期待**: 「パッド take-01 の保存を要求しました」が出て、「未保存の変更があります」が消え、見出しが「編集中: take-01」になる。NiceGUI 版の OSC パッドのタブにも同じパッドが出る
8. ラベルを変えてからスイッチをオフにする。**期待**: 「保存していない変更があります。破棄して実行モードへ戻りますか?」が出る。「やめる」で編集モードのまま、「破棄する」で保存済みのパッドの表示に戻る
9. 編集していない状態で、NiceGUI 版からパッドを保存し直す(または別のパッドへ切り替える)。**期待**: SPA の作業コピーが追従する。SPA で編集した後に同じことをすると、作業コピーは残り「別の端末などがパッドを保存・切り替えました。保存すると上書きします」が出て、保存で上書きの確認が出る
10. 実行モードでボタンを押す(PC はクリック、スマホはタップ)。**期待**: 押した瞬間にマスが沈み、mock-unity のウィンドウに登録したアドレスと引数が届く。長押しでメニューや文字選択が出ない
11. 実行モードで格子の行数を減らす。**期待**: その画面の表示だけが変わり(「(この画面の表示だけ。保存しません)」)、外に出たボタンの数が「表示の外に N 個のボタンがあります」で出る。NiceGUI 版の格子は変わらない
12. 右上の「ログ」を押す。**期待**: 右からドロワーが開き、送信ログに 10 で押した記録が契機「OSC パッド」で新しい順に出る。NiceGUI 版のスライダーを動かすと、開いたまま記録が増える。「通知履歴」に切り替えると、この画面に出た通知(パッドの保存の要求、宛先パネルの警告など)が新しい順に出る。「消去」で空になる。読み込み直すと通知の履歴は消え、送信ログはブリッジの記録で出直す
13. ブリッジを止めてから起動し直す。**期待**: SPA がつなぎ直すとパッドと送信ログを取り直す(ブリッジの再起動前に描いたボタンの押下は「パッドのボタンを送れませんでした: …」で断られず、取り直した版で送られる)

## HID-467: SPA の設計図・プロジェクト・「新しい一覧があります」(D-150・D-151・D-152)

> (D-175 で撤去した機能。手順は記録として残す。プロジェクトの書き出し・読み込みは「同期」のタブに移った。いまの手順は HID-491 の節)

自動テスト: `packages/web-ui` の `project-logic.test.ts`・`project-store.test.ts`・`blueprint-logic.test.ts`・`pending-options-logic.test.ts`・`project-panels.dom.test.tsx`(happy-dom で画面との結線)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

1. `launchers\start-oscdesk-verify.ps1` で起動し(mock-unity と検証用の定義が入る)、SPA(`http://<IP>:7080/`)を 2 つ(別のブラウザか端末で)並べて開く(移行の途中は 2 つ目が NiceGUI 版の `:8080` だった。以下の「NiceGUI 版」はもう 1 つの SPA と読む)。**期待**: SPA に「プロジェクト」と「設計図」のパネルが出る。設計図には mock-unity の PC が「<PC 名>(<IP>)」「N 項目・受信 <時刻>」「一致」で並ぶ(NiceGUI 版の「設計図」タブと同じ内容)
2. SPA の「設計図を取り直す」を押す。**期待**: 受信の時刻が新しくなる(ブリッジのウィンドウや送信ログに `/sys/catalog/request` が出る)
3. SPA で PC の「この設計図から画面を作る」を押す。**期待**: 通知に「設計図の画面「blueprint-…」を採用しました」が出て、ボタンが「表示中」になる。NiceGUI 版の画面も設計図の画面に替わる(主画面は HID-464 の SPA か NiceGUI 版で確かめる)。存在しない PC を指すと(mock-unity を止めてブリッジを再起動した直後など)「設計図から画面を作れません: …」が出る
4. 「書き出す」を押す。**期待**: ブラウザが `<定義名>-<年月日-時分秒>.oscdesk-project.json` を保存し、「プロジェクトを書き出しました(定義「…」・パッド「…」)」が出る。ファイルは字下げされた JSON で、NiceGUI 版で書き出したものと同じ内容(`exportedAt` を除く)
5. 画面上部の「編集モード」を入れる。**期待**: 「読み込む」が出る(切ると消える)
6. 「読み込む」で手順 4 のファイルを選ぶ。**期待**: 「プロジェクトを読み込みますか?」のダイアログに、書き出した日時・定義と保持値の件数・採用中の定義の名前・パッドの名前とボタンの数が出る(NiceGUI 版のダイアログと同じ文言)。「やめる」で何も変わらない
7. もう一度選んで「読み込む」を押す。**期待**: 「プロジェクトの読み込みを要求しました」の後に「プロジェクトを読み込みました(…)。保持値はまだ Unity へ送っていません」が出て、「読み込んだプロジェクトの保持値を、まだ Unity へ送っていません(MM/DD HH:MM に読み込み)…」の帯と「Unity へ送る」が出る。NiceGUI 版にも同じ帯が出る
8. 帯の「Unity へ送る」→「送る」を押す。**期待**: 「保持値の送信を要求しました」が出て、SPA と NiceGUI 版の帯が消え、送信ログに再送(resend)が並ぶ
9. 読めないファイルを選ぶ: 空のテキストファイル・`[1]` だけのファイル・サーフェス定義のファイル(`surfaces/*.json`)。**期待**: それぞれ「プロジェクトを読み込めません: JSON として読めません…」「…JSON のオブジェクトではありません」「これはサーフェス定義のファイルです…」が出て、ダイアログは出ない。同じファイルを続けて選び直せる
10. mock-unity の一覧を変える(検証用の定義の一覧を持つ PC で、mock-unity の一覧の応答を変えて「一覧を更新」するか、`mock-unity` を別の一覧で起動し直す)。**期待**: SPA の上部に「新しい一覧があります」が出て、一覧を使う欄の名前と「<宛先> の一覧が変わりました(追加: …/削除: …)」が並ぶ(NiceGUI 版と同じ)。「反映」でその一覧が、「すべて反映」で全部が反映され、SPA と NiceGUI 版の両方から表示が消える
11. ブリッジを止める。**期待**: 書き出し・読み込み・取り直しのボタンが無効になり、書き出しの応答を待っていれば「ブリッジとの接続が切れたため、プロジェクトを書き出せませんでした」が出る。ブリッジを起動し直すと設計図の一覧と帯が配り直される

## HID-468: SPA のネットワークのタブと、ブリッジだけによるブラウザの判定(D-153・D-154)

自動テスト: `packages/web-ui` の `network-logic.test.ts`・`network-store.test.ts`・`network-panel.dom.test.tsx`(happy-dom で結線)、ブリッジの `surface-core.test.ts`(`hello.peer`)、`wire-samples.json`(移行の途中は TS と Python、D-162 からは TS だけ)、`tests/e2e/web-ui-network.e2e.test.ts`(SPA の接続の送信元での締め出し・範囲の外のブラウザのページと WebSocket の 403・範囲を狭めたときの切断)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。許可リストは認証の代わりではない(同じ LAN の機器はアドレスを名乗り直せる)。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

用意: サーバー PC(ブリッジ)と、同じ LAN の別の端末を 2 台(スマホ A・B など)。各端末の IP を控える。

1. 通常起動(`start-oscdesk.bat`)で立ち上げ、サーバー PC で `http://localhost:7080/`、スマホ A で `http://<サーバー PC の IP>:7080/` を開く。**期待**: 送信先パネルの下に「ネットワーク」が出る。「状態: 保存していません(既定のまま)」、サーバーが使うネットワークは「すべてのネットワーク」、ターゲットがいる範囲は空(「自動」)、接続してよいブラウザの範囲は `0.0.0.0/0` と `::/0`。「このブラウザ」にスマホ A の IP が出る(サーバー PC では `127.0.0.1`)。サーバー PC の SPA の「ネットワーク」タブと同じ値(移行の途中は NiceGUI 版の `:8080` とも比べていた)
2. **自分を締め出す変更は断られる**: スマホ A の SPA で、接続してよいブラウザの範囲を `10.255.255.0/24` だけにして「保存して適用」を押す。**期待**: 画面は先に予告しない(D-153)。通知「ネットワークの設定を変更できません: この変更をすると、操作しているブラウザ(<スマホ A の IP>)が接続できなくなります」が出て、入力した値は残り、設定は変わらない(サーバー PC の SPA と NiceGUI 版も元のまま)。「元に戻す」で入力がブリッジの設定に戻る
3. **許可リストで絞る**: スマホ A の SPA で範囲を消し、「このブラウザを足す」を押して(範囲にスマホ A の IP が入る)保存する。**期待**: 全ブラウザ(SPA と NiceGUI 版)の「状態」が「保存済み」になり、範囲が `<スマホ A の IP>/32` になる。スマホ B で `http://<サーバー PC の IP>:7080/` を開くと、日本語の案内つきの 403(`このブラウザ(接続元 …)からは OscDesk に接続できません。…`)になる。スマホ B で先に SPA を開いていた場合は、保存した直後に帯が赤字の「このブラウザは接続してよいブラウザの範囲の外です…」になり、操作が無効になる。ブリッジのウィンドウに `Closed N WebSocket connection(s) outside the allowed browser range` / `Rejected an HTTP request from …` が出る
4. **localhost は常に通る**: サーバー PC の SPA(`http://localhost:7080/`)で範囲を空にして保存する。**期待**: 保存できる。スマホ A の SPA も範囲の外の帯になり、読み込み直すと 403。サーバー PC からは操作を続けられ、「すべて許可」→「保存して適用」で戻すと、スマホ A・B の開いたままの SPA は自動でつながり直す
5. **ほかのブラウザの保存と入力中の値**: スマホ A とサーバー PC で SPA のネットワークを開く。スマホ A で範囲を書きかけのまま、サーバー PC でターゲットがいる範囲を変えて保存する。**期待**: スマホ A の書きかけの値は消えない。そのままスマホ A で保存すると、通知「ほかのブラウザが先に設定を変えました…」が出て入力は残る。もう一度「保存して適用」を押すと通る(確かめた上での上書き)
6. **サーバーが使うネットワーク**: SPA でラジオから LAN の NIC(例 `Ethernet (192.168.1.10)`)を選んで保存する。**期待**: SPA の帯は「ブリッジに接続中」のまま切れない。Unity(または mock-unity)がその NIC のネットワークにいれば送受信が続く(手順は HID-374 の 6・7 と同じ)。「すべてのネットワーク」に戻す
7. **不正な入力**: ターゲットがいる範囲に `abc` を書いて保存する。**期待**: 通知「ターゲットがいる範囲「abc」は IPv4 の CIDR(例 192.168.1.0/24)ではありません」が出て、設定は変わらない
8. ブリッジを止める。**期待**: 「保存して適用」が押せなくなり、「ブリッジに接続していない間は保存できません。」が出る。起動し直すと戻る

## HID-472: SPA の画面の枠(タブ)・初期の要求の一本化・編集モードの切り替えの一本化(D-155〜D-157)

> (一部は D-175 で撤去した: タブの並び・編集モード・定義・一覧の手順。いまのタブは HID-489・HID-491 の節)

自動テスト: `packages/web-ui` の `app-shell.dom.test.tsx`(main.tsx と同じ組み立て(`stores.ts`)ですべてのパネルを描き、初期の要求が 1 回ずつ・通知が 1 件ずつ・タブの切り替え・狭い画面の送信先のタブ・定義が無いときの案内・「新しい一覧があります」への経路)、`bridge-link.test.ts`(hello の後の初期の要求)、`surface-store.test.ts`(定義が無いことと待っていることの区別)、`editor.dom.test.tsx`(画面上部のスイッチだけで入り切りし、破棄の確認の間はオンのまま)、`osc-pad.dom.test.tsx`(Space でページがスクロールしない。HID-476)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

1. `launchers\start-oscdesk-verify.ps1 -Mock` で起動し、PC のブラウザ(幅 1280px 程度)で `http://<IP>:7080/` を開く。**期待**: 上に「OscDesk」・接続の状態・「編集モード」、その下に「主画面」「OSC パッド」「設計図」「ネットワーク」のタブ。送信先は右側に出続ける(タブには無い)。主画面に定義の部品が出る。ブラウザのタブにアイコンが出て、開発者ツールの Console と Network に 404(`favicon.ico`)もエラーも出ない
2. 主画面の部品を操作する(スライダー・トグル)。**期待**: 送信ログ(右上の「ログ」)に送ったメッセージが並ぶ。同時に開いた NiceGUI 版にも同じ値が出る
3. 「OSC パッド」「設計図」「ネットワーク」のタブを順に開き、「主画面」に戻る。**期待**: 選んだタブの中身だけが出る。主画面で開いたグループ・画面のタブや打ちかけた入力欄の文字は、タブを替えても消えない
4. 画面上部の「編集モード」を入れる。**期待**: 「主画面」のタブに「定義の編集」(採用中の定義の木)と、プロジェクトの「読み込む」が出る。編集のパネルに別の「開く」のスイッチは無い。部品を 1 つ動かしてから「編集モード」を切る。**期待**: 「保存していない変更があります。破棄して編集モードを閉じますか?」が出て、スイッチはオンのまま。「編集を続ける」で戻り、「破棄する」で閉じる
5. 一覧の変わる定義で(HID-467 の手順 10 と同じ用意)主画面の「一覧を更新」か欄の Sync を押す。**期待**: 「Unity に一覧を要求しました…」が出て、一覧が初報と違えば主画面の上に「新しい一覧があります」が出る。ほかのタブを見ている間は「主画面」のタブに印(●)が付く。「反映」で表示が変わり、印が消える
6. スマホ(幅 390px 程度)で同じ URL を開く。**期待**: タブが折り返して全部見え(「送信先」のタブが加わる)、横にスクロールしない。「送信先」のタブで端末を選べる。通知が出ている間にページの一番下までスクロールすると、一番下のボタンが通知の上に出て押せる(通知に重ならない)
7. OSC パッドのボタンを Tab キーで選び、Space を押し続ける。**期待**: 1 回だけ送られ、ページはスクロールしない(HID-476)
8. 採用中の定義が無いブリッジ(作業フォルダに `surfaces/` が無い・設定の `surfaces.defaultName` の定義が無い)で SPA を開く。**期待**: 主画面が「定義待ち」のままにならず、「採用中の定義がありません。「編集モード」で定義を作るか…」と出る。「設計図」タブで設計図から画面を作るか、編集モードで保存すると、主画面にその定義が出る
9. ブリッジを止めて起動し直す。**期待**: SPA が自動でつながり直し、主画面・OSC パッド・設計図・送信先がそれぞれ配り直される(ブリッジのウィンドウやデバッグ起動の診断ログで、つなぎ直しごとの `surfaceRequest` と `osc.padRequest` が 1 回ずつ)
## HID-471: SPA の「再送」タブとヘッダーの Unity の接続状態(D-158)

> (一部は D-175 で撤去した: 「再送」タブと `resend`。ヘッダーの Unity の接続状態は今も確かめられる)

自動テスト: `packages/web-ui` の `unity-link-logic.test.ts`(到達・RTT・連続喪失と、拒否・結果の文言)、`unity-link-store.test.ts`(`link` の保持・ブリッジとの切断で捨てる・`resend` / `reconcile` の送信・切断中の警告・`resend-rejected` / `reconcile-rejected` / `reconciled` の通知)、`resend.dom.test.tsx`(ヘッダーの表示と喪失・タブの行と送信・切断で空にする)、`app-shell.dom.test.tsx`(タブの並び・通知が code ごとに 1 件)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

1. `launchers\start-oscdesk-verify.ps1 -Mock` で起動し、PC のブラウザで `http://<IP>:7080/` を開く。**期待**: 上の「ブリッジに接続中」の隣に「Unity 接続中 (N ms, 連続喪失 0 回)」が緑で出る。タブは「主画面」「OSC パッド」「設計図」「再送」「ネットワーク」の順
2. 「再送」タブを開く。**期待**: 説明の下に「全台へ再送」と、宛先ごとに 1 行(「再送」・宛先名・RTT と連続喪失・「主系 / 接続中」)。宛先パネルで送信先を増やすと行が増える(主系が先頭)
3. 主画面で部品を 1 つ動かしてから、ある宛先の「再送」を押す。**期待**: 右上の「ログ」の送信ログに契機「再送」でその宛先への送信が並ぶ。「全台へ再送」ではすべての宛先へ並ぶ
4. (「記録に合わせる」は生成の記録と一緒に撤去した。HID-487・D-169。行に出ないことを確かめる)
5. mock-unity を止め、`--fault silent` で起動し直す(pong を返さない)。**期待**: 数秒でヘッダーが「Unity 未接続 (RTT …, 連続喪失 N 回)」(赤)に変わり、「再送」タブのその宛先が「主系 / 未接続」と連続喪失の回数を出す。mock-unity を通常どおり起動し直すと「接続中」に戻る
6. ブリッジを止める。**期待**: ヘッダーが「Unity 未確認」(灰)になり、「再送」タブは「宛先がまだありません(ブリッジの接続待ち)」になる。ブリッジを起動し直すと、つながった直後に Unity の状態と宛先の行が戻る
7. スマホ(幅 390px 程度)で開く。**期待**: ヘッダーの Unity の状態が折り返して見え、「再送」タブの行のボタンが押せる。横にスクロールしない

## HID-479: SPA の右の列の幅のつまみと、OSC パッドの Inspector を右の列に出す配置(D-159・D-160・D-161)

> (一部は D-175 で撤去した: 版 1 の OSC パッドの Inspector と「主画面」のタブ(D-170)。右の列の幅のつまみの手順は今も使える)

自動テスト: `packages/web-ui` の `aside-width-logic.test.ts`(上下限・指の位置から幅・保存と読み出し・保存領域が例外を出すとき・矢印キー)、`layout.dom.test.tsx`(つまみを引いて幅が変わり上限で止まる・離したときに覚えて開き直すと戻る・左ボタン以外は掴まない・矢印キー・狭い画面ではつまみが無い・Inspector が右の列に出て送信先は隠れるだけ・ほかのタブで送信先へ戻る・閉じると送信先へ戻る・狭い画面では格子の下)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

1. `launchers\start-oscdesk-verify.ps1 -Mock` で起動し、PC のブラウザ(幅 1280px 程度)で `http://<IP>:7080/` を開く。**期待**: 本体と右の送信先の間に縦の線(つまみ)がある。線に乗るとカーソルが左右の矢印になり、薄い青になる
2. つまみを左へ引く。**期待**: 送信先が広がり、本体が 360px 程度まで縮んだところで止まる。右へ引くと送信先は 260px で止まる。離してからページを読み込み直すと、同じ幅で出る。タッチの画面(またはブラウザの開発者ツールのタッチの模擬)で引いてもページはスクロールせず、幅が変わる。つまみを Tab キーで選び、左右の矢印キーで幅が 16px ずつ変わる
3. 広げたままウィンドウを 1000px 程度まで縮める。**期待**: 本体が潰れず、送信先が本体に 360px を残す幅まで縮む。960px 未満にすると送信先は「送信先」のタブに移り、つまみは消える
4. 幅 1280px で「OSC パッド」のタブを開き、「パッドを編集」を入れる。**期待**: 案内が「格子のボタンを押すと、送信先の場所(Inspector)で編集できます…」になり、送信先は出たまま。格子のボタンを押す。**期待**: 右の列が「OSC パッドのボタン」の Inspector に替わり、格子の幅は変わらない(格子の下に Inspector は出ない)。下の段のボタンを選んでページを下へスクロールしても、Inspector は画面の中に残る
5. Inspector でラベルを変えてから「主画面」のタブへ移る。**期待**: 右の列は送信先に戻る(送信先で選んでいた端末・検索の文字はそのまま)。「OSC パッド」へ戻ると同じボタンの Inspector が出て、変えたラベルが残っている。Inspector の × を押すと送信先へ戻り、ボタンの選択が外れる
6. スマホ(幅 390px 程度)で同じ手順 4 を行う。**期待**: 案内は「格子の下(Inspector)」で、Inspector は格子の下に出る(D-147 のまま)。横にスクロールしない
7. 幅 1280px で Inspector のアドレスに `/sys/x` と打つ。**期待**: 欄の下に「/sys と /oscdesk は予約されています」が出る。「主画面」へ移って「OSC パッド」へ戻る、またはウィンドウを 960px 未満に縮めて Inspector を格子の下へ移す。**期待**: 欄は `/sys/x` のままで、理由も下に残る(直前の正しいアドレスに戻らない)。× で閉じて選び直すと、作業コピーの値に戻る(D-161)
8. 幅 1280px の「主画面」で、送信先の端末の「名前を付ける」(鉛筆)を押す。**期待**: ダイアログの暗い背景がタブの帯と右上の「ログ」も覆い、ダイアログを閉じるまでタブも「ログ」も押せない。編集モードの確認・プロジェクトの読み込みの確認も同じように最前面に出る(D-161)

## HID-469: NiceGUI 版の撤去と、ブリッジ 1 プロセスの起動(D-162)

> (一部は D-175 で撤去した: 手順 4 のタブの並び(いまは HID-491 の節)。ほかの手順は今も使える)

自動テスト: `corepack pnpm test`(Node だけで動き、Python の有無で結果が変わらない)。`tests/guards/test-roots.test.ts`(残った Python のテストを名前を挙げて落とす)・`tests/scripts/overlays.test.ts`(残った Python のテストを見つける・見本の画面のテスト `overlay-sample-ui.test.ts` が unit で走る)・`packages/bridge/src/app/config.test.ts`(`ui` を外して警告する)・`main.test.ts`(`--ui-port` を読み捨てて警告する)・`network-settings.test.ts`(取り消された後に届いた要求を断る・`browser` を断る)・`tests/e2e/network-settings.e2e.test.ts`・`protocol/wire-samples.json` の `upstream-network-settings-set-retired-browser`。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** ブラウザは開発用のもの(Playwright の Chromium など)か、検証に使ってよいものを使う。

1. `packages/nicegui-ui/.venv` が無い状態(クローンし直した直後や、撤去前の `.venv` を消した後)で、`.\launchers\start-oscdesk.ps1 -CheckOnly` を実行する。**期待**: 「環境の確認: 揃っています。」が出て終了コード 0(`$LASTEXITCODE`)。Python の仮想環境のことは出ない。`launchers\start-oscdesk-debug.ps1` / `-touchosc.ps1` / `-verify.ps1` に `-CheckOnly` を付けても同じ。`py -3` の無い PC でも同じ結果になる
2. 直下の `start-oscdesk.bat` をダブルクリックする。**期待**: ブリッジだけが起動し、「接続先 URL(ブラウザ・スマホで開く):」の下に `http://<この PC の LAN の IP>:7080/` と `http://localhost:7080/  (この PC から)` が出る。8080 の URL は出ない。別の PowerShell で `netstat -aon | findstr ":8080"` を実行して、8080 で何も待ち受けていないことを確かめる(7080・7091 は node.exe が待ち受ける)。タスクマネージャーに `oscdesk_ui` の python.exe が無い
3. 撤去前に起動して残った NiceGUI 版(`python -m oscdesk_ui`)のプロセスがある PC では(任意)、手順 2 の起動で「前回の起動で残っていたプロセスを停止しました: python.exe PID …」が出て、8080 が空く
4. 手順 2 の URL をこの PC と同じ LAN のスマホで開き、タブを順に開く(主画面・OSC パッド・設計図・再送・ネットワーク。狭い画面では送信先もタブ)。**期待**: どのタブも中身が出て、Console にエラーが出ない。主画面の部品を操作すると Unity(または mock-unity)へ届き、エコーで確定する
5. `config/oscdesk.config.json` を写した一時の config に `"ui": { "host": "0.0.0.0", "port": 8080 }` を足し、`launchers\start-oscdesk.ps1 -ConfigPath <その config>` で起動する。**期待**: 起動ウィンドウに `(WARN, BRIDGE) config "ui" is ignored: …(D-162)…` が出て、起動は止まらず手順 2 と同じ URL が出る。ブリッジを直接 `node packages/bridge/dist/oscdesk-bridge.js --config config/oscdesk.config.json --ui-port 8080` で起動したときは `(WARN, BRIDGE) --ui-port is ignored: …` が出て起動する。どちらも READY 行(`OSCDESK_BRIDGE_READY {...}`)に `uiHost`・`uiPort` が無い
6. WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)で、最初に届く `networkSettings` の `revision` を使って `{"v":1,"type":"networkSettingsSet","revision":<版>,"targetInterface":null,"targetRanges":[],"allowedBrowsers":["0.0.0.0/0","::/0"],"browser":"192.168.1.30"}` を送る。**期待**: 未知のキーのフレームとして破棄され、要求元に `notice`(`code:"invalid-frame"`、`level:"warn"`)が返る。接続は切れず、設定も版も変わらない。`"browser"` を外して送り直すと通る
7. Python の無い PC(または `py -3` が見つからない PC)で `corepack pnpm test` を実行する。**期待**: Python の段もスキップの案内も無く、「通過 N 件、失敗 0 件」で緑になる
8. (フォークの確認、任意)オーバーレイ(`oscdesk.overlays.json` に書いたディレクトリ)の `tests/` に `test_x.py` を置いて `corepack pnpm test:guards` を実行する。**期待**: `test-roots.test.ts` が落ち、メッセージに `Python tests no longer run (the NiceGUI UI and pytest were removed, D-162)` と `test_x.py` の名前、vitest への書き直しの案内が出る(追跡していないファイルでも落ちる)。`test_x.py` を消すと緑に戻る

## HID-488: OSCQuery でターゲットを見つけ、名前空間を部品の候補として配る(D-168)

自動テスト: `packages/shared/src/oscquery.test.ts`(部品の種類の推定・木の読み方・深さとノード数の上限・値の無い `VALUE`・`HOST_INFO`)、`packages/bridge/src/domain/oscquery-targets.test.ts`(読み込み・範囲の外の無視・`PATH_*` の間引き・204/400・失敗と読み直し・告知とアドレスの変化・消えたターゲット・設定のターゲットとの重複・`osc.queryRefresh`)、`adapters/oscquery-client.test.ts`(HTTP の上限・204/400・中断・WebSocket の `PATH_*`)、`adapters/mdns-discovery.test.ts`(ループバックと空きポートでの実マルチキャスト・SRV の問い合わせ直し・削除の告知・同じ PC の 2 台)、`domain/destinations.test.ts`(`OSC_PORT` へ送る・一覧に並ぶ)、`packages/mock-unity/src/oscquery-server.test.ts`(見本のターゲット・pong の起動 ID)、`tests/e2e/oscquery.e2e.test.ts`(設定のターゲットの読み込みと `PATH_CHANGED` の追従・帯のポートの mDNS での発見と起動 ID の変化)、`protocol/wire-samples.json` の `downstream-osc-query-targets*`・`upstream-osc-query-refresh*`。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

1. 起動する前に、この PC の LAN のネットワークの種類を確かめる(PowerShell で `Get-NetConnectionProfile`)。`NetworkCategory` が `Public` だと、Windows のファイアウォールが node.exe の mDNS(UDP 5353)の受信を塞ぐことがある。塞がれていたら、信頼できる LAN なら「プライベート」に変えるか、node.exe の UDP 5353 の受信を許可する(手順 6 の直接指定でも試せる)
2. 別の PowerShell で見本のターゲットを起動する: `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --oscquery-port 7100 --mdns`。**期待**: `MOCK_UNITY_READY {...,"oscQueryPort":7100,"bootId":"<GUID>"}` が出る。ブラウザで `http://localhost:7100/?HOST_INFO` を開くと `OSC_PORT: 7090`・`X_OSCDESK_BOOT_ID` が、`http://localhost:7100/` を開くと `FULL_PATH` の入った木が出る。`http://localhost:7100/scene/level?VALUE` は 204(空)
3. 直下の `start-oscdesk.bat` でブリッジを起動する。**期待**: 起動ウィンドウに `(INFO, BRIDGE) OSCQuery target mock-unity-7100 at <この PC の LAN の IP>:7100 (mdns).` が出る(VPN の NIC が先に並ぶ PC で出なければ、手順 2 に `--mdns-address <LAN の IP>` を足す)。`(WARN, BRIDGE) mDNS on ... could not start` が出たら手順 1 を見直す
4. WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)でつなぐ。**期待**: 接続直後に `{"type":"osc.queryTargets","mdns":"running","targets":[{"id":"mock-unity-7100","source":"mdns","oscPort":7090,"bootId":"<手順 2 の GUID>","pathEvents":true,"status":"ready",...}]}` が届く。`palette` に `/scene/start`(`button`)・`/scene/enabled`(`toggle`)・`/scene/level`(`slider`、`hold: true`)・`/scene/count`(`number`)・`/scene/mode`(`select`)・`/scene/title`(`text`、`hold: false`)・`/scene/tint`(`color`)・`/scene/pos`(`composite`)が並び、読むだけの `/scene/fps` は無く、`/scene/stamp` は `unsupported` にある。SPA の宛先パネルには、この PC が見つかった端末として出て、その下に点線の枠で `mock-unity :7090` の行(OSCQuery のターゲット)が出る。その行にチェックを入れると `destinations` の `targets` に `oq-<IP>-7090` が加わり、端末のチェックとは別に付け外しできる。mock を止めても、チェックした行は名前が `OSCQuery` になって残り、送り先は変わらない。2 つ目の mock を `--listen-port 7092 --oscquery-port 7101 --mdns` で起動すると、同じ端末の下に `:7092` の行が増え、別々に選べる
5. 手順 2 の mock を Ctrl+C で止める。**期待**: 数秒以内に `osc.queryTargets` の `targets` が空になる(削除の告知)。もう一度起動すると、新しい `bootId` でまた現れる。`{"v":1,"type":"osc.queryRefresh"}` を送ると、すぐ `osc.queryTargets` が返る
6. mDNS を使わない直接指定: 名前空間の JSON(例 `{"CONTENTS":{"a":{"TYPE":"f","ACCESS":3}}}`)を `ns.json` に書き、mock を `--oscquery-port 7100 --oscquery-namespace ns.json`(`--mdns` なし)で起動する。`config/oscdesk.config.json` を写した一時の config に `"oscQuery": {"mdns": false, "targets": [{"host": "127.0.0.1", "port": 7100}]}` を足して `launchers\start-oscdesk.ps1 -ConfigPath <その config>` で起動する。**期待**: `osc.queryTargets` の `mdns` が `off`、`id` が `127.0.0.1:7100`、`source` が `config` で、`palette` に `/a` がある。`ns.json` を書き換えて保存すると、mock が `MOCK_UNITY_NAMESPACE_CHANGED` を出し、1 秒以内に新しい `palette` の `osc.queryTargets` が届く
7. 手順 6 のブリッジの起動中に mock だけを止める。**期待**: `(WARN, BRIDGE) OSCQuery WebSocket to ... closed` が出て `pathEvents` が `false` になり、前の `palette` は残ったまま `error` に理由が出る。mock を起動し直すと、5〜60 秒の間に読み直されて `status: "ready"`・`error: null` に戻る

## HID-487: パッドの保持値・自動の再送のトグル・手動の同期と、生成の記録の撤去(D-169)

> (一部は D-175 で撤去した: 手順 2 の `osc.pad`(版 1 の写し)と、手順 9・10 の旧い画面・定義の保持値。ほかの手順は今も使える)

自動テスト: `packages/bridge/src/domain/pad-values.test.ts`(部品の型と値域・同じアドレスの持ち主・表のマスと上限・送り直す部品だけの再送・復元の条件・エコーの語彙と食い違い・表のアクション)、`pad-resend.test.ts`(既定は切・入り切り・起動 ID の変化と回復・形の合わない ID・上限・ブリッジの再起動で途切れた起動の同期のやり直し)、`pad-manager.test.ts`(送れた値だけを持つ・古い版・ロック・ブリッジ再起動後の復元・手動の同期・自動の再送の入り切り・エコーの警告・版 1 の写しと上書きの拒否・版 2 の編集命令)、`adapters/pad-values-file.test.ts`(保存と読み出し・壊れたファイル・設定ファイル)、`surface-core/surface-core-targets.test.ts`(pong の起動 ID・答えた PC ごと・同期の送り先・合図・送り終えたときだけの完了の知らせ)、`tests/e2e/pad-resend.e2e.test.ts`(手動の同期と合図・送り直さない部品・ブリッジ再起動をまたぐ保持値・自動の再送の既定と起動 ID の変化と回復)、`protocol/wire-samples.json` の `*-pad-document*`・`*-pad-values*`・`*-pad-echo`・`*-pad-resend*`・`upstream-pad-set*`・`upstream-pad-sync*`・`upstream-reconcile-removed`。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)で確かめる(画面からの手順は HID-489)。

1. 別の PowerShell で mock-unity を起動する: `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --boot-id boot-a`。直下の `start-oscdesk.bat` でブリッジを起動し、WebSocket クライアントでつなぐ
2. 次のパッドを保存する: `{"v":1,"type":"osc.padSave","name":"live","pad":{"format":"oscdesk-pad","version":2,"rows":2,"columns":2,"widgets":[{"id":"level","kind":"slider","row":0,"column":0,"label":"Level","address":"/mixer/level","type":"f","min":0,"max":1},{"id":"title","kind":"text","row":0,"column":1,"label":"Title","address":"/scene/title","type":"s","resend":false}]}}`。**期待**: `osc.padDocument`(`version` を控える)・`osc.pad`(`buttons` は空)・`osc.padList`・`osc.padValues`(`full: true`、空)が届く。`surfaces/pads/live.json` が版 2 で書かれる
3. `{"v":1,"type":"osc.padSet","name":"live","version":"<控えた version>","widget":"level","value":0.5}` と、`title` に `"A"` を送る。**期待**: どちらも `osc.message` のエコーと `osc.padEcho` が届き、`osc.padValues`(`full: false`)が届く。`surfaces/.values/live.pad-values.json` に 2 つの値が書かれる。`"value":2` を送ると `pad-set-rejected`(`out-of-range: 2 (level)`)が返り、何も送られない
4. `{"v":1,"type":"osc.padSync","target":"unity","requestId":"s1"}` を送る。**期待**: `notice`(`pad-synced`、`unity (127.0.0.1): 1 value(s)`、`requestId: "s1"`)が返る。mock-unity の標準出力に `MOCK_UNITY_SYNC begin manual` と `MOCK_UNITY_SYNC end` が出て、その間に `/mixer/level` だけが届く(「送り直す」を外した `title` は届かない)。送信ログ(`osc.sentLog`)に契機 `resend` で `/sys/sync/begin`・`/mixer/level`・`/sys/sync/end` が並ぶ。`{"v":1,"type":"osc.padSync","host":"10.255.255.1","port":9000}` は `pad-sync-rejected`(`unknown-host: 10.255.255.1:9000`)
5. mock-unity を Ctrl+C で止め、`--boot-id boot-b` で起動し直す。**期待**: 何も送り直されない(自動の再送は既定で切)。ブリッジの起動ウィンドウに `Target 127.0.0.1:7090 started (boot id boot-a -> boot-b).` が出る
6. `{"v":1,"type":"osc.padResendSet","auto":true}` を送る。**期待**: `osc.padResend`(`auto: true`)が全 UI に届く。mock-unity を `--boot-id boot-c` で起動し直すと、数秒以内に mock の標準出力に `MOCK_UNITY_SYNC begin boot` が出て `/mixer/level` のエコーが届く
7. mock-unity を止め、同じ `--boot-id boot-c` で起動し直す(ping の抜けからの回復)。**期待**: 送り直されない(`MOCK_UNITY_SYNC` が出ない)
8. ブリッジを閉じて起動し直し、`{"v":1,"type":"osc.padDocumentRequest"}` を送る。**期待**: `osc.padValues`(`full: true`)に `level` 0.5 と `title` "A" が戻り、`osc.padResend` は `auto: true` のまま。動いている mock-unity(起動 ID は変わっていない)へは送り直されない
9. 旧い画面(HID-489 で SPA のタブから外した。版 1 の `osc.pad*` で確かめる): 「OSC パッド」タブで `live` を選ぶ。**期待**: 値の部品は出ない(版 1 の写しはボタンだけ)。ボタンを足して保存しようとすると「pad "live" has widgets that a version 1 pad cannot keep …」で断られ、保管したパッドは変わらない。「プロジェクト」の書き出しは `pad-not-exportable` で断られる(版 3 は HID-491)
10. 前の版の保持値のファイル(`spawns` を含む `surfaces/.values/<定義名>.values.json`)があるまま起動する。**期待**: 定義の保持値は戻り、次の保存で `spawns` が消える。「再送」タブに「記録に合わせる」が無い

## HID-489: SPA の主画面をパッドにし、OSCQuery のパレットから部品を置く(D-170・D-171)

自動テスト: `packages/web-ui/src/pad.dom.test.tsx`(部品ごとの送信と版・右クリックで送らない・スライダーの間引きと最後の値とロック・版の違う値とエコーを当てない・操作中の保護・同じ内容の再採用で打ちかけを保つ・範囲外の入力・表のマスと行と全行のアクションと一括トグル・行の追加は編集して保存・待つ間にパッドが替わったら保存しない・断られたら取り直す・空きマスへの追加と右の列の Inspector・パレットから置く・未対応・再読み込み・破棄の確認と保存・同期のタブ)、`app-shell.dom.test.tsx`(初期の要求は `osc.padDocumentRequest` だけ・タブ・狭い画面・通知の受け持ち)、`pad-store.test.ts`・`pad-logic.test.ts`、`packages/shared/src/oscquery.test.ts`(パレットの種類と置かれる部品の一致)。撤去を待つ画面のテストは `legacy-app.tsx` の枠で走る。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** 画面は開発用の軽量ブラウザ(Playwright の Chromium など)で確かめ、普段使いのブラウザのプロファイルは使わない。

1. 別の PowerShell で見本のターゲットを起動する: `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --oscquery-port 7100 --mdns`。直下の `start-oscdesk.bat` でブリッジを起動し、`http://localhost:7080/` を開く。**期待**: タブは「パッド」「同期」「ネットワーク」(幅 960px 未満では「送信先」も)で、パッドのタブが開いている。「主画面」「OSC パッド」「設計図」「再送」のタブと、画面上部の「編集モード」は無い。採用中のパッドが無ければ「パッドがありません。…」と出る
2. 「パッドを編集」をオンにする。**期待**: 格子が空きマス(+)で出て、下に「パレット(OSCQuery)」が出る。`mock-unity-7100` の見出しの下に `/scene/level`(スライダー)・`/scene/enabled`(トグル)・`/scene/mode`(選択)などの候補が並び、「未対応」を開くと `/scene/stamp`(部品にできない型)が出る。「再読み込み」で通知「OSCQuery のターゲットを探し直しています」が出る
3. 左上の空きマスを押し、パレットの `/scene/level` の「置く」を押す。**期待**: そのマスにスライダーが置かれ、Inspector(広い画面では右の列)に「スライダー (w1)」が出る。型・範囲(0〜1)・刻み・「送り直す」(オン)が見える。空きマスを選ばずに「置く」を押すと、左上から最初の空きマスに置かれる。`/scene/enabled`・`/scene/mode`・`/scene/title` も置く
4. 空きマスを押して Inspector の「足す部品の種類」で「表」を選び「部品を足す」を押す。**期待**: 表が置かれる。Inspector の「行」で行の ID `m01`・名前 `Alice` を「行を足す」、「欄」の「欄を足す」(トグル)・欄の「一括」をオン、「アクション」の「行のアクションを足す」を押す。それぞれ画面の表に反映される
5. 保存名に `live` と打って「保存」を押し、「パッドを編集」をオフにする。**期待**: 破棄の確認は出ない(保存の採用が届いて未保存の印が消えている)。実行の画面に置いた部品が出る
6. スライダーを動かす。**期待**: 送信ログ(右上の「ログ」)に `/scene/level` が 30 回/秒ほどに間引かれて並び、離した値が最後に必ず出る。mock-unity のエコーで値の表示が揃う。別のブラウザ(別のウィンドウ)で同じ画面を開いてスライダーを掴んでいる間は、こちらのスライダーに「操作中: …」が出て動かせない
7. 表の行のトグルを押す。**期待**: 送信ログに `/<表のアドレス>/m01/<欄のアドレス>` が出る。見出しの下の「全行」のトグルで全行に送られ、行のアクションのボタンで `/<表のアドレス>/m01/<アクションのアドレス>` が出る。表の下の「行の ID」に `m02` を打って「行を追加」を押すと、パッドが保存し直されて行が増える
8. 「同期」タブを開く。**期待**: 「自動の再送」のスイッチ(既定はオフ)・「送り直す部品: N / 値を持つ部品 M」・同期の行き先(全宛先・宛先 `unity`・`mock-unity-7100 (…:7090)`)が並ぶ。スイッチを入れると全ブラウザでオンになる。`mock-unity-7100` の「同期」を押すと通知「「mock-unity-7100 (…:7090)」へ同期しました: …」が出て、mock-unity の標準出力に `MOCK_UNITY_SYNC begin manual` と `end` が出る
9. パッドを編集し、スライダーの Inspector で「送り直す」を外して保存する。**期待**: 「同期」タブの「送り直す部品」が 1 つ減り、同期で `/scene/level` が送られない
10. 編集中に別のブラウザで同じ `live` を保存し直す。**期待**: 未編集ならこちらの作業コピーが追従する。未保存の変更があれば「別の端末などがパッドを保存・切り替えました。保存すると上書きします」が出て、保存時に上書きを確かめる

## HID-491: サーフェス定義・設計図・LAN の走査・実行時の一覧・版 1 の OSC パッドの撤去と、プロジェクトファイルの版 3(D-175・D-176)

自動テスト: `corepack pnpm test`。ブリッジの `surface-core.test.ts`・`surface-core-targets.test.ts`(宛先・死活監視・生の OSC・パッドのロック・同期)、`destinations.test.ts`(走査なしの一覧と読み直し)、`lan-subnets.test.ts`、`named-json-store.test.ts`、`pad-manager.test.ts`、`project-manager.test.ts`(パッドと組んだ書き出し・検査・取り込み・版 2 の移行・断る理由)、`config.test.ts`(`surfaces.defaultName`・`destinations.scanTimeoutMs` を読み捨てて警告する)。shared の `wire.test.ts`(撤去したフレームを断る)・`project-file.test.ts` と `protocol/wire-samples.json`(`downstream-delivery-param-retired`・`downstream-project*`・`downstream-project-inspection-*`)。SPA の `destinations-store.test.ts`(「探し直す」)・`app-shell.dom.test.tsx`(タブ)・`project-logic.test.ts`・`project.dom.test.tsx`(「同期」タブのパネル・確認のダイアログ・落としたサーフェス定義の表示)。E2E の `tests/e2e/project-file.e2e.test.ts`。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** 画面は開発用の軽量ブラウザ(Playwright の Chromium など)で確かめ、普段使いのブラウザのプロファイルは使わない。

用意: 撤去の前に書き出した版 2 のプロジェクトファイル(サーフェス定義とパッドを持つもの。無ければ手順 7 の見本を手で作る)。

1. `.\launchers\start-oscdesk-verify.ps1 -Mock` で起動する(直下の `start-oscdesk.bat` で起動し、mock-unity を別に立ててもよい)。**期待**: 起動ウィンドウに SPA の URL が出て、見本のパッド `stage` が採用される(`[bridge]` に `Pad "stage" adopted`)。サーフェス定義を採用する行(`Surface … adopted` など)・LAN の走査の行は出ない。設定ファイルに `surfaces.defaultName` か `destinations.scanTimeoutMs` が残っている config で起動すると、`(WARN, BRIDGE) config "surfaces.defaultName" is ignored: … (D-175).` のような警告が出て、起動は止まらない
2. ブラウザで `http://localhost:7080/` を幅 960px 未満(スマホ相当)で開く。**期待**: タブは「パッド」「同期」「送信先」「ネットワーク」の 4 つで、「主画面」「OSC パッド」「設計図」「再送」のタブと、画面上部の「編集モード」は無い。幅 1280px 程度に広げると、「送信先」はタブから外れて右の列に出る(タブは「パッド」「同期」「ネットワーク」)。開発者ツールの Console にエラーが出ない
3. 「送信先」(広い画面では右の列)の宛先パネルを見る。**期待**: 見出しの横のボタンは「探し直す」で(「更新」は無い)、一覧にはこの PC・設定の宛先(`127.0.0.1` など)・選んだ端末が並ぶ。LAN の走査で見つけていた端末(OSCQuery に答えないもの)は並ばない。「探し直す」を押す。**期待**: ブリッジへ `osc.queryRefresh` が送られ(デバッグ起動の診断ログか、WebSocket クライアントで `osc.queryTargets` が返ることで確かめる)、OSCQuery のターゲットが見つかれば端末の下に点線の枠の行で出る(mock-unity を `--oscquery-port 7100 --mdns` で起動すると `mock-unity :7090` が出る。HID-488 の手順 2・4)。押してもしばらく待ちになる「走査中」の表示は無い。ネットワークのタブの「サーバーが使うネットワーク」の候補も読み直される(新しく足した NIC・DHCP で変わったアドレスが、押した後に出る)
4. 「パッド」のタブでスライダーなど値の部品を動かしてから、「同期」のタブを開く。**期待**: 「自動の再送」・同期の行き先と並んで「プロジェクト」のパネル(「書き出す」「読み込む」)が出る。「書き出す」を押す。**期待**: 通知「プロジェクトを書き出しました(パッド「stage」)」が出て、`stage-<日時>.oscdesk-project.json` がダウンロードされる。テキストエディタで開くと `"version":3` で、`osc.pad`(パッドの版 2)・`osc.values`(動かした部品の値)・`destinations`(いま送っている宛先)を持ち、`surface` は無い
5. パッドの値をもう一度動かして変えてから、「読み込む」で手順 4 のファイルを選ぶ。**期待**: 確認のダイアログ「プロジェクトを読み込みますか?」に、書き出した日時・パッド「stage」(部品 N 個)と値の件数・「採用中のパッド「stage」と値を置き換え…」が出る。送り先があれば「ファイルにある送り先 N 件は読み込みません」も出る。サーフェス定義の行は出ない。「読み込む」を押す。**期待**: 通知「プロジェクトを読み込みました(pad "stage", N value(s))。値はまだ送り先へ送っていません(「同期」で送ります)」が出て、パッドの値がファイルの値に戻る。別のブラウザで開いた画面も同じ値に替わる
6. **読み込みでは何も送らない**: 手順 5 の「読み込む」を押す前後で、mock-unity のウィンドウ(受信ログ)と右上の「ログ」(送信ログ)を見る。**期待**: 読み込みでは何も届かず、送信ログも増えない。宛先パネルの選択(チェック)も変わらない(ファイルの `destinations` は宛先を変えない)。「同期」のタブで宛先 `unity` の「同期」を押す。**期待**: ここで初めて mock-unity に `/sys/sync/begin`・読み込んだ値・`/sys/sync/end` が届き、送信ログに契機「同期」(`resend`)で並ぶ。読み込んだ直後に「未送信」の印や「Unity へ送る」のボタンは出ない(D-176)
7. **版 2 のファイル**: 撤去の前に書き出した版 2 のファイルを「読み込む」で選ぶ。無ければ次の内容を `old-v2.oscdesk-project.json` に保存して使う: `{"format":"oscdesk-project","version":2,"exportedAt":"2026-10-28T10:00:00.000Z","surface":{"name":"stage-old","definition":{},"values":{"values":[{"param":"level","value":0.5}],"rows":[]}},"osc":{"pad":{"name":"take-03","pad":{"format":"oscdesk-pad","version":1,"rows":1,"columns":2,"buttons":[{"id":"b1","row":0,"column":0,"label":"Fire","address":"/fx/fire","args":[{"type":"i","value":1}]}]}}}}`。**期待**: 確認のダイアログに、パッド「take-03」(部品 1 個)と、黄色の注意「版 2 のファイルです。サーフェス定義「stage-old」とその値(値 1 件・行 0 件)は撤去した機能なので読み込みません。」が出る。「読み込む」を押す。**期待**: 通知に `pad "take-03", 0 value(s), surface definition "stage-old" was not imported` が出て、「パッド」のタブに `take-03` のボタンが出る。`surfaces/pads/take-03.json` は版 2 で書かれ、`surfaces/` にサーフェス定義のファイルは作られない。ここでも何も送られない
8. **読めないファイル**: (a) 手順 7 のファイルの `osc` を消して(サーフェス定義だけにして)選ぶ。**期待**: ダイアログは出ず、「このプロジェクトにはパッドが無く、撤去したサーフェス定義しか入っていないため読み込めません」が出る。(b) 撤去前のサーフェス定義のファイル(`format: "oscdesk-surface"`。例 `surfaces/stage.json` が残っていればそれ)を選ぶ。**期待**: 「これはサーフェス定義のファイルです。サーフェス定義は撤去したので読み込めません(パッドを作り直してください)」が出る。(c) `"version":9` に書き換えて選ぶ。**期待**: 「この版のプロジェクトファイルは読めません: …」が出る。どれも画面の値は変わらない
9. **撤去したフレーム**(任意): WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)で `{"v":1,"type":"surfaceRequest"}`・`{"v":1,"type":"destinationsScan"}`・`{"v":1,"type":"catalogRequest"}`・`{"v":1,"type":"osc.padRequest"}` を送る。**期待**: どれも不正なフレームとして捨てられ(要求元に `notice` の `invalid-frame`)、接続は切れない。ブラウザで `http://localhost:7080/surfaces` を開くと 404
10. 撤去の前に保存したサーフェス定義(`surfaces/*.json`)と保持値(`surfaces/.values/<名前>.values.json`)がある作業フォルダで起動する。**期待**: 起動は止まらず、それらのファイルは読まれず消されもしない(残ったまま)

## HID-557: UI で管理する行の一覧と初めの値の送信・値を送ってからトリガするアクション(D-178)

自動テスト: `packages/shared/src/pad-document.test.ts`・`pad-repair.test.ts`・`protocol/pad-document-samples.json`(`default` と `sendValues`)、`packages/bridge/src/domain/pad-values.test.ts`・`pad-manager.test.ts`・`pad-document-editor.test.ts`・`surface-core/surface-core.test.ts`、`tests/e2e/osc-pad.e2e.test.ts`(行を足す・消す保存の直後の一覧と初めの値、bundle のアクション)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** WebSocket クライアント(`npx wscat -c ws://127.0.0.1:7080` 等)で確かめる。

1. mock-unity を `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091` で起動し、直下の `start-oscdesk.bat` でブリッジを起動して WebSocket クライアントでつなぐ
2. 次のパッドを保存する: `{"v":1,"type":"osc.padSave","name":"mb","pad":{"format":"oscdesk-pad","version":2,"rows":1,"columns":1,"widgets":[{"id":"mb","kind":"table","row":0,"column":0,"label":"MB","address":"/mb","rows":{"source":"ui","keys":[{"key":"a","label":"A"}],"max":4,"keysAddress":"/mb/keys"},"columns":[{"id":"host","kind":"text","label":"Host","address":"host","type":"s","default":"127.0.0.1"},{"id":"port","kind":"number","label":"Port","address":"port","type":"i","min":1,"max":65535,"default":7000}],"actions":[{"id":"apply","label":"Apply","scope":"row","address":"apply","args":[{"type":"i","value":1}],"sendValues":true}]}]}}`。**期待**: 初めの採用なので何も送られない(`/mb/keys` のエコーが来ない)
3. 同じパッドの `keys` に `{"key":"b","label":"B"}` を足して保存し直す。**期待**: `/mb/keys`(`a`・`b`)、`/mb/b/host`(`127.0.0.1`)、`/mb/b/port`(7000)の順にエコーが届き、`osc.padValues`(`full: true`)の `rows` に `b` の 2 つの値が載る。`a` の行には何も送られない
4. `keys` を `b` だけにして保存し直す。**期待**: `/mb/keys`(`b`)だけが届く。行の名前(`label`)だけを変えた保存では何も届かない
5. 最新の `osc.padDocument` の `version` で `{"v":1,"type":"osc.padAction","name":"mb","version":"<version>","widget":"mb","action":"apply","key":"b"}` を送る。**期待**: `/mb/keys` → `/mb/b/host` → `/mb/b/port` → `/mb/b/apply` の順にエコーが届き、送信ログ(`osc.sentLog`)ではこの 4 件が同じ `batch`(`size: 4`)に並ぶ
6. パッドの JSON で `port` の `default` を `0` にして保存する。**期待**: `pad-rejected`(`default is out of range`)で断られ、パッドは変わらない

## HID-558: ターゲットが持つ行を行のノードの `DESCRIPTION` で出す(D-179)

自動テスト: `corepack pnpm test`。shared の `oscquery.test.ts`(入れ物の説明・候補の祖先の説明)・`wire.test.ts` と `protocol/wire-samples.json`(`downstream-osc-query-targets`・`downstream-osc-query-targets-empty-description`)、ブリッジの `oscquery-targets.test.ts`(予算)、SPA の `pad-logic.test.ts`・`pad.dom.test.tsx`(行の名前)、E2E の `tests/e2e/oscquery.e2e.test.ts`。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** 画面は開発用の軽量ブラウザ(Playwright の Chromium など)で確かめる。

1. 次の内容を `member-ns.json` に保存し、mock-unity を `--oscquery-port 7100 --oscquery-namespace member-ns.json` で、ブリッジを設定の `oscQuery.targets` に `{"host":"127.0.0.1","port":7100}` を足して起動する: `{"CONTENTS":{"member":{"CONTENTS":{"m01":{"DESCRIPTION":"山田","CONTENTS":{"active":{"TYPE":"T","ACCESS":3}}},"m02":{"CONTENTS":{"active":{"TYPE":"T","ACCESS":3}}}}}}}`
2. 「パッド」のタブで編集を入れ、表(アドレス `/member`、Inspector の行の出どころ「ターゲットが持つ行(OSCQuery)」、欄 `active` のトグル)を置いて保存する。**期待**: 表の行 `m01` は太字の名前が「山田」で、その横に小さく `m01` が出る。`m02` は説明が無いので名前が `m02`(キーの添え書きは無い)
3. `member-ns.json` の `"山田"` を `"佐藤"` に書き換えて保存する。**期待**: mock-unity の `PATH_CHANGED` でブリッジが木を読み直し、行 `m01` の名前が「佐藤」に替わる(編集中ならパレットの「再読み込み」を押してもよい)

## HID-559: 選択の候補をターゲットの OSCQuery の VALS から実行時に取る(D-181)

自動テスト: `corepack pnpm test`。shared の `pad-target-options.test.ts`・`pad-document.test.ts`(`protocol/pad-document-samples.json` の `accept-select-options-from-target`)、ブリッジの `pad-values.test.ts`・`pad-document-editor.test.ts`、SPA の `pad.dom.test.tsx`、E2E の `tests/e2e/oscquery.e2e.test.ts`(PATH_CHANGED で増えた候補を送れる)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** 画面は開発用の軽量ブラウザ(Playwright の Chromium など)で確かめ、普段使いのブラウザのプロファイルは使わない。

1. 名前空間のファイル `mic.json` に `{"CONTENTS":{"lip":{"CONTENTS":{"mic":{"TYPE":"s","ACCESS":3,"RANGE":[{"VALS":["usb"]}]}}}}}` を書き、別の PowerShell で見本のターゲットを起動する: `node packages/mock-unity/dist/mock-unity.js --listen-port 7090 --reply-host 127.0.0.1 --reply-port 7091 --oscquery-port 7100 --oscquery-namespace mic.json --mdns`。直下の `start-oscdesk.bat` でブリッジを起動し、`http://localhost:7080/` を開く
2. 「パッドを編集」をオンにし、パレットの `/lip/mic`(選択)を空きマスに置く。Inspector の「ターゲットの候補」をオンにし、候補 1(`usb`)を消す。**期待**: 固定の候補が無くなっても断られない。「ターゲットの候補」をオフにしようとすると「固定の候補が無いので、ターゲットの候補をやめられません…」が出る。保存して編集をオフにする
3. 選択を開く。**期待**: 候補は `usb` だけ。選ぶと送信ログに `/lip/mic` `s usb` が出る
4. `mic.json` の VALS を `["usb","line","bt"]` に書き換えて保存する。**期待**: 数秒以内に(mock-unity が PATH_CHANGED を送り、ブリッジが読み直す)、パッドを編集し直さずに選択の候補が `usb`・`line`・`bt` になる。`bt` を選ぶと送信ログに `/lip/mic` `s bt` が出る
5. VALS を `["line"]` に戻す。**期待**: 候補から `bt` が消え、選択には `bt(候補に無い)` と出る(保持値は消えない)。「同期」タブで宛先へ同期すると `bt` が送られる(保持値は候補への所属を問わずに再送する)
6. mock-unity を止めてブリッジを再起動する。**期待**: パッドの保持値 `bt` は捨てられずに残る(起動直後に名前空間を読めなくても、`(候補に無い)` と出るだけ)

## HID-561: パッドの Inspector で表の欄の初めの値とアクションの「保持値を送ってからトリガ」を編集する

自動テスト: `packages/bridge/src/domain/pad-document-editor.test.ts`(`setColumnDefault`・`setActionSendValues`)、`packages/web-ui/src/pad.dom.test.tsx`(Inspector の欄と送る命令)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** 画面は開発用の軽量ブラウザ(Playwright の Chromium など)で確かめる。

1. `.\launchers\start-oscdesk-verify.ps1 -Mock` で起動し、`http://localhost:7080/` を開いて「パッドを編集」をオンにし、表の部品(見本の `stage` なら Members)を選ぶ
2. 「欄」の各欄に「初めの値」が出る。トグルの欄は「なし / オン / オフ」、選択の欄は「なし」と候補、数・文字の欄は打つ欄。トグルで「オン」を選ぶ。**期待**: 選んだ値が残る。数の欄(「欄を足す」で数値の入力を足し、範囲を 1〜65535 にする)に `0` を打つ。**期待**: 欄の下に「初めの値が範囲(1〜65535)の外です」が出る。`7000` に直すと理由が消え、空にすると初めの値が外れる
3. 初めの値が 7000 のまま、数の欄の範囲の最大を `10` にする。**期待**: 範囲の欄の下に「欄 … の初めの値(7000)が合わなくなります。先に初めの値を直すか外してください」が出て、初めの値は消えない。最大を `70000` まで打ち切ると理由が消え、初めの値は 7000 のまま。選択の欄で、初めの値にした候補の値を書き換えても同じく断られる。選択の欄の型を `s` から `i` に変える(構造の編集)と、数として読めない初めの値は外れ、Inspector の「初めの値」が「なし」になる
4. 「アクション」の各アクションに「値を送る: 保持値を送ってからトリガ」のチェックが出る。オンにして保存する。**期待**: 保存したパッドの JSON(`surfaces/pads/<名前>.json`)のアクションに `"sendValues": true` が付き、オフにして保存すると `sendValues` が消える。初めの値は欄の `default` に入る
5. 行を足して保存し、アクションを押す。**期待**: HID-557 の手順 3・5 と同じく、足した行に初めの値が送られ、アクションの前に保持値が送られる

## HID-568: 保存済みのパッドを UI から消す(D-185)

自動テスト: `packages/bridge/src/domain/pad-manager.test.ts`(`deleting a saved pad`)、`packages/web-ui/src/pad.dom.test.tsx`(`deleting a saved pad`)、`tests/e2e/osc-pad.e2e.test.ts`(削除と再起動)。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。** 画面は開発用の軽量ブラウザ(Playwright の Chromium など)で確かめる。

1. `.\launchers\start-oscdesk-verify.ps1 -Mock` で起動し、`http://localhost:7080/` を 2 つのタブで開く。片方で「パッドを編集」をオンにし、今のパッドを別の名前(例: `spare`)でも保存してから、元のパッドへ切り替える。値を持つ部品(スライダーなど)を動かしておく
2. 「保存済み…」で `spare` を選び、「パッドを削除」を押す。**期待**: 「パッド spare を削除しますか?…この画面からは取り消せません」のダイアログが出る。「やめる」で何も起きない。もう一度押して「削除する」を押すと、両方のタブの「保存済み…」から `spare` が消え、開いているパッドはそのまま操作できる。`surfaces/pads/spare.json` と `surfaces/.values/spare.pad-values.json` が無く、`surfaces/pads/.backups/` に `spare.<日時>.json` がある
3. 開いているパッドを選んで「パッドを削除」を押す。**期待**: ダイアログに「開いているパッドなので、すべての画面でパッドが外れます」が加わる。「削除する」を押すと、消したタブの作業コピーは新規のパッド(見出しが「編集中: (新規)」)になり、編集をオフにすると「パッドがありません…」が出る。もう片方のタブ(編集していない)にも「パッドがありません…」が出る。`surfaces/pads/<名前>.json`・`surfaces/pads/.active.json`・`surfaces/.values/<名前>.pad-values.json` が無い
4. もう片方のタブで、未保存の変更がある状態で同じことをする(手順 3 の前に、そのタブでも「パッドを編集」をオンにして部品を動かしておく)。**期待**: そのタブには「別の端末などがパッドを保存・切り替えました。保存すると上書きします」が出て、作業コピーは残る。「保存」を押して上書きを確かめると、同じ名前のパッドが作り直される(保持値は空から)
5. ブリッジを閉じて起動し直す。**期待**: 消したパッドは一覧に無く、パッドは採用されていない(手順 4 で作り直していなければ)

## HID-651: NIC が複数ある PC のターゲットを、読めている間は同じアドレスで使い続ける(D-187)

自動テスト: `packages/bridge/src/domain/oscquery-targets.test.ts`(`D-187` の付いたテスト。送信元が交互に替わる告知・読めなくなったときの移動・読めないアドレスの間の行き来・中身が使えない失敗)、`packages/bridge/src/adapters/mdns-discovery.test.ts`(`NIC が複数ある応答者`)。送信元が 2 つある応答は実機の NIC が要るので、自動テストは偽のソケットと告知の呼び出しで確かめている。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

用意するもの: NIC が 2 枚ある(どちらもブリッジの PC から届く)PC で動く OSCQuery のターゲット(Unity の受け口か、mock-unity を `--oscquery-port 7100 --mdns` で起動したもの)と、別の PC のブリッジ。ネットワークのタブの「ターゲットがいる範囲」は、両方の NIC のアドレスが入る範囲にしておく(1 つの LAN だけに絞ると、もともとアドレスが 1 つに定まる)。

1. ブリッジを起動し、SPA でターゲットが持つ行の表(またはパレットの候補)を出したまま 2 分ほど置く(mDNS の問い合わせは 30 秒ごと)。**期待**: 画面が暗転せず、表の行が作り直されない。起動ウィンドウの `OSCQuery target <名前> at <アドレス>:<ポート> (mdns).` は 1 回だけで、`moved from` の行は出ない。WebSocket クライアントで見ると、`osc.queryTargets` のそのターゲットの `host` は変わらず、`palette` が空のフレームも届かない
2. ターゲットの PC で、ブリッジが使っている方(手順 1 の行のアドレス)の NIC を抜く(または無効にする)。**期待**: `(WARN, BRIDGE) OSCQuery target <名前> could not be read: …` の後に `(INFO, BRIDGE) OSCQuery target <名前> moved from <抜いたアドレス> to <もう 1 つのアドレス>.` が出て、`status: "ready"`・`error: null` に戻る。その間も `palette` は残る(`PATH_*` に対応しないターゲットでは、抜いてから最長で 2 分ほどかかる。「探し直す」を押せばすぐ確かめる)
3. NIC を戻す。**期待**: 移った先のアドレスのまま使い続け、元のアドレスへは戻らない(読めている間は移らない)

## HID-652: 同じインスタンス名を名乗る 2 台を、別のターゲットとして並べる(D-188)

自動テスト: `packages/bridge/src/domain/oscquery-targets.test.ts`(`D-188` の付いたテスト。起動 ID が違う 2 つのアドレス・NIC が複数ある 1 台・起動し直しの途中・起動 ID を出さないターゲット・片方が消えたとき)、`packages/bridge/src/adapters/mdns-discovery.test.ts`(`D-188` の付いたテスト。答えなくなった送信元だけを知らせる・削除の告知は送信元だけを消す)。同じインスタンス名を 2 つの送信元から告知するには PC が 2 台要るので、自動テストは偽の読み込みと告知の呼び出しで確かめている。**認証が無いため信頼できる LAN 内でのみ試すこと。インターネットや信頼できないネットワークへ公開しない。**

用意するもの: 同じ OSCQuery のターゲット(Unity の受け口の同じビルドか、mock-unity を同じ `--oscquery-port 7100 --mdns` で起動したもの)を動かす PC 2 台と、ブリッジの PC。ネットワークのタブの「ターゲットがいる範囲」は、2 台のアドレスが入る範囲にしておく。

1. 2 台でターゲットを起動してから、ブリッジを起動する。**期待**: 起動ウィンドウに `OSCQuery target <名前> at <1 台目のアドレス>:<ポート> (mdns).` と `OSCQuery target <名前>#2 at <2 台目のアドレス>:<ポート> (mdns).`、続けて `… announces the same instance name as <名前> but is another app (boot id differs).` が出る。SPA のパレットに 2 台の候補が並び、送信先のタブに 2 台とも見つかった端末として並ぶ。WebSocket クライアントで見ると、`osc.queryTargets` に `id` が `<名前>` と `<名前>#2` のターゲットがあり、`host` と `bootId` が違う
2. そのまま 2 分ほど置く(mDNS の問い合わせは 30 秒ごと)。**期待**: 2 つのターゲットの `host` は変わらず、`moved from` の行は出ない。`palette` が空のフレームも届かない
3. 2 台目のターゲットを終了する。**期待**: `OSCQuery target <名前>#2 went away.` が出て、2 台目だけが消える。1 台目のターゲットは `status: "ready"` のままで、読み直しも起きない(終了が削除の告知を出さないときは、最長で 2 分ほどかかる)
4. 2 台目のターゲットを起動し直す。**期待**: また 2 つ並ぶ(2 台目の `bootId` は新しい値)
5. NIC が 2 枚ある PC 1 台だけでも確かめる(HID-651 の手順 1)。**期待**: ターゲットは 1 つのままで、`#2` は現れない

## HID-653: 設定のターゲットと同じアプリの mDNS のターゲットを、どちらも読めた時点で確かめて外す(D-189)

自動テスト: `packages/bridge/src/domain/oscquery-targets.test.ts`(`D-189` の付いたテスト。どちらも読み込み中に告知が届いても読めたら 1 つになる・起動 ID が違う/出さない組は残す・設定のアドレスが読めない間は残す・外したエンドポイントの告知で足し直さない・設定のアドレスに届かなくなったら戻す)。NIC が 2 枚ある PC が要るので、自動テストは偽の読み込みと告知で確かめている。手動は次の手順で確かめる。

用意するもの: NIC が 2 枚ある PC(ブリッジの PC と両方のアドレスで通信できること)で動く OSCQuery のターゲット(Unity の受け口か、mock-unity を `--oscquery-port 7100 --mdns` で起動したもの)と、ブリッジの PC。ブリッジの設定の `oscQuery.targets` に、ターゲットの片方の NIC のアドレスと OSCQuery のポートを書く。ネットワークのタブの「ターゲットがいる範囲」は、両方のアドレスが入る範囲にしておく。

1. ターゲットを起動してから、ブリッジを起動する。**期待**: 起動ウィンドウに `OSCQuery target <アドレス>:<ポート> at … (config).` が出る。別の NIC の告知が届くと `OSCQuery target <名前> at <別の NIC のアドレス>:<ポート> (mdns).` が出るが、数秒のうちに `… is the same app as the config target <アドレス>:<ポート> (same boot id); dropped.` が出る。SPA のパレットと送信先のタブには、設定で指定したアドレスのターゲットが 1 つだけ並ぶ(「探し直す」を押さなくても 1 つになる)
2. 「探し直す」(OSCQuery のターゲットを探し直すボタン)を数回押す。**期待**: `(mdns).` と `dropped.` の行は増えず、ターゲットは 1 つのまま
3. 設定で指定した側の NIC を抜く(か無効にする)。「探し直す」を押すか、2 分ほど待つ(mDNS がそのアドレスを答えなくなったと分かるまで)。**期待**: 設定のターゲットに読めない理由(`error`)が出て、別の NIC のターゲットが mDNS のターゲットとして並び、そちらの候補と送り先が使える。NIC を戻して「探し直す」を押すと、`dropped.` が出て 1 つに戻る
4. ターゲットを起動し直す。**期待**: mDNS のターゲットが一度並んでも、両方が読めた時点でまた `dropped.` が出て 1 つに戻る
5. 同じビルドを別の PC でも同じポートで起動する(HID-652 の用意)。**期待**: 別の PC は起動 ID が違うので、mDNS のターゲットとして並んだまま残る
