// services/groq_client.js - Lightweight Groq Cloud REST Client (Fallback)

const GROQ_BASE_URL = "https://api.groq.com/openai/v1/chat/completions";
export const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";

/**
 * Create a normalized Error from a Groq HTTP response.
 * @param {Response} response
 * @param {any} errData
 * @returns {Error}
 */
function createGroqError(response, errData) {
  const status = response.status;
  const rawMessage = errData?.error?.message || response.statusText || `HTTP ${status}`;
  const error = new Error(
    status === 429
      ? "Groq free tier rate limit reached (HTTP 429). Please wait a moment."
      : `Groq error (${status}): ${rawMessage}`
  );
  error.status = status;
  error.rawMessage = rawMessage;
  return error;
}

/**
 * Convert Gemini-style contents + systemInstruction into OpenAI/Groq chat messages.
 * @param {Array|string} contents
 * @param {string|Object} [systemInstruction]
 * @returns {Array<{role: string, content: string}>}
 */
export function convertGeminiContentsToGroqMessages(contents, systemInstruction) {
  const messages = [];

  if (typeof systemInstruction === "string" && systemInstruction.trim()) {
    messages.push({ role: "system", content: systemInstruction.trim() });
  } else if (systemInstruction && Array.isArray(systemInstruction.parts)) {
    const sysText = systemInstruction.parts
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .filter(Boolean)
      .join("\n")
      .trim();
    if (sysText) messages.push({ role: "system", content: sysText });
  }

  if (typeof contents === "string") {
    messages.push({ role: "user", content: contents });
    return messages;
  }

  if (Array.isArray(contents)) {
    for (const item of contents) {
      if (typeof item === "string") {
        messages.push({ role: "user", content: item });
        continue;
      }
      const role = item?.role === "model" ? "assistant" : item?.role || "user";
      const text = Array.isArray(item?.parts)
        ? item.parts
          .map((p) => (typeof p?.text === "string" ? p.text : ""))
          .filter(Boolean)
          .join("\n")
        : "";
      if (text) {
        messages.push({ role, content: text });
      }
    }
  }

  return messages;
}

/**
 * Generate a non-streaming completion via Groq Cloud (Tier 2 Fallback).
 * @param {Object} options
 * @param {string} options.apiKey
 * @param {string} [options.model="llama-3.3-70b-versatile"]
 * @param {Array|string} options.contents
 * @param {string|Object} [options.systemInstruction]
 * @param {Object} [options.generationConfig]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<string>}
 */
export async function generateGroqContent({
  apiKey,
  model = DEFAULT_GROQ_MODEL,
  contents,
  systemInstruction,
  generationConfig,
  signal
}) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("Groq API key is required for fallback.");
  }

  const body = {
    model,
    messages: convertGeminiContentsToGroqMessages(contents, systemInstruction)
  };
  if (typeof generationConfig?.temperature === "number") {
    body.temperature = generationConfig.temperature;
  }
  if (typeof generationConfig?.maxOutputTokens === "number") {
    body.max_tokens = generationConfig.maxOutputTokens;
  }

  let response;
  try {
    response = await fetch(GROQ_BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey.trim()}`
      },
      body: JSON.stringify(body),
      signal
    });
  } catch (netErr) {
    if (netErr?.name === "AbortError") throw netErr;
    const error = new Error(`Network error connecting to Groq API: ${netErr.message}`);
    error.status = 0;
    throw error;
  }

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw createGroqError(response, errData);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content || "";
}

/**
 * Stream a completion via Groq Cloud SSE endpoint (Tier 2 Fallback).
 * @param {Object} options
 * @param {string} options.apiKey
 * @param {string} [options.model="llama-3.3-70b-versatile"]
 * @param {Array|string} options.contents
 * @param {string|Object} [options.systemInstruction]
 * @param {Object} [options.generationConfig]
 * @param {AbortSignal} [options.signal]
 * @param {(delta: string, accumulated: string) => void} [options.onChunk]
 * @returns {Promise<string>}
 */
export async function generateGroqContentStream({
  apiKey,
  model = DEFAULT_GROQ_MODEL,
  contents,
  systemInstruction,
  generationConfig,
  signal,
  onChunk
}) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("Groq API key is required for fallback.");
  }

  const body = {
    model,
    stream: true,
    messages: convertGeminiContentsToGroqMessages(contents, systemInstruction)
  };
  if (typeof generationConfig?.temperature === "number") {
    body.temperature = generationConfig.temperature;
  }
  if (typeof generationConfig?.maxOutputTokens === "number") {
    body.max_tokens = generationConfig.maxOutputTokens;
  }

  let response;
  try {
    response = await fetch(GROQ_BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey.trim()}`
      },
      body: JSON.stringify(body),
      signal
    });
  } catch (netErr) {
    if (netErr?.name === "AbortError") throw netErr;
    const error = new Error(`Network error connecting to Groq API: ${netErr.message}`);
    error.status = 0;
    throw error;
  }

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw createGroqError(response, errData);
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const data = await response.json();
    const text = data.choices?.[0]?.message?.content || "";
    if (text && typeof onChunk === "function") onChunk(text, text);
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let accumulated = "";

  function processEventLine(line) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const jsonText = trimmed.slice(5).trim();
    if (!jsonText || jsonText === "[DONE]") return;

    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      return;
    }

    const delta = parsed.choices?.[0]?.delta?.content || "";
    if (delta) {
      accumulated += delta;
      if (typeof onChunk === "function") {
        onChunk(delta, accumulated);
      }
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) {
        processEventLine(line);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processEventLine(line);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return accumulated;
}

/**
 * Test a Groq API Key by sending a minimal test query
 * @param {string} apiKey
 * @param {string} [model="llama-3.3-70b-versatile"]
 * @returns {Promise<{success: boolean, model: string, message: string}>}
 */
export async function testGroqConnection(apiKey, model = DEFAULT_GROQ_MODEL) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("Please enter a Groq API key before testing connection.");
  }

  try {
    const response = await fetch(GROQ_BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey.trim()}`
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Reply with the single word: OK" }],
        max_tokens: 10,
        temperature: 0.1
      })
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const msg = errData?.error?.message || response.statusText || `HTTP ${response.status}`;
      return {
        success: false,
        model,
        message: `Groq error (${response.status}): ${msg}`,
        status: response.status
      };
    }

    const data = await response.json();
    const reply = data.choices?.[0]?.message?.content?.trim() || "OK";

    return {
      success: true,
      model,
      message: `Successfully connected to Groq API (${model}). Response: "${reply}"`
    };
  } catch (err) {
    return {
      success: false,
      model,
      message: `Network error connecting to Groq API: ${err.message}`,
      status: 0
    };
  }
}
