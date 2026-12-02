# 台中機隊 159.0 驗收 2026-12-03

最後回查時間為 2026-12-03 00:06:05 +0800。七台均通過實機掃描驗收。各台使用遊戲 `159.0 / 1795997729`、Hunter `159.0-r1-large-giant` 與原 scoped Agent `2.2.18`。

| 裝置 | 不同非零目標 | 完成直接掃描的不同目標 | 最後回查 PID | 該 PID 直接掃描數 | 站端狀態 |
| --- | ---: | ---: | ---: | ---: | --- |
| Aries | 1 | 17 | 13692 | 17 | healthy |
| Cancer | 5 | 32 | 16384 | 32 | healthy |
| Leo | 3 | 42 | 11019 | 42 | collecting |
| Libra | 1 | 63 | 4745 | 63 | collecting，待派工 |
| Gemini | 1 | 43 | 22955 | 18 | collecting |
| Taurus | 1 | 90 | 2787 | 90 | collecting |
| Virgo | 7 | 49 | 11618 | 42 | healthy |

每台核對至少三個不同正式目標的地圖物件刷新和 ACK 完成紀錄，其中至少一個目標有等級 3／4 的非零 TSV、已上傳的實際 byte 範圍、HTTP 200 上傳接受與成功 ACK。每筆驗收樣本均對應 159.0 的 native 遊戲進程。最後另核對當前遊戲 PID 的 native.ready、近期直接掃描及站端接受時戳。遇到一段連續空掃的裝置，站端可能顯示 collecting，表內保留實際狀態。

Gemini 與 Cancer 先驗證 MuMu 和實體手機的啟動路徑。Gemini 完成多個由地圖物件確認的正式掃描後，其餘裝置依序更新，七台各自完成非零資料驗收。

部署前逐台確認身分與裝置內備份，在已上傳且無未決 ACK 的邊界停止原 Agent，保留原帳戶、憑證、派工設定與上傳 offset。Cancer 和 Aries 的既有 fallback 增加 159.0 洞窟卡片首頁辨識，原辨識器仍優先。Virgo 遇到遊戲連線提示後，在上傳邊界重啟一次遊戲。最後回查比對裝置內備份雜湊、安裝模組、原腳本、單一 Agent、當前 PID 與維護暫停狀態。

正式站沿用已發布的 Sites v164。此次驗收涵蓋版本更新後的實機掃描，未執行 24 小時耐久測試。 [版本與建置紀錄](FLEET_159_CANDIDATE_2026-12-02.md) · [Native PR #252](https://github.com/odyliao-lab/pikmin-mush/pull/252) · [首頁恢復 PR #253](https://github.com/odyliao-lab/pikmin-mush/pull/253)

本機驗收證據、七台交易紀錄與雜湊清單保存於 `C:\Users\Ody\.local\share\pikmin-operations\2026-12-03\upgrade-159-closeout`。舊版與升級前上傳狀態的備份留在各 Android 裝置。
