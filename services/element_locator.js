// services/element_locator.js — "Find It for Me" Natural Language Element Locator (Phase 3 / Task 3.4)
// Maps a natural language query against the Compact JSON Action Map via LLM,
// then scrolls the matching element into view and pulses its badge red without clicking.

import { buildActionMapPayload } from "./action_map_serializer.js";
import { generateWithResilience, parseJsonSafe } from "./ai_gateway.js";
import { highlightBadgeInTab, scanElementsInTab } from "./element_scanner_client.js";
import { DEFAULT_GEMINI_MODEL } from "./gemini_client.js";
import { DEFAULT_GROQ_MODEL } from "./groq_client.js";
import {
  buildFindElementPrompt,
  buildFindElementSystemPrompt,
  FIND_ELEMENT_RESPONSE_SCHEMA
} from "./prompt_templates.js";

/**
 * Extract and parse a JSON object from LLM output, tolerating markdown fences or brief prose (EC-403).
 * @param {string} rawText
 * @returns {Object}
 */
function parseLocatorResponse(rawText) {
  try {
    return parseJsonSafe(rawText);
  } catch {
    const match = String(rawText ?? "").match(/\{[\s\S]*\}/);
    if (match) {
      return JSON.parse(match[0]);
    }
    throw new Error("AI returned an invalid response while locating the element.");
  }
}

/**
 * Locate an interactive element on `tabId` from a natural language query.
 * Automatically scans the page if `scanPayload` / `actionMap` are not supplied.
 * Never clicks or mutates form values — only scrolls into view and pulses the target badge.
 *
 * @param {Object} params
 * @param {number} params.tabId
 * @param {string} params.query
 * @param {Object} [params.scanPayload]
 * @param {Object} [params.actionMap]
 * @param {boolean} [params.includeOverlays=false]
 * @param {string} params.geminiApiKey
 * @param {string} [params.groqApiKey=""]
 * @param {string} [params.model]
 * @param {string} [params.groqModel]
 * @param {string} [params.language="english"]
 * @param {AbortSignal} [params.signal]
 * @param {Function} [params.onRetry]
 * @param {Function} [params.onFallback]
 * @returns {Promise<Object>}
 */
export async function locateElementByQuery({
  tabId,
  query,
  scanPayload = null,
  actionMap = null,
  includeOverlays = false,
  geminiApiKey,
  groqApiKey = "",
  model = DEFAULT_GEMINI_MODEL,
  groqModel = DEFAULT_GROQ_MODEL,
  language = "english",
  signal,
  onRetry,
  onFallback
}) {
  const trimmedQuery = String(query ?? "").trim();
  if (!trimmedQuery) {
    throw new Error("Please enter what you want to find on this page.");
  }

  if (!tabId) {
    throw new Error("No active browser tab found.");
  }

  if (!geminiApiKey || !String(geminiApiKey).trim()) {
    throw new Error("Gemini API key is missing. Please configure it in Settings.");
  }

  let effectiveScan = scanPayload;
  if (!effectiveScan || !Array.isArray(effectiveScan.elements)) {
    effectiveScan = await scanElementsInTab(tabId, { includeOverlays });
  }

  let effectiveMap = actionMap;
  if (!effectiveMap || !Array.isArray(effectiveMap.entries)) {
    effectiveMap = buildActionMapPayload(effectiveScan);
  }

  if (!effectiveMap.entries.length) {
    return {
      found: false,
      elementId: null,
      element: null,
      reason: "No interactive elements were detected on this page.",
      confidence: "low",
      highlighted: false,
      provider: null,
      fallbackUsed: false,
      scanPayload: effectiveScan,
      actionMap: effectiveMap
    };
  }

  const systemInstruction = buildFindElementSystemPrompt(language);
  const prompt = buildFindElementPrompt({
    query: trimmedQuery,
    actionMapJson: effectiveMap.json,
    pageTitle: effectiveScan.title || "",
    pageUrl: effectiveScan.url || ""
  });

  const aiResult = await generateWithResilience({
    geminiApiKey: String(geminiApiKey).trim(),
    groqApiKey: String(groqApiKey || "").trim(),
    model,
    groqModel,
    contents: prompt,
    systemInstruction,
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 256,
      responseMimeType: "application/json",
      responseSchema: FIND_ELEMENT_RESPONSE_SCHEMA
    },
    signal,
    onRetry,
    onFallback
  });

  const parsed = parseLocatorResponse(aiResult.text);
  const rawId = parsed?.element_id != null ? Number(parsed.element_id) : null;
  const matchedEntry =
    parsed?.found && Number.isFinite(rawId)
      ? effectiveMap.entries.find((entry) => Number(entry.id) === rawId) || null
      : null;

  if (!matchedEntry) {
    return {
      found: false,
      elementId: null,
      element: null,
      reason:
        typeof parsed?.reason === "string" && parsed.reason.trim()
          ? parsed.reason.trim()
          : `No matching interactive element found for "${trimmedQuery}".`,
      confidence: parsed?.confidence || "low",
      highlighted: false,
      provider: aiResult.provider,
      model: aiResult.model,
      fallbackUsed: aiResult.fallbackUsed,
      scanPayload: effectiveScan,
      actionMap: effectiveMap
    };
  }

  const highlightRes = await highlightBadgeInTab(tabId, matchedEntry.id);

  return {
    found: true,
    elementId: matchedEntry.id,
    element: matchedEntry,
    reason:
      typeof parsed?.reason === "string" && parsed.reason.trim()
        ? parsed.reason.trim()
        : `Matched #${matchedEntry.id} (${matchedEntry.label || matchedEntry.tag}).`,
    confidence: parsed?.confidence || "medium",
    highlighted: Boolean(highlightRes?.success),
    provider: aiResult.provider,
    model: aiResult.model,
    fallbackUsed: aiResult.fallbackUsed,
    scanPayload: effectiveScan,
    actionMap: effectiveMap
  };
}
