INSERT INTO market_launch_briefs (model_key, retry_at, updated, payload)
VALUES (
  'mistral/mistral-5-flash',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  json_object(
    'articles', json_array(
      json_object('title', 'Mistral AI 官方上市公告', 'url', 'https://mistral.ai/news/mistral-5/'),
      json_object('title', 'Mistral 官方發布說明與 API 定價', 'url', 'https://docs.mistral.ai/resources/release-notes/2026-12-17-mistral-5-nano-and-flash-public-preview'),
      json_object('title', 'Artificial Analysis 獨立發布評測', 'url', 'https://artificialanalysis.ai/articles/mistral-5-flash-and-nano'),
      json_object('title', 'Sebastian Raschka 技術分析', 'url', 'https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html'),
      json_object('title', 'OpenRouter 並列比較與平台報價', 'url', 'https://openrouter.ai/compare/deepseek/deepseek-v4.1-flash-1214/mistralai/mistral-5-flash')
    ),
    'peers', json_array(
      json_object('key','mistral/mistral-5-nano','inputs',json_array('text','image'),'outputs',json_array('text')),
      json_object('key','deepseek/deepseek-v4.1-flash-1214','inputs',json_array('text'),'outputs',json_array('text'))
    ),
    'summary', '[1] Mistral 於 2026 年 12 月 17 日推出 5 Flash 公開預覽，與 NVIDIA 合作預訓練，並開放模型權重。
[2] Flash 採 422B 總參數、24.1B 啟用參數的混合專家架構，支援文字與圖片輸入、約 100 萬 token 上下文、最多 256K token 輸出，以及工具呼叫。Mistral 官方 API 每百萬 token 的未快取輸入／輸出價格分別為 US$0.21／US$0.60。
[3] Artificial Analysis 發布時的綜合評測將 Flash（Max）列為 40 分，DeepSeek V4.1 Flash 1214（Max）41 分，同系列的 Mistral 5 Nano（Max）36 分。
[4] Raschka 的技術文章解讀了不同的混合專家架構選擇，並指出 Flash 和 DeepSeek 在該綜合評測中接近。該文引用 Artificial Analysis 的分數。
[5] OpenRouter 比較頁分列了兩個 Flash 型號在該平台的輸入、輸出報價與 Coding Agent Index，可用於建立試跑清單。',
    'comparison', '綜合能力｜採 Artificial Analysis 發布評測的整數分數。Mistral 5 Flash（Max）40、DeepSeek V4.1 Flash 1214（Max）41、Mistral 5 Nano（Max）36。分數是發布時的評測快照。[3]
程式代理｜OpenRouter 彙整的 Coding Agent Index 為 DeepSeek 49（DeepSeek Harness）、Mistral Flash 43（Mistral Vibe）。測試框架不同，實際選型可用相同程式碼庫、工具與 token 預算重跑。[5]
長文與圖像｜Flash 和 Nano 都支援文字／圖片輸入與約 100 萬 token 上下文。OpenRouter 對兩個 Flash 型號列出相同的上下文長度，可從圖片輸入需求和團隊工作流程挑選。[2][5]
API 成本｜Mistral 官方未快取輸入／輸出每百萬 token，Flash 為 US$0.21／US$0.60，Nano 為 US$0.105／US$0.30。OpenRouter 的 DeepSeek 報價屬另一平台，估算實際成本時請用同平台、同一批輸入／輸出量比較。[2][5]',
    'draft', 'Mistral 5 Flash 公開預覽｜用同一個模型處理長文件、圖像與工具呼叫

要讓 AI 讀懂整份規格書、辨識附件截圖，再呼叫工具完成下一步？Mistral 5 Flash 可以把這些工作放進同一段流程。它支援文字與圖片輸入，提供約 100 萬 token 上下文，並支援結構化輸出與工具呼叫。[1][2]

Mistral 5 Flash 也提供開放權重，團隊可依授權和部署條件評估 API 與自管部署。在 Artificial Analysis 的發布評測中，Flash（Max）拿下 40 分，與 DeepSeek V4.1 Flash 1214（Max）的 41 分接近。若有大量例行請求，同系列、官方 API 單價較低的 Nano 也值得納入對照。[1][2][3]

從一個真實任務開始。用同一批文件、圖片和工具，試跑 Mistral 5 Flash、DeepSeek V4.1 Flash 1214 與 Mistral 5 Nano，再按完成率、回應時間與每次成功任務的成本選型。'
  )
)
ON CONFLICT(model_key) DO UPDATE SET
  retry_at=excluded.retry_at, updated=excluded.updated, payload=excluded.payload;
