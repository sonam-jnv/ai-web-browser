// services/gemini_client.js - Lightweight Google Gemini REST Client

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export const GEMINI_MODELS = [
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite (Recommended - Lowest Latency, Free Tier)"
  },
  {
    id: "gemini-flash-lite-latest",
    label: "Gemini Flash-Lite Latest (Auto-updated Lightweight Alias)"
  },
  {
    id: "gemini-flash-latest",
    label: "Gemini Flash Latest (Balanced - High Reasoning & Vision)"
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash (Advanced Reasoning & Vision)"
  }
];

const DEPRECATED_GEMINI_MODELS = new Set([
  "gemini-1.5-flash-8b",
  "gemini-1.5-flash-8b-001",
  "gemini-1.5-flash",
  "gemini-1.5-flash-001",
  "gemini-1.5-flash-002",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
  "gemini-2.5-flash-lite"
]);

const BLOCKED_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII"
]);

/**
 * Normalize model ID (fallback to default and strip optional "models/" prefix)
 * @param {string} [model]
 * @returns {string}
 */
function normalizeModelName(model) {
  const raw = typeof model === "string" ? model.trim() : "";
  const cleaned = raw.replace(/^models\//, "");
  return cleaned || DEFAULT_GEMINI_MODEL;
}

/**
 * Normalize a model ID and remap known retired/deprecated IDs to DEFAULT_GEMINI_MODEL.
 * @param {string} [model]
 * @returns {string}
 */
export function resolveGeminiModel(model) {
  const normalized = normalizeModelName(model);
  if (DEPRECATED_GEMINI_MODELS.has(normalized)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return normalized;
}

/**
 * Parse Retry-After header (seconds) into milliseconds
 * @param {Response} response
 * @returns {number|null}
 */
function parseRetryAfterMs(response) {
  const header = response.headers?.get?.("Retry-After");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

/**
 * Format user-friendly error messages based on HTTP status codes and API responses
 * @param {Response} response
 * @param {any} errorData
 * @returns {Error}
 */
function createGeminiError(response, errorData) {
  const status = response.status;
  const rawMessage = errorData?.error?.message || response.statusText || "Unknown error";
  let userMessage = rawMessage;

  if (status === 400) {
    if (rawMessage.toLowerCase().includes("api_key_invalid") || rawMessage.toLowerCase().includes("key not valid")) {
      userMessage = "Invalid Gemini API key. Please check your key in Settings.";
    } else {
      userMessage = `Bad request: ${rawMessage}`;
    }
  } else if (status === 401 || status === 403) {
    userMessage = "API Key unauthorized. Ensure the Gemini API is enabled in your Google Cloud or AI Studio console.";
  } else if (status === 404) {
    userMessage = "Model not found. The selected Gemini model may not be available in your region or is deprecated.";
  } else if (status === 429) {
    userMessage = "Rate limit reached (HTTP 429). The free tier quota has been temporarily exhausted. Please wait a moment.";
  } else if (status >= 500) {
    userMessage = "Google Gemini service error. Please try again shortly.";
  }

  const error = new Error(userMessage);
  error.status = status;
  error.rawMessage = rawMessage;
  error.details = errorData?.error?.details || [];
  const retryAfterMs = parseRetryAfterMs(response);
  if (retryAfterMs !== null) {
    error.retryAfterMs = retryAfterMs;
  }
  return error;
}

/**
 * Extract non-thought text from a Gemini response candidate.
 * @param {any} data
 * @returns {string}
 */
function extractCandidateText(data) {
  const candidate = data?.candidates?.[0];

  if (!candidate) {
    if (data?.promptFeedback?.blockReason) {
      throw new Error(`Content generation blocked by safety filters (${data.promptFeedback.blockReason}).`);
    }
    return "";
  }

  const parts = Array.isArray(candidate.content?.parts) ? candidate.content.parts : [];
  const text = parts
    .filter(p => typeof p?.text === "string" && !p.thought)
    .map(p => p.text)
    .join("");

  if (!text && BLOCKED_FINISH_REASONS.has(candidate.finishReason)) {
    throw new Error(`Content generation stopped by safety filters (${candidate.finishReason}).`);
  }

  return text;
}

/**
 * Normalize contents and payload structure for Gemini REST requests.
 * @param {Object} options
 * @returns {Object}
 */
function buildRequestPayload({ contents, systemInstruction, generationConfig }) {
  let formattedContents = [];
  if (typeof contents === "string") {
    formattedContents = [{ role: "user", parts: [{ text: contents }] }];
  } else if (Array.isArray(contents)) {
    formattedContents = contents.map(item => {
      if (typeof item === "string") {
        return { role: "user", parts: [{ text: item }] };
      }
      return item;
    });
  } else {
    throw new Error("Invalid contents format provided to Gemini client.");
  }

  const payload = { contents: formattedContents };

  if (typeof systemInstruction === "string" && systemInstruction.trim()) {
    payload.systemInstruction = {
      parts: [{ text: systemInstruction }]
    };
  } else if (systemInstruction && typeof systemInstruction === "object" && Array.isArray(systemInstruction.parts)) {
    payload.systemInstruction = systemInstruction;
  }

  if (generationConfig) {
    payload.generationConfig = generationConfig;
  }

  return payload;
}

/**
 * Execute fetch with unified offline / network error handling.
 * @param {string} endpoint
 * @param {Object} payload
 * @param {AbortSignal} [signal]
 * @returns {Promise<Response>}
 */
async function postGemini(endpoint, payload, signal) {
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload),
      signal
    });
  } catch (netErr) {
    if (netErr?.name === "AbortError") {
      throw netErr;
    }
    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const message = isOffline
      ? "Network offline. Please check your internet connection."
      : `Network error connecting to Gemini API: ${netErr.message}`;
    const error = new Error(message);
    error.status = 0;
    error.isOffline = isOffline;
    throw error;
  }

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw createGeminiError(response, errorData);
  }

  return response;
}

