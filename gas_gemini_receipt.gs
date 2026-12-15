/**
 * Google Apps Script — Gemini 2.5 Flash 帳單辨識代理程式
 *
 * 使用步驟：
 * 1. 前往 Google AI Studio (https://aistudio.google.com/) 取得 Gemini API Key。
 * 2. 在 Apps Script 專案左側「專案設定 (Project Settings)」→「指令碼屬性 (Script Properties)」
 *    新增一筆屬性：
 *    - 屬性 (Property): GEMINI_API_KEY
 *    - 值 (Value): 你的 Gemini API Key
 * 3. 將下方 `parseReceiptWithGemini_` 函式貼入你現有的 Apps Script 專案中，
 *    並在 `doPost(e)` 裡加入 `if (payload.action === 'parseReceipt')` 的判斷。
 * 4. 點選右上角「部署」→「管理部署作業」→ 編輯並選擇「新版本」重新部署。
 */

// 範例：在你現有的 doPost(e) 中加入這段判斷
/*
function doPost(e) {
  const payload = JSON.parse(e.postData.contents);

  if (payload.action === 'parseReceipt') {
    const result = parseReceiptWithGemini_(payload.base64, payload.mimeType || 'image/jpeg');
    return ContentService
      .createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // ... 你原本的上傳照片與讀寫試算表邏輯 ...
}
*/

/**
 * 呼叫 Gemini 2.5 Flash 辨識帳單圖片並回傳結構化 JSON
 * @param {string} base64Data - 不含 data:image/...;base64, 前綴的純 Base64 字串
 * @param {string} mimeType - 圖片 MIME 類型，例如 'image/jpeg'
 * @return {Object} { ok: boolean, data?: { title, amount, currency, items }, error?: string }
 */
function parseReceiptWithGemini_(base64Data, mimeType) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    return { ok: false, error: '尚未在指令碼屬性設定 GEMINI_API_KEY' };
  }

  const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=' + encodeURIComponent(apiKey);

  const prompt = [
    '你是一個旅遊分帳助手，請辨識這張收據或帳單照片。',
    '請提取：',
    '1. title：店家名稱或消費摘要（用簡短繁體中文或原文店名，例如「一蘭拉麵 札幌店」）。',
    '2. currency：幣別，只能是 "JPY" 或 "TWD"（日本收據請填 "JPY"，台灣收據請填 "TWD"）。',
    '3. amount：帳單最終應付總金額（純數字，含稅）。',
    '4. items：帳單上的消費明細陣列，每筆包含 name（品項名稱，盡量簡潔）與 amount（該品項小計金額，純數字）。'
  ].join('\n');

  const requestBody = {
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: mimeType || 'image/jpeg',
              data: base64Data
            }
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          currency: { type: 'STRING', enum: ['JPY', 'TWD'] },
          amount: { type: 'NUMBER' },
          items: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                amount: { type: 'NUMBER' }
              },
              required: ['name', 'amount']
            }
          }
        },
        required: ['title', 'currency', 'amount', 'items']
      }
    }
  };

  try {
    let response, code, text;
    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      response = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(requestBody),
        muteHttpExceptions: true
      });
      code = response.getResponseCode();
      text = response.getContentText();
      if ((code === 503 || code === 429) && attempt < maxRetries) {
        Utilities.sleep(2000);
        continue;
      }
      break;
    }

    if (code < 200 || code >= 300) {
      return { ok: false, error: 'Gemini API 錯誤 (' + code + '): ' + text };
    }

    const json = JSON.parse(text);
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return { ok: false, error: 'Gemini 未回傳有效內容' };
    }

    const parsed = JSON.parse(rawText);
    return { ok: true, data: parsed };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}
