// services/ai_gateway.js - Multi-Tier Free Resilience Engine (Phase 2 / Task 2.4)
// Tier 1: Gemini Flash-Lite -> HTTP 429 exponential backoff (1s, 2s, 4s; max 3 retries)
// Tier 2: Groq Cloud fallback (llama-3.3-70b-versatile) when configured (text-only)
// Also provides EC-403 safe JSON parsing helper for downstream agent steps.

import {
  DEFAULT_GEMINI_MODEL,
  generateContent,
  generateContentStream,
  resolveGeminiModel
} from "./gemini_client.js";
import {
  DEFAULT_GROQ_MODEL,
  generateGroqContent,
  generateGroqContentStream
} from "./groq_client.js";

export const RETRY_DELAYS_MS = [1000, 2000, 4000];
export const RATE_LIMIT_EXHAUSTED_MESSAGE =
  "Free tier rate limit reached. Please wait 30 seconds or try again.";

/**
 * Sleep for `ms` milliseconds, rejecting promptly with AbortError if signal aborts.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function delayWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr = new Error("The operation was aborted.");
      abortErr.name = "AbortError";
      reject(abortErr);
      return;
    }

    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      const abortErr = new Error("The operation was aborted.");
      abortErr.name = "AbortError";
      reject(abortErr);
    }

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

/**
 * Detect whether a Gemini `contents` payload includes inline image bytes.
 * Text-only Groq fallback cannot accept multimodal images.
 * @param {Array|string} contents
 * @returns {boolean}
 */
export function hasImageContent(contents) {
  if (!Array.isArray(contents)) return false;
  return contents.some(
    (item) =>
      Array.isArray(item?.parts) &&
      item.parts.some((p) => Boolean(p?.inline_data || p?.inlineData))
  );
}

/**
 * Build the standardized rate-limit exhausted error shown when all tiers fail.
 * @param {Error} [cause]
 * @returns {Error}
 */
function createRateLimitExhaustedError(cause) {
  const error = new Error(RATE_LIMIT_EXHAUSTED_MESSAGE);
  error.status = 429;
  error.code = "RATE_LIMIT_EXHAUSTED";
  if (cause) error.cause = cause;
  return error;
}

/**
 * Safely parse JSON returned by an LLM, stripping optional ```json markdown fences (EC-403).
 * @param {string} rawText
 * @returns {any}
 */
export function parseJsonSafe(rawText) {
  const cleaned = String(rawText ?? "")
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .trim();
  return JSON.parse(cleaned);
}

/**
 * Shared resilience runner for both standard and streaming requests.
 * @param {Object} params
 * @param {boolean} params.stream
 * @returns {Promise<{text: string, provider: "gemini"|"groq", model: string, fallbackUsed: boolean, retries: number}>}
 */
async function executeWithResilience({
  stream,
  geminiApiKey,
  groqApiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  groqModel = DEFAULT_GROQ_MODEL,
  contents,
  systemInstruction,
  generationConfig,
  signal,
  onChunk,
  onRetry,
  onFallback
}) {
  const resolvedGeminiModel = resolveGeminiModel(model);
  const maxRetries = RETRY_DELAYS_MS.length;
  let retries = 0;
  let lastError = null;

  // Tier 1: Gemini with exponential backoff on HTTP 429
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const text = stream
        ? await generateContentStream({
            apiKey: geminiApiKey,
            model: resolvedGeminiModel,
            contents,
            systemInstruction,
            generationConfig,
            signal,
            onChunk
          })
        : await generateContent({
            apiKey: geminiApiKey,
            model: resolvedGeminiModel,
            contents,
            systemInstruction,
            generationConfig,
            signal
          });

      return {
        text,
        provider: "gemini",
        model: resolvedGeminiModel,
        fallbackUsed: false,
        retries
      };
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      lastError = err;

      if (err?.status === 429 && attempt < maxRetries) {
        const baseDelay = RETRY_DELAYS_MS[attempt];
        const retryDelayMs =
          typeof err.retryAfterMs === "number" && err.retryAfterMs > 0
            ? Math.min(err.retryAfterMs, 8000)
            : baseDelay;

        retries = attempt + 1;
        onRetry?.({
          provider: "gemini",
          model: resolvedGeminiModel,
          attempt: retries,
          maxRetries,
          delayMs: retryDelayMs
        });

        await delayWithAbort(retryDelayMs, signal);
        continue;
      }

      break;
    }
  }

  // Tier 2: Groq Free Fallback (only on rate limit 429 and when content is text-only)
  const canUseGroqFallback =
    lastError?.status === 429 &&
    typeof groqApiKey === "string" &&
    groqApiKey.trim().length > 0 &&
    !hasImageContent(contents);

  if (canUseGroqFallback) {
    onFallback?.({
      provider: "groq",
      model: groqModel,
      reason: "rate_limit",
      label: "Switched to Groq Fallback"
    });

    try {
      const text = stream
        ? await generateGroqContentStream({
            apiKey: groqApiKey,
            model: groqModel,
            contents,
            systemInstruction,
            generationConfig,
            signal,
            onChunk
          })
        : await generateGroqContent({
            apiKey: groqApiKey,
            model: groqModel,
            contents,
            systemInstruction,
            generationConfig,
            signal
          });

      return {
        text,
        provider: "groq",
        model: groqModel,
        fallbackUsed: true,
        retries
      };
    } catch (groqErr) {
      if (groqErr?.name === "AbortError") throw groqErr;
      if (groqErr?.status === 429 || lastError?.status === 429) {
        throw createRateLimitExhaustedError(groqErr);
      }
      throw groqErr;
    }
  }

  if (lastError?.status === 429) {
    throw createRateLimitExhaustedError(lastError);
  }

  throw lastError || new Error("AI request failed.");
}

/**
 * Execute a non-streaming AI request with HTTP 429 backoff and optional Groq fallback.
 */
export function generateWithResilience(options) {
  return executeWithResilience({ ...options, stream: false });
}

/**
 * Execute a streaming AI request with HTTP 429 backoff and optional Groq fallback.
 */
export function generateStreamWithResilience(options) {
  return executeWithResilience({ ...options, stream: true });
}
