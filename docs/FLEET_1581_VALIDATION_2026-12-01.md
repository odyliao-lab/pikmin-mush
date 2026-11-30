# 台中 158.1 機隊驗收 — 2026-12-01

驗收快照：2026-12-01T01:18:17+08:00。七台均通過；這是版本與當下掃描驗收，不是 24 小時耐久結果。

遊戲 `158.1 / 1795053102`，Hunter `158.1-r1-large-giant`；各台保留原 scoped Agent `2.2.18`。精確 APK 簽章、輸入／產物雜湊與 native 入口見 [候選紀錄](FLEET_1581_CANDIDATE_2026-11-30.md)。MuMu 透過 NativeBridge 執行 ARM64 遊戲。

| 裝置 | 非零正式目標驗收數 | 驗收遊戲 PID | 最後回查 PID | 該 PID 新非零目標數 | 站端健康 |
| --- | ---: | ---: | ---: | ---: | --- |
| Gemini | 3 | 23449 | 34370 | 2 | healthy |
| Taurus | 22 | 2198 | 2198 | 22 | healthy |
| Virgo | 3 | 18077 | 18077 | 3 | healthy |
| Cancer | 11 | 30434 | 30434 | 11 | healthy |
| Libra | 35 | 16178 | 16178 | 35 | healthy |
| Leo | 11 | 4788 | 23807 | 1 | healthy |
| Aries | 13 | 7149 | 7149 | 13 | healthy |

## 驗收方法

每台先重新核對裝置身分與專屬通道，建立並驗證裝置內 root-only 備份；於已上傳且無未決 ACK 的邊界停止唯一 Agent。以同簽章 APK 就地更新、同步部署對應 native，再逐台重啟 Android／guest。沒有重啟 Windows 主機。

至少三個不同的新正式目標，各自具備：當次遊戲 PID 的 native 158.1、map-object refresh token、非零 TSV 列與 byte 增量、實際已上傳 byte prefix、HTTP 200 上傳接受及成功 ACK 後的完成日誌。站端另有升級後新的 accepted upload/data 時戳。新增 TSV 的蘑菇等級僅 3／4，保留大型／巨大政策。舊 ACK、空掃、心跳及安裝版本標籤未當作新掃描證據。

驗收後原 Agent 發生的自然冷啟另以最後回查 PID 和該 PID 的新非零資料記錄；表內不把不同 PID 的證據混在一起。ACK 證據為裝置端 HTTP 失敗即停止的成功完成路徑，並非獨立 D1 持久 ACK 匯出。

最後逐台驗證遊戲實裝版本、native.ready 與當前遊戲 PID 一致、Hunter ARM64 檔案雜湊、備份 archive 雜湊、唯一原 Agent、原 agent.sh／service.sh 位元組及憑證／配置保留；維護暫停已解除，沒有 power hold 或 disable。

## 手搖鈴公告恢復

158.1 的新活動公告曾阻擋回地圖。新增獨立 opt-in helper，僅覆蓋實際觀察到的 1080×1920、1080×2160、1080×2400 畫面；分別比對公開插圖、標題及關閉 X 三組錨點，尺寸或任一組不符即回 unknown。無 1440×3120 公告實例，因此未新增猜測模板。

Gemini、Taurus、Virgo、Cancer、Leo、Aries 安裝受限 fallback；原各台 popup-probe ELF 完整保留，原辨識結果優先，只有 unknown 才使用新 helper。Gemini、Taurus、Aries 另啟用既有公告關閉選項並在安全邊界重啟唯一原 Agent，保持原背景 cgroup。Libra 保留原辨識器與公告配置，已回地圖掃描。Virgo 首次公告以實際畫面核對後關閉；其後的回查以 native、非零資料及上傳證據驗證。

測試涵蓋三個精確解析度、各獨立錨點缺失／損壞、錯誤尺寸、截短／多餘 bytes、實際公告重播、負例及 ARM64 發行檔內模板一致性。原通用辨識器測試與 wrapper 保留原結果／錯誤的測試另由 CI 驗證。

## 發布與保留範圍

Native／站端相容更新：[PR #247](https://github.com/odyliao-lab/pikmin-mush/pull/247)，合併 `403aca12ac139386bf31dc534d0786edad057876`。公告 fallback 初版：[PR #248](https://github.com/odyliao-lab/pikmin-mush/pull/248)，合併 `c5ccf8e5bd6a8a29ff8750090b2c41ad57b7cbeb`。

Sites v162 已成功發布，source `989825c4daf991ee9cdf4f4cd43dc16fa83b652c`，deployment `appgdep_6b0da1d67e748191a0bfdfc130ec9bc1`；正式站仍接受符合支援清單的舊版本成對回報，158.0／未知版本／不匹配組合維持拒絕。後續手機模板與文件修改不涉及 site subtree，無須再次發布網站。

原帳戶、Agent ID、憑證、TSV／待上傳資料／offset、區域與派工設定保留。未更新竹北三台、Scorpio、Discord Bot，未新增排程或常駐監控。各台 root-only 備份保留於裝置；回復時須先核對目前狀態，不得覆寫後來新增的 TSV、offset 或 ACK。

本次未宣稱 24 小時耐久、全部提示覆蓋、所有裝置皆完成自然冷啟測試，亦未啟用額外擴區／取樣功能。實體手機可自主掃描；MuMu 仍依賴所屬 Windows 主機及 instance。

本機逐台證據與完整操作紀錄：`C:\Users\Ody\AppData\Local\PikminMaintenance\upgrade1581`；可交接副本放於 `C:\Users\Ody\.local\share\pikmin-operations\2026-12-01\upgrade-1581-closeout`。

| 公告產物 | SHA-256 |
| --- | --- |
| ARM64 helper | `e35f0f9223beb6a085297441083c60df10e6b0f798dcc7f70b5457b1a86c6835` |
| x86_64 helper | `15b1889c1b7a9812fd9333845d82dad9c5a1ba66e88a869792395f775870fde8` |
| fallback wrapper | `f212e6e2870007fe63971fa44cccb02338d9d96ee3e08d5f5c2aa580c1254f89` |