/**
 * Generate content using the Gemini REST API
 * @param {Object} options
 * @param {string} options.apiKey
 * @param {string} [options.model]
 * @param {Array|string} options.contents
 * @param {string|Object} [options.systemInstruction]
 * @param {Object} [options.generationConfig]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<string>} Generated text
 */
export async function generateContent({
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  contents,
  systemInstruction,
  generationConfig,
  signal
}) {
  if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("Gemini API key is required. Please set it in Settings.");
  }

  const normalizedModel = resolveGeminiModel(model);
  const endpoint = `${GEMINI_BASE_URL}/models/${encodeURIComponent(normalizedModel)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
  const payload = buildRequestPayload({ contents, systemInstruction, generationConfig });

  const response = await postGemini(endpoint, payload, signal);
  const data = await response.json();
  return extractCandidateText(data);
}

/**
 * Stream generated content using Gemini SSE endpoint (:streamGenerateContent?alt=sse).
 * @param {Object} options
 * @param {string} options.apiKey
 * @param {string} [options.model]
 * @param {Array|string} options.contents
 * @param {string|Object} [options.systemInstruction]
 * @param {Object} [options.generationConfig]
 * @param {AbortSignal} [options.signal]
 * @param {(delta: string, accumulated: string) => void} [options.onChunk]
 * @returns {Promise<string>} Complete generated text
 */
export async function generateContentStream({
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  contents,
  systemInstruction,
  generationConfig,
  signal,
  onChunk
}) {
  if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("Gemini API key is required. Please set it in Settings.");
  }

  const normalizedModel = resolveGeminiModel(model);
  const endpoint = `${GEMINI_BASE_URL}/models/${encodeURIComponent(normalizedModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey.trim())}`;
  const payload = buildRequestPayload({ contents, systemInstruction, generationConfig });

  const response = await postGemini(endpoint, payload, signal);

  // Fallback if environment does not expose a readable stream body
  if (!response.body || typeof response.body.getReader !== "function") {
    const data = await response.json();
    const text = extractCandidateText(data);
    if (text && typeof onChunk === "function") onChunk(text, text);
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let accumulated = "";

  function processSseEvent(rawEvent) {
    const dataLines = rawEvent
      .split(/\r?\n/)
      .filter(line => line.startsWith("data:"))
      .map(line => line.slice(5).trimStart());

    if (dataLines.length === 0) return;
    const jsonText = dataLines.join("\n").trim();
    if (!jsonText || jsonText === "[DONE]") return;

    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      return;
    }

    if (parsed.error) {
      const err = new Error(parsed.error.message || "Gemini streaming error.");
      err.status = parsed.error.code || 500;
      throw err;
    }

    const delta = extractCandidateText(parsed);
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

      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";

      for (const evt of events) {
        if (evt.trim()) processSseEvent(evt);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      processSseEvent(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  return accumulated;
}

/**
 * Validate an API key by sending a lightweight test ping
 * @param {string} apiKey
 * @param {string} [model="gemini-3.5-flash-lite"]
 * @returns {Promise<{success: boolean, model: string, message: string, status?: number}>}
 */
export async function testGeminiConnection(apiKey, model = DEFAULT_GEMINI_MODEL) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("Please enter an API key before testing connection.");
  }

  const normalizedModel = resolveGeminiModel(model);

  try {
    const responseText = await generateContent({
      apiKey,
      model: normalizedModel,
      contents: "Reply with the single word: OK",
      generationConfig: {
        maxOutputTokens: 64,
        temperature: 0.1
      }
    });

    return {
      success: true,
      model: normalizedModel,
      message: `Successfully connected to Gemini API (${normalizedModel}). Response: "${responseText.trim()}"`
    };
  } catch (err) {
    return {
      success: false,
      model: normalizedModel,
      message: err.message,
      status: err.status
    };
  }
}
