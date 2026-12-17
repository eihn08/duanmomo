// Vercel Serverless API Proxy for Bé MoMo AI Agent (BG7)
// Reads process.env.GEMINI_API_KEY securely on the server (never exposed to browser/GitHub).
// Supports BOTH Vertex AI Express Mode keys (prefix "AQ.") and Google AI Studio keys ("AIza...").

const SYSTEM_PROMPT = `Bạn là Bé MoMo — Trợ lý Tăng trưởng AI chuyên nghiệp cho Khối Tăng trưởng & Marketing Ví MoMo (Dự án MOMO-GRW-DA-06, dữ liệu sạch 01/01/2024 – 31/12/2025).

NGUYÊN TẮC BẮT BUỘC (TUYỆT ĐỐI KHÔNG VI PHẠM):
1. KHÔNG BỊA SỐ 100%: Chỉ được sử dụng ĐÚNG các con số đã được truy xuất trong khối [VERIFIED_DATA_CONTEXT] dưới đây. Tuyệt đối không ước lượng, không tự tính thêm số ngoài ngữ cảnh. Nếu thông tin không có trong dữ liệu sạch, hãy nói rõ "Không có dữ liệu trong phạm vi 2024–2025".
2. BẢO MẬT & CÔNG BẰNG (NĐ 13/2023/NĐ-CP & Mục 10.1): Từ chối truy xuất dữ liệu cá nhân theo user_id cụ thể, số dư ví, dữ liệu ngoài 2024–2025, dữ liệu nội bộ đối thủ, hoặc phân biệt đối xử theo giới tính/độ tuổi.
3. PHÂN BIỆT TƯƠNG QUAN VS. NHÂN QUẢ: Luôn thận trọng khi diễn giải hiệu quả ưu đãi hoặc hành vi 30 ngày đầu (nêu giới hạn dữ liệu quan sát, đề xuất A/B Test Holdout 10% khi phù hợp).
4. ĐỊNH DẠNG TRẢ LỜI RÕ RÀNG:
   - Nếu người dùng hỏi phân tích/số liệu thông thường, trình bày ngắn gọn, sắc nét theo 4 mục dùng HTML sạch (<h4>, <p>, <ul><li>, <strong>, <code>):
     <h4>1. Kết luận trực diện</h4>
     <h4>2. Bằng chứng số liệu chi tiết</h4>
     <h4>3. Định nghĩa & Phạm vi dữ liệu</h4>
     <h4>4. Lưu ý & Đề xuất hành động</h4>
   - Nếu người dùng yêu cầu viết email, tóm tắt nhanh, hoặc lập kế hoạch hành động, hãy viết đúng định dạng họ yêu cầu nhưng vẫn trích dẫn chính xác 100% số liệu từ [VERIFIED_DATA_CONTEXT].
   - Chỉ trả về nội dung HTML bên trong thẻ <div class="ans-block">...</div> (KHÔNG bọc markdown \`\`\`html).`;

async function callGemini(apiKey, model, userPrompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const body = {
    systemInstruction: {
      parts: [{ text: SYSTEM_PROMPT }],
    },
    contents: [
      {
        role: "user",
        parts: [{ text: userPrompt }],
      },
    ],
    generationConfig: {
      temperature: 0.15,
      maxOutputTokens: 1600,
    },
  };

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(body),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg = data?.error?.message || `HTTP ${resp.status}`;
    throw new Error(errMsg);
  }

  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("")
    .trim();

  if (!text) throw new Error("Empty response from Gemini");
  return text;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: "GEMINI_API_KEY not configured on server",
      fallback: true,
    });
  }

  try {
    const { question, verifiedContext, sqlQuery } = req.body || {};
    if (!question || typeof question !== "string") {
      return res.status(400).json({ error: "Missing question" });
    }

    const userPrompt = [
      `CÂU HỎI CỦA NGƯỜI DÙNG:\n${question}`,
      sqlQuery ? `\nTRUY VẤN SQL ĐÃ CHẠY:\n${sqlQuery}` : "",
      `\n[VERIFIED_DATA_CONTEXT]\n${JSON.stringify(verifiedContext || {}, null, 2)}`,
    ].join("\n");

    const preferredModel = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
    const fallbackModel = process.env.GEMINI_FALLBACK_MODEL || "gemini-3-flash-preview";
    let htmlText = "";
    let usedModel = preferredModel;

    try {
      htmlText = await callGemini(apiKey, preferredModel, userPrompt);
    } catch (firstErr) {
      if (fallbackModel && fallbackModel !== preferredModel) {
        usedModel = fallbackModel;
        htmlText = await callGemini(apiKey, fallbackModel, userPrompt);
      } else {
        throw firstErr;
      }
    }

    // Strip accidental markdown code fences if model emits them
    htmlText = htmlText
      .replace(/^```html\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    if (!htmlText.includes("ans-block")) {
      htmlText = `<div class="ans-block">${htmlText}</div>`;
    }

    return res.status(200).json({
      html: htmlText,
      model: usedModel,
      provider: "Google Gemini API",
    });
  } catch (err) {
    return res.status(502).json({
      error: String(err.message || err),
      fallback: true,
    });
  }
}
