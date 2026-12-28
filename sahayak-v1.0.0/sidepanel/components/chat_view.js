// sidepanel/components/chat_view.js - Grounded Page Chat UI (Phase 2 / Task 2.1)
// Implements strict anti-hallucination page chat, SSE streaming, safe markdown rendering,
// and YouTube transcript timestamp support.

import {
  DEFAULT_GEMINI_MODEL,
  resolveGeminiModel
} from "../../services/gemini_client.js";
import { generateStreamWithResilience } from "../../services/ai_gateway.js";
import {
  CONTEXT_MENU_ACTION_META,
  buildContextMenuActionPrompt,
  buildContextMenuSystemPrompt,
  buildGroundedChatSystemPrompt,
  buildScreenshotPrompt,
  buildScreenshotSystemPrompt
} from "../../services/prompt_templates.js";
import {
  extractArticleFromTab,
  getSidePanelActiveTab,
  isPdfUrl,
  isRestrictedPageUrl
} from "../../services/article_extractor.js";
import {
  getYouTubeVideoData,
  isYouTubeUrl,
  parseTimestampToSeconds,
  seekYouTubeVideo
} from "../../services/youtube_parser.js";
import { getProfileForPrompts } from "../../services/profile_storage.js";
import { interpolateSkillTemplate } from "../../services/skills_storage.js";

const MAX_HISTORY_MESSAGES = 12;
const MAX_IMAGE_WIDTH = 1920;
const MAX_IMAGE_HEIGHT = 1080;

/**
 * Extract raw base64 payload from a data URL.
 * @param {string} dataUrl
 * @returns {string}
 */
function stripDataUrlPrefix(dataUrl) {
  if (typeof dataUrl !== "string") return "";
  const idx = dataUrl.indexOf(",");
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

/**
 * Load an image from a data URL.
 * @param {string} dataUrl
 * @returns {Promise<HTMLImageElement>}
 */
function loadImageElement(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load captured screenshot image."));
    img.src = dataUrl;
  });
}

/**
 * Crop (optional) and downsample a screenshot to max 1920x1080 JPEG (quality 0.8) (EC-502, EC-503).
 * Uses naturalWidth/displayWidth ratio so High-DPI/Retina displays crop accurately.
 * @param {string} dataUrl
 * @param {{x: number, y: number, w: number, h: number}|null} cropRect
 * @param {{width: number, height: number}|null} displayRect
 * @returns {Promise<{dataUrl: string, base64: string, mimeType: string, width: number, height: number}>}
 */
async function processScreenshotForGemini(dataUrl, cropRect = null, displayRect = null) {
  const img = await loadImageElement(dataUrl);

  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (cropRect && displayRect && displayRect.width > 0 && displayRect.height > 0) {
    const scaleX = img.naturalWidth / displayRect.width;
    const scaleY = img.naturalHeight / displayRect.height;
    sx = Math.max(0, Math.round(cropRect.x * scaleX));
    sy = Math.max(0, Math.round(cropRect.y * scaleY));
    sw = Math.min(img.naturalWidth - sx, Math.max(1, Math.round(cropRect.w * scaleX)));
    sh = Math.min(img.naturalHeight - sy, Math.max(1, Math.round(cropRect.h * scaleY)));
  }

  let outW = sw;
  let outH = sh;
  const downscale = Math.min(1, MAX_IMAGE_WIDTH / outW, MAX_IMAGE_HEIGHT / outH);
  outW = Math.max(1, Math.round(outW * downscale));
  outH = Math.max(1, Math.round(outH * downscale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

  const outDataUrl = canvas.toDataURL("image/jpeg", 0.8);
  return {
    dataUrl: outDataUrl,
    base64: stripDataUrlPrefix(outDataUrl),
    mimeType: "image/jpeg",
    width: outW,
    height: outH
  };
}

/**
 * Escape raw HTML entities to guarantee CSP & XSS safety.
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Apply inline markdown formatting to an already HTML-escaped line.
 * Protects inline code spans before processing bold, italic, and timestamps.
 * @param {string} escapedLine
 * @param {boolean} allowTimestamps
 * @returns {string}
 */
function formatInlineMarkdown(escapedLine, allowTimestamps) {
  const codeSpans = [];
  let line = escapedLine.replace(/`([^`\n]+)`/g, (_, code) => {
    const token = `@@INLINECODE${codeSpans.length}@@`;
    codeSpans.push(`<code class="chat-inline-code">${code}</code>`);
    return token;
  });

  if (allowTimestamps) {
    line = line.replace(
      /\[(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[-–]\s*(\d{1,2}:\d{2}(?::\d{2})?))?\]/g,
      (_, startStr, endStr) => {
        const seconds = parseTimestampToSeconds(startStr);
        const label = endStr ? `${startStr}–${endStr}` : startStr;
        return `<button type="button" class="timestamp-pill" data-seconds="${seconds}" title="Jump to ${startStr} in video"><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>${label}</span></button>`;
      }
    );
  }

  line = line.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  line = line.replace(/(^|[^\*])\*([^\s*][^*]*?)\*(?!\*)/g, "$1<em>$2</em>");

  return line.replace(/@@INLINECODE(\d+)@@/g, (_, idx) => codeSpans[Number(idx)] || "");
}

/**
 * Safe vanilla Markdown renderer for streaming chat bubbles (MV3 CSP compliant).
 * Supports fenced code blocks, inline code, bold, italic, headings, blockquotes,
 * ordered/unordered lists, and optional clickable YouTube timestamp pills.
 * @param {string} rawMarkdown
 * @param {Object} [options]
 * @param {boolean} [options.allowTimestamps=false]
 * @returns {string}
 */
export function renderChatMarkdown(rawMarkdown, { allowTimestamps = false } = {}) {
  if (!rawMarkdown) return "";

  // Extract fenced code blocks first (including unclosed blocks mid-stream)
  const codeBlocks = [];
  const withPlaceholders = String(rawMarkdown).replace(
    /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)(?:```|$)/g,
    (_, lang, code) => {
      const safeLang = escapeHtml(lang || "");
      const safeCode = escapeHtml(code.replace(/\r?\n$/, ""));
      const header = safeLang ? `<div class="chat-code-lang">${safeLang}</div>` : "";
      const token = `\n@@CODEBLOCK${codeBlocks.length}@@\n`;
      codeBlocks.push(
        `<div class="chat-code-wrapper">${header}<pre class="chat-code-block"><code>${safeCode}</code></pre></div>`
      );
      return token;
    }
  );

  const lines = escapeHtml(withPlaceholders).split(/\r?\n/);
  const output = [];
  let listType = null; // "ul" | "ol" | null

  function closeList() {
    if (listType) {
      output.push(`</${listType}>`);
      listType = null;
    }
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    const codeMatch = trimmed.match(/^@@CODEBLOCK(\d+)@@$/);
    if (codeMatch) {
      closeList();
      output.push(codeBlocks[Number(codeMatch[1])] || "");
      continue;
    }

    if (!trimmed) {
      closeList();
      continue;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      closeList();
      const text = trimmed.replace(/^#{1,3}\s+/, "");
      output.push(`<h4 class="chat-heading">${formatInlineMarkdown(text, allowTimestamps)}</h4>`);
      continue;
    }

    if (trimmed.startsWith("&gt;")) {
      closeList();
      const text = trimmed.replace(/^&gt;\s*/, "");
      output.push(
        `<blockquote class="chat-blockquote">${formatInlineMarkdown(text, allowTimestamps)}</blockquote>`
      );
      continue;
    }

    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (listType !== "ul") {
        closeList();
        output.push('<ul class="chat-list">');
        listType = "ul";
      }
      output.push(`<li>${formatInlineMarkdown(ulMatch[1], allowTimestamps)}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listType !== "ol") {
        closeList();
        output.push('<ol class="chat-list chat-list-ordered">');
        listType = "ol";
      }
      output.push(`<li>${formatInlineMarkdown(olMatch[1], allowTimestamps)}</li>`);
      continue;
    }

    closeList();
    output.push(`<p class="chat-paragraph">${formatInlineMarkdown(trimmed, allowTimestamps)}</p>`);
  }

  closeList();
  return output.join("\n");
}

/**
 * Initialize and mount the Grounded Page Chat view.
 * @param {HTMLElement} container
 * @param {Object} [options]
 * @param {() => void} [options.onNavigateToSettings]
 * @returns {Promise<() => void>} Teardown function cleaning up listeners and active streams
 */
export async function initChatView(container, options = {}) {
  const {
    onNavigateToSettings,
    pendingAction = null,
    pendingSkill = null,
    onRegisterContextActionHandler = null
  } = options;

  container.innerHTML = `
    <div class="chat-view" id="chatViewRoot">
      <!-- Compact Grounded Context Header -->
      <div class="chat-context-bar" id="chatContextBar">
        <div class="chat-context-info">
          <div class="chat-context-top">
            <span class="page-preview-badge badge-article" id="chatSourceBadge">
              <span id="chatSourceText">Checking page...</span>
            </span>
            <span class="chat-context-state" id="chatContextState">Not loaded</span>
            <span class="lang-indicator-pill" id="chatLangIndicator">EN</span>
          </div>
          <div class="chat-context-title" id="chatContextTitle">Loading current tab...</div>
        </div>
        <div class="chat-header-actions">
          <button type="button" class="btn btn-secondary btn-capture-ask" id="btnCaptureAsk" title="Capture & Ask (screenshot visible tab)">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
              <circle cx="12" cy="13" r="4"></circle>
            </svg>
            <span>Capture</span>
          </button>
          <button type="button" class="btn btn-secondary btn-icon" id="btnRefreshContext" title="Refresh page context">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="23 4 23 10 17 10"></polyline>
              <polyline points="1 20 1 14 7 14"></polyline>
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
            </svg>
          </button>
          <button type="button" class="btn btn-secondary btn-icon" id="btnClearChat" title="Clear conversation">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
              <path d="M10 11v6"></path>
              <path d="M14 11v6"></path>
            </svg>
          </button>
        </div>
      </div>

      <!-- Notice Banner (System page / API Key / Error) -->
      <div class="summary-notice-box chat-notice-box" id="chatNoticeBox" style="display: none;"></div>

      <!-- Scrollable Message List -->
      <div class="chat-messages" id="chatMessages" role="log" aria-live="polite">
        <div class="chat-welcome" id="chatWelcome">
          <div class="chat-welcome-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
            </svg>
          </div>
          <h3>Ask anything about this page</h3>
          <p>Answers are strictly grounded in the active page content. If a fact isn't on the page, Sahayak says so.</p>
          <div class="chat-starters" id="chatStarters"></div>
        </div>
      </div>

      <!-- Screenshot Preview & Optional Crop Box (Task 2.3) -->
      <div class="chat-capture-preview" id="capturePreview" style="display: none;">
        <div class="capture-preview-header">
          <span class="capture-preview-label" id="capturePreviewLabel">Screenshot ready — drag on image to crop</span>
          <span class="capture-preview-dims" id="capturePreviewDims"></span>
        </div>
        <div class="capture-crop-stage" id="captureCropStage">
          <img id="capturePreviewImg" class="capture-preview-img" alt="Captured tab screenshot preview" draggable="false" />
          <div class="capture-crop-rect" id="captureCropRect" style="display: none;"></div>
        </div>
        <div class="capture-preview-actions">
          <button type="button" class="btn btn-sm btn-primary" id="btnApplyCrop" disabled>Apply Crop</button>
          <button type="button" class="btn btn-sm btn-secondary" id="btnResetCrop" style="display: none;">Reset</button>
          <button type="button" class="btn btn-sm btn-secondary" id="btnRemoveCapture">Remove</button>
        </div>
      </div>

      <!-- Sticky Auto-Resizing Composer -->
      <form class="chat-composer" id="chatComposer">
        <textarea
          id="chatInput"
          class="chat-textarea"
          rows="1"
          placeholder="Ask a question about this page..."
          aria-label="Ask a question about the current page"
        ></textarea>
        <button type="submit" class="btn btn-primary chat-send-btn" id="btnSendChat" title="Send message (Enter)">
          <svg id="chatSendIcon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="22" y1="2" x2="11" y2="13"></line>
            <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
          </svg>
          <svg id="chatStopIcon" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" style="display: none;">
            <rect x="6" y="6" width="12" height="12" rx="2"></rect>
          </svg>
        </button>
      </form>
    </div>
  `;

  // DOM refs
  const chatSourceBadge = container.querySelector("#chatSourceBadge");
  const chatSourceText = container.querySelector("#chatSourceText");
  const chatContextState = container.querySelector("#chatContextState");
  const chatLangIndicator = container.querySelector("#chatLangIndicator");
  const chatContextTitle = container.querySelector("#chatContextTitle");
  const btnCaptureAsk = container.querySelector("#btnCaptureAsk");
  const btnRefreshContext = container.querySelector("#btnRefreshContext");
  const btnClearChat = container.querySelector("#btnClearChat");
  const capturePreview = container.querySelector("#capturePreview");
  const capturePreviewLabel = container.querySelector("#capturePreviewLabel");
  const capturePreviewDims = container.querySelector("#capturePreviewDims");
  const captureCropStage = container.querySelector("#captureCropStage");
  const capturePreviewImg = container.querySelector("#capturePreviewImg");
  const captureCropRect = container.querySelector("#captureCropRect");
  const btnApplyCrop = container.querySelector("#btnApplyCrop");
  const btnResetCrop = container.querySelector("#btnResetCrop");
  const btnRemoveCapture = container.querySelector("#btnRemoveCapture");
  const chatNoticeBox = container.querySelector("#chatNoticeBox");
  const chatMessages = container.querySelector("#chatMessages");
  const chatWelcome = container.querySelector("#chatWelcome");
  const chatStarters = container.querySelector("#chatStarters");
  const chatComposer = container.querySelector("#chatComposer");
  const chatInput = container.querySelector("#chatInput");
  const btnSendChat = container.querySelector("#btnSendChat");
  const chatSendIcon = container.querySelector("#chatSendIcon");
  const chatStopIcon = container.querySelector("#chatStopIcon");

  /** @type {chrome.tabs.Tab|null} */
  let activeTab = null;
  let currentLanguage = "english";
  let isStreaming = false;
  /** @type {AbortController|null} */
  let activeAbortController = null;
  /** @type {Array<{role: "user"|"model", text: string}>} */
  let history = [];
  /** @type {null | {url: string, title: string, textContent: string, sourceType: string, isYouTube: boolean}} */
  let cachedContext = null;
  let tabCanBeRead = false;
  /** @type {null | {originalDataUrl: string, currentDataUrl: string, base64: string, mimeType: string, isCropped: boolean, width: number, height: number}} */
  let attachedScreenshot = null;
  /** @type {null | {x: number, y: number, w: number, h: number}} */
  let pendingCropRect = null;
  let isDrawingCrop = false;
  let cropStart = null;

  function updateLanguageIndicator(lang) {
    currentLanguage = lang === "hinglish" ? "hinglish" : "english";
    if (!chatLangIndicator) return;
    chatLangIndicator.textContent = currentLanguage === "hinglish" ? "HI" : "EN";
    chatLangIndicator.className =
      currentLanguage === "hinglish" ? "lang-indicator-pill hinglish" : "lang-indicator-pill";
  }

  function showNotice(type, message, actionBtn = null) {
    chatNoticeBox.style.display = "block";
    chatNoticeBox.className = `summary-notice-box chat-notice-box notice-${type}`;
    const actionHtml = actionBtn
      ? `<div class="notice-action-row"><button type="button" class="btn btn-sm btn-primary" id="btnChatNoticeAction">${escapeHtml(actionBtn.text)}</button></div>`
      : "";
    chatNoticeBox.innerHTML = `<div class="notice-content"><div class="notice-message">${escapeHtml(message)}</div>${actionHtml}</div>`;
    if (actionBtn?.onClick) {
      chatNoticeBox.querySelector("#btnChatNoticeAction")?.addEventListener("click", actionBtn.onClick);
    }
  }

  function hideNotice() {
    chatNoticeBox.style.display = "none";
    chatNoticeBox.innerHTML = "";
  }

  function setContextState(label, ready = false) {
    chatContextState.textContent = label;
    chatContextState.classList.toggle("ready", ready);
  }

  function renderStarters(isYT) {
    const prompts = isYT
      ? [
          "What are the main takeaways?",
          "List the key topics with timestamps",
          "Summarize the opening section"
        ]
      : [
          "What are the main points on this page?",
          "Explain the key terms simply",
          "List any dates, numbers, or links mentioned"
        ];

    chatStarters.innerHTML = "";
    for (const text of prompts) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chat-starter-chip";
      btn.textContent = text;
      btn.addEventListener("click", () => {
        if (!tabCanBeRead || isStreaming) return;
        chatInput.value = text;
        autoResizeInput();
        handleSend();
      });
      chatStarters.appendChild(btn);
    }
  }

  function autoResizeInput() {
    chatInput.style.height = "auto";
    const nextHeight = Math.min(chatInput.scrollHeight, 120);
    chatInput.style.height = `${Math.max(36, nextHeight)}px`;
  }

  function scrollToBottom() {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function clearCropSelection() {
    pendingCropRect = null;
    isDrawingCrop = false;
    cropStart = null;
    captureCropRect.style.display = "none";
    btnApplyCrop.disabled = true;
  }

  function clearAttachedScreenshot() {
    attachedScreenshot = null;
    clearCropSelection();
    capturePreview.style.display = "none";
    capturePreviewImg.removeAttribute("src");
    capturePreviewDims.textContent = "";
    btnResetCrop.style.display = "none";
    chatInput.placeholder = "Ask a question about this page...";
  }

  function showAttachedScreenshot(data) {
    attachedScreenshot = data;
    clearCropSelection();
    capturePreviewImg.src = data.currentDataUrl;
    capturePreview.style.display = "flex";
    capturePreviewLabel.textContent = data.isCropped
      ? "Cropped region ready"
      : "Screenshot ready — drag on image to crop";
    capturePreviewDims.textContent = data.width && data.height ? `${data.width}×${data.height}` : "";
    btnResetCrop.style.display = data.isCropped ? "inline-flex" : "none";
    chatInput.placeholder = "Ask about this screenshot (e.g. 'What error is shown?')...";
    chatInput.focus();
  }

  async function handleCaptureScreenshot() {
    if (isStreaming) return;
    hideNotice();
    btnCaptureAsk.disabled = true;

    try {
      const response = await chrome.runtime.sendMessage({
        type: "CAPTURE_VISIBLE_TAB",
        tabId: activeTab?.id ?? null,
        windowId: activeTab?.windowId ?? null
      });

      if (!response?.success || !response?.payload?.dataUrl) {
        throw new Error(response?.error || "Could not capture the active tab.");
      }

      const processed = await processScreenshotForGemini(response.payload.dataUrl, null, null);
      showAttachedScreenshot({
        originalDataUrl: response.payload.dataUrl,
        currentDataUrl: processed.dataUrl,
        base64: processed.base64,
        mimeType: processed.mimeType,
        isCropped: false,
        width: processed.width,
        height: processed.height
      });
    } catch (err) {
      showNotice("error", err.message || "Screenshot capture failed.");
    } finally {
      btnCaptureAsk.disabled = false;
    }
  }

  function setStreamingUI(streaming) {
    isStreaming = streaming;
    chatSendIcon.style.display = streaming ? "none" : "block";
    chatStopIcon.style.display = streaming ? "block" : "none";
    btnSendChat.classList.toggle("is-stop", streaming);
    btnSendChat.title = streaming ? "Stop generating" : "Send message (Enter)";
    const canInteract = tabCanBeRead || !!attachedScreenshot;
    btnSendChat.disabled = !streaming && !canInteract;
    chatInput.disabled = !canInteract;
  }

  function appendSystemDivider(text) {
    const div = document.createElement("div");
    div.className = "chat-divider";
    div.textContent = text;
    chatMessages.appendChild(div);
    scrollToBottom();
  }

  function appendUserBubble(text, badgeLabel = null, imageDataUrl = null) {
    if (chatWelcome) chatWelcome.style.display = "none";
    const row = document.createElement("div");
    row.className = "chat-row chat-row-user";
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble chat-bubble-user";
    if (imageDataUrl) {
      const thumb = document.createElement("img");
      thumb.className = "chat-bubble-image";
      thumb.src = imageDataUrl;
      thumb.alt = "Attached screenshot";
      bubble.appendChild(thumb);
    }
    if (badgeLabel) {
      const badge = document.createElement("div");
      badge.className = "chat-action-badge";
      badge.textContent = badgeLabel;
      bubble.appendChild(badge);
      const body = document.createElement("div");
      body.textContent = text;
      bubble.appendChild(body);
    } else {
      const body = document.createElement("div");
      body.textContent = text;
      bubble.appendChild(body);
    }
    row.appendChild(bubble);
    chatMessages.appendChild(row);
    scrollToBottom();
  }

  function createAssistantBubble() {
    if (chatWelcome) chatWelcome.style.display = "none";
    const row = document.createElement("div");
    row.className = "chat-row chat-row-assistant";
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble chat-bubble-assistant is-streaming";
    bubble.innerHTML = `<span class="chat-typing"><span></span><span></span><span></span></span>`;
    row.appendChild(bubble);
    chatMessages.appendChild(row);
    scrollToBottom();
    return bubble;
  }

  function attachFallbackBadge(bubbleEl) {
    if (!bubbleEl || bubbleEl.querySelector(".provider-fallback-badge")) return;
    const badge = document.createElement("div");
    badge.className = "provider-fallback-badge";
    badge.textContent = "Switched to Groq Fallback";
    bubbleEl.prepend(badge);
  }

  function renderAssistantFinal(bubbleEl, markdownText, { allowTimestamps = false, fallbackUsed = false } = {}) {
    bubbleEl.classList.remove("is-streaming");
    bubbleEl.innerHTML = renderChatMarkdown(markdownText, { allowTimestamps });
    if (fallbackUsed) attachFallbackBadge(bubbleEl);
    if (allowTimestamps) bindTimestampPills(bubbleEl);
  }

  function bindTimestampPills(bubbleEl) {
    bubbleEl.querySelectorAll(".timestamp-pill").forEach((pill) => {
      pill.addEventListener("click", async (e) => {
        e.preventDefault();
        const seconds = parseInt(pill.getAttribute("data-seconds") || "0", 10);
        if (activeTab?.id) {
          try {
            await seekYouTubeVideo(activeTab.id, seconds);
            pill.classList.add("pill-active");
            setTimeout(() => pill.classList.remove("pill-active"), 800);
          } catch (err) {
            console.error("[Sahayak Chat] Failed to seek video:", err);
          }
        }
      });
    });
  }

  async function inspectActiveTab({ notifyIfChanged = false } = {}) {
    const previousUrl = activeTab?.url || null;

    try {
      activeTab = await getSidePanelActiveTab();
      if (!activeTab?.url) {
        tabCanBeRead = false;
        chatSourceBadge.className = "page-preview-badge badge-system";
        chatSourceText.textContent = "No tab";
        chatContextTitle.textContent = "No active webpage detected";
        setContextState("Unavailable", false);
        showNotice("warning", "Unable to detect active tab. Please open a webpage.");
        setStreamingUI(isStreaming);
        return;
      }

      const url = activeTab.url;
      chatContextTitle.textContent = activeTab.title || url;

      if (previousUrl && previousUrl !== url) {
        cachedContext = null;
        setContextState("Page changed", false);
        if (notifyIfChanged && history.length > 0) {
          appendSystemDivider("Page changed — next reply uses the new page");
        }
      }

      if (isRestrictedPageUrl(url)) {
        tabCanBeRead = false;
        chatSourceBadge.className = "page-preview-badge badge-system";
        chatSourceText.textContent = "System page";
        setContextState("Blocked", false);
        showNotice(
          "info",
          "Sahayak cannot read internal browser pages (chrome://, edge://, Chrome Web Store). Switch to a public webpage or YouTube video."
        );
        setStreamingUI(isStreaming);
        return;
      }

      if (isPdfUrl(url)) {
        tabCanBeRead = false;
        chatSourceBadge.className = "page-preview-badge badge-system";
        chatSourceText.textContent = "PDF";
        setContextState("Unsupported", false);
        showNotice(
          "info",
          "PDF viewers do not expose an HTML DOM for grounded chat. Open a standard webpage or YouTube video."
        );
        setStreamingUI(isStreaming);
        return;
      }

      tabCanBeRead = true;
      hideNotice();

      const isYT = isYouTubeUrl(url);
      if (isYT) {
        chatSourceBadge.className = "page-preview-badge badge-youtube";
        chatSourceText.textContent = "YouTube";
      } else {
        chatSourceBadge.className = "page-preview-badge badge-article";
        chatSourceText.textContent = "Web Page";
      }

      if (cachedContext && cachedContext.url === url) {
        setContextState(`Grounded (${cachedContext.textContent.length.toLocaleString()} chars)`, true);
      } else {
        setContextState("Ready", false);
      }

      renderStarters(isYT);
      setStreamingUI(isStreaming);
    } catch (err) {
      console.error("[Sahayak Chat] Failed to inspect tab:", err);
      tabCanBeRead = false;
      showNotice("error", `Error connecting to active tab: ${err.message}`);
      setStreamingUI(isStreaming);
    }
  }

  async function loadPageContext(forceRefresh = false) {
    if (!activeTab?.id || !activeTab?.url) {
      throw new Error("Active tab is not reachable. Please reload the page.");
    }

    if (!forceRefresh && cachedContext && cachedContext.url === activeTab.url) {
      return cachedContext;
    }

    setContextState("Reading...", false);
    const url = activeTab.url;
    const isYT = isYouTubeUrl(url);

    if (isYT) {
      const videoData = await getYouTubeVideoData(activeTab.id, url);
      if (videoData.isLiveOrUpcoming) {
        throw new Error(videoData.message);
      }
      const sourceType = videoData.captionsAvailable ? "youtube_transcript" : "youtube_description";
      const textContent = videoData.captionsAvailable
        ? videoData.formattedTranscript
        : videoData.description;

      if (!textContent || textContent.trim().length < 20) {
        throw new Error("Could not extract transcript or description from this YouTube video.");
      }

      cachedContext = {
        url,
        title: videoData.title || activeTab.title || "YouTube Video",
        textContent,
        sourceType,
        isYouTube: true
      };
    } else {
      const article = await extractArticleFromTab(activeTab.id);
      if (article.isRestricted) {
        throw new Error(article.reason || "Extraction is blocked on this private or local host.");
      }
      if (article.isCanvasOnly) {
        throw new Error(
          "This page renders via Canvas (e.g., Google Docs / Figma). DOM text extraction is unavailable — Screenshot-and-Ask will arrive in Task 2.3."
        );
      }
      if (article.error) {
        throw new Error(article.error);
      }
      if (!article.textContent || article.textContent.trim().length < 30) {
        throw new Error("Could not extract enough readable text from this page.");
      }

      cachedContext = {
        url,
        title: article.title || activeTab.title || "Untitled Page",
        textContent: article.textContent,
        sourceType: "webpage",
        isYouTube: false
      };
    }

    setContextState(`Grounded (${cachedContext.textContent.length.toLocaleString()} chars)`, true);
    return cachedContext;
  }

  async function handleSend() {
    if (isStreaming) {
      activeAbortController?.abort();
      return;
    }

    const rawQuestion = chatInput.value.trim();
    const screenshotToSend = attachedScreenshot ? { ...attachedScreenshot } : null;
    if (!screenshotToSend && (!rawQuestion || !tabCanBeRead)) return;

    const question =
      rawQuestion ||
      "Describe what is shown in this screenshot and highlight any key details or errors.";

    const { geminiApiKey, groqApiKey = "", selectedModel: storedModel } = await chrome.storage.local.get([
      "geminiApiKey",
      "groqApiKey",
      "selectedModel"
    ]);

    if (!geminiApiKey || !geminiApiKey.trim()) {
      showNotice(
        "warning",
        "Google Gemini API key is required for grounded page chat. Add your key in Settings.",
        { text: "Open Settings", onClick: () => onNavigateToSettings?.() }
      );
      return;
    }

    const selectedModel = resolveGeminiModel(storedModel || DEFAULT_GEMINI_MODEL);
    if (storedModel !== selectedModel) {
      await chrome.storage.local.set({ selectedModel });
    }

    hideNotice();
    chatInput.value = "";
    autoResizeInput();
    if (screenshotToSend) {
      clearAttachedScreenshot();
      appendUserBubble(question, "Screenshot", screenshotToSend.currentDataUrl);
    } else {
      appendUserBubble(question);
    }

    const assistantBubble = createAssistantBubble();
    activeAbortController = new AbortController();
    setStreamingUI(true);

    try {
      let fullReply = "";
      let allowTimestamps = false;
      let fallbackUsed = false;

      if (screenshotToSend) {
        const systemInstruction = buildScreenshotSystemPrompt(currentLanguage);
        const promptText = buildScreenshotPrompt(question, currentLanguage);
        const contents = [
          {
            role: "user",
            parts: [
              { text: promptText },
              {
                inline_data: {
                  mime_type: screenshotToSend.mimeType,
                  data: screenshotToSend.base64
                }
              }
            ]
          }
        ];

        const result = await generateStreamWithResilience({
          geminiApiKey,
          groqApiKey,
          model: selectedModel,
          contents,
          systemInstruction,
          generationConfig: {
            temperature: 0.25
          },
          signal: activeAbortController.signal,
          onRetry: ({ attempt, maxRetries, delayMs }) => {
            showNotice(
              "info",
              `Rate limit reached (HTTP 429). Retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt}/${maxRetries})...`
            );
          },
          onChunk: (_, accumulated) => {
            hideNotice();
            assistantBubble.innerHTML = renderChatMarkdown(accumulated, { allowTimestamps: false });
            scrollToBottom();
          }
        });
        fullReply = result.text;
        fallbackUsed = result.fallbackUsed;
      } else {
        const context = await loadPageContext(false);
        allowTimestamps = context.isYouTube;
        const systemInstruction = buildGroundedChatSystemPrompt(context, currentLanguage);

        const priorTurns = history.slice(-MAX_HISTORY_MESSAGES).map((m) => ({
          role: m.role,
          parts: [{ text: m.text }]
        }));
        const contents = [
          ...priorTurns,
          { role: "user", parts: [{ text: question }] }
        ];

        const result = await generateStreamWithResilience({
          geminiApiKey,
          groqApiKey,
          model: selectedModel,
          contents,
          systemInstruction,
          generationConfig: {
            temperature: 0.2
          },
          signal: activeAbortController.signal,
          onRetry: ({ attempt, maxRetries, delayMs }) => {
            showNotice(
              "info",
              `Rate limit reached (HTTP 429). Retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt}/${maxRetries})...`
            );
          },
          onFallback: () => {
            fallbackUsed = true;
            showNotice("warning", "Switched to Groq Fallback (Llama 3.3 70B).");
          },
          onChunk: (_, accumulated) => {
            assistantBubble.innerHTML = renderChatMarkdown(accumulated, {
              allowTimestamps: context.isYouTube
            });
            if (fallbackUsed) attachFallbackBadge(assistantBubble);
            if (context.isYouTube) bindTimestampPills(assistantBubble);
            scrollToBottom();
          }
        });
        fullReply = result.text;
        fallbackUsed = result.fallbackUsed || fallbackUsed;
      }

      const finalText = fullReply.trim() || "I cannot find this information on the current page.";
      renderAssistantFinal(assistantBubble, finalText, { allowTimestamps, fallbackUsed });

      history.push({ role: "user", text: screenshotToSend ? `[Screenshot] ${question}` : question });
      history.push({ role: "model", text: finalText });
      if (history.length > MAX_HISTORY_MESSAGES * 2) {
        history = history.slice(-MAX_HISTORY_MESSAGES * 2);
      }
    } catch (err) {
      assistantBubble.classList.remove("is-streaming");
      if (err?.name === "AbortError") {
        const currentText = assistantBubble.textContent?.trim();
        if (!currentText) {
          assistantBubble.classList.add("is-error");
          assistantBubble.textContent = "Generation stopped.";
        }
      } else {
        assistantBubble.classList.add("is-error");
        assistantBubble.textContent = err.message || "Failed to generate a response.";
        setContextState("Error", false);
      }
    } finally {
      activeAbortController = null;
      setStreamingUI(false);
      scrollToBottom();
      chatInput.focus();
    }
  }

  async function runContextMenuAction(action) {
    if (!action?.selectionText || !action?.actionType) return;

    if (isStreaming) {
      activeAbortController?.abort();
    }

    const { geminiApiKey, groqApiKey = "", selectedModel: storedModel } = await chrome.storage.local.get([
      "geminiApiKey",
      "groqApiKey",
      "selectedModel"
    ]);

    if (!geminiApiKey || !geminiApiKey.trim()) {
      showNotice(
        "warning",
        "Google Gemini API key is required to run selection actions. Add your key in Settings.",
        { text: "Open Settings", onClick: () => onNavigateToSettings?.() }
      );
      return;
    }

    const selectedModel = resolveGeminiModel(storedModel || DEFAULT_GEMINI_MODEL);
    if (storedModel !== selectedModel) {
      await chrome.storage.local.set({ selectedModel });
    }

    const meta = CONTEXT_MENU_ACTION_META[action.actionType] || CONTEXT_MENU_ACTION_META.explain;
    const displaySnippet =
      action.selectionText.length > 360
        ? `${action.selectionText.slice(0, 360).trim()}…`
        : action.selectionText;

    hideNotice();
    appendUserBubble(displaySnippet, meta.badge);

    const assistantBubble = createAssistantBubble();
    activeAbortController = new AbortController();
    setStreamingUI(true);

    const userPrompt = buildContextMenuActionPrompt(
      {
        actionType: action.actionType,
        selectionText: action.selectionText,
        pageTitle: action.pageTitle || activeTab?.title || "",
        pageUrl: action.pageUrl || activeTab?.url || ""
      },
      currentLanguage
    );
    const systemInstruction = buildContextMenuSystemPrompt(action.actionType, currentLanguage);

    try {
      let fallbackUsed = false;
      const result = await generateStreamWithResilience({
        geminiApiKey,
        groqApiKey,
        model: selectedModel,
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        systemInstruction,
        generationConfig: {
          temperature: action.actionType === "translate" ? 0.15 : 0.35
        },
        signal: activeAbortController.signal,
        onRetry: ({ attempt, maxRetries, delayMs }) => {
          showNotice(
            "info",
            `Rate limit reached (HTTP 429). Retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt}/${maxRetries})...`
          );
        },
        onFallback: () => {
          fallbackUsed = true;
          showNotice("warning", "Switched to Groq Fallback (Llama 3.3 70B).");
        },
        onChunk: (_, accumulated) => {
          assistantBubble.innerHTML = renderChatMarkdown(accumulated, { allowTimestamps: false });
          if (fallbackUsed) attachFallbackBadge(assistantBubble);
          scrollToBottom();
        }
      });

      const finalText = result.text.trim() || "No response generated.";
      renderAssistantFinal(assistantBubble, finalText, {
        allowTimestamps: false,
        fallbackUsed: result.fallbackUsed || fallbackUsed
      });

      history.push({ role: "user", text: `[${meta.badge}] ${displaySnippet}` });
      history.push({ role: "model", text: finalText });
      if (history.length > MAX_HISTORY_MESSAGES * 2) {
        history = history.slice(-MAX_HISTORY_MESSAGES * 2);
      }
    } catch (err) {
      assistantBubble.classList.remove("is-streaming");
      if (err?.name === "AbortError") {
        const currentText = assistantBubble.textContent?.trim();
        if (!currentText) {
          assistantBubble.classList.add("is-error");
          assistantBubble.textContent = "Generation stopped.";
        }
      } else {
        assistantBubble.classList.add("is-error");
        assistantBubble.textContent = err.message || "Failed to process selection.";
      }
    } finally {
      activeAbortController = null;
      setStreamingUI(false);
      scrollToBottom();
      if (tabCanBeRead) chatInput.focus();
    }
  }

  function clearConversation() {
    activeAbortController?.abort();
    history = [];
    chatMessages.querySelectorAll(".chat-row, .chat-divider").forEach((el) => el.remove());
    if (chatWelcome) chatWelcome.style.display = "flex";
    hideNotice();
  }

  // Event bindings
  chatComposer.addEventListener("submit", (e) => {
    e.preventDefault();
    handleSend();
  });

  chatInput.addEventListener("input", autoResizeInput);
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });

  btnCaptureAsk.addEventListener("click", handleCaptureScreenshot);

  // Interactive visual crop box drag handlers (EC-502)
  function getStageRelativePoint(event) {
    const rect = capturePreviewImg.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
    return { x, y, rect };
  }

  captureCropStage.addEventListener("pointerdown", (e) => {
    if (!attachedScreenshot || e.button !== 0) return;
    e.preventDefault();
    const pt = getStageRelativePoint(e);
    isDrawingCrop = true;
    cropStart = { x: pt.x, y: pt.y };
    pendingCropRect = { x: pt.x, y: pt.y, w: 0, h: 0 };
    captureCropRect.style.display = "block";
    captureCropRect.style.left = `${pt.x}px`;
    captureCropRect.style.top = `${pt.y}px`;
    captureCropRect.style.width = "0px";
    captureCropRect.style.height = "0px";
    captureCropStage.setPointerCapture?.(e.pointerId);
  });

  captureCropStage.addEventListener("pointermove", (e) => {
    if (!isDrawingCrop || !cropStart) return;
    const pt = getStageRelativePoint(e);
    const x = Math.min(cropStart.x, pt.x);
    const y = Math.min(cropStart.y, pt.y);
    const w = Math.abs(pt.x - cropStart.x);
    const h = Math.abs(pt.y - cropStart.y);
    pendingCropRect = { x, y, w, h };
    captureCropRect.style.left = `${x}px`;
    captureCropRect.style.top = `${y}px`;
    captureCropRect.style.width = `${w}px`;
    captureCropRect.style.height = `${h}px`;
  });

  const finishCropDrag = (e) => {
    if (!isDrawingCrop) return;
    isDrawingCrop = false;
    captureCropStage.releasePointerCapture?.(e.pointerId);
    if (pendingCropRect && pendingCropRect.w >= 12 && pendingCropRect.h >= 12) {
      btnApplyCrop.disabled = false;
    } else {
      clearCropSelection();
    }
  };

  captureCropStage.addEventListener("pointerup", finishCropDrag);
  captureCropStage.addEventListener("pointercancel", finishCropDrag);

  btnApplyCrop.addEventListener("click", async () => {
    if (!attachedScreenshot || !pendingCropRect) return;
    try {
      const displayRect = capturePreviewImg.getBoundingClientRect();
      const processed = await processScreenshotForGemini(
        attachedScreenshot.currentDataUrl,
        pendingCropRect,
        { width: displayRect.width, height: displayRect.height }
      );
      showAttachedScreenshot({
        originalDataUrl: attachedScreenshot.originalDataUrl,
        currentDataUrl: processed.dataUrl,
        base64: processed.base64,
        mimeType: processed.mimeType,
        isCropped: true,
        width: processed.width,
        height: processed.height
      });
    } catch (err) {
      showNotice("error", err.message || "Could not crop screenshot.");
    }
  });

  btnResetCrop.addEventListener("click", async () => {
    if (!attachedScreenshot) return;
    try {
      const processed = await processScreenshotForGemini(attachedScreenshot.originalDataUrl, null, null);
      showAttachedScreenshot({
        originalDataUrl: attachedScreenshot.originalDataUrl,
        currentDataUrl: processed.dataUrl,
        base64: processed.base64,
        mimeType: processed.mimeType,
        isCropped: false,
        width: processed.width,
        height: processed.height
      });
    } catch (err) {
      showNotice("error", err.message || "Could not reset screenshot.");
    }
  });

  btnRemoveCapture.addEventListener("click", () => {
    clearAttachedScreenshot();
    setStreamingUI(isStreaming);
  });

  btnRefreshContext.addEventListener("click", async () => {
    if (!tabCanBeRead || isStreaming) return;
    hideNotice();
    try {
      await inspectActiveTab({ notifyIfChanged: false });
      await loadPageContext(true);
    } catch (err) {
      setContextState("Error", false);
      showNotice("error", err.message);
    }
  });

  btnClearChat.addEventListener("click", clearConversation);

  const onStorageChanged = (changes, area) => {
    if (area === "local" && changes.languagePreference) {
      updateLanguageIndicator(changes.languagePreference.newValue || "english");
    }
  };

  const onTabActivated = (activeInfo) => {
    if (activeTab && activeInfo.windowId != null && activeTab.windowId !== activeInfo.windowId) {
      return;
    }
    inspectActiveTab({ notifyIfChanged: true });
  };

  const onTabUpdated = (tabId, changeInfo) => {
    if (!activeTab || tabId !== activeTab.id) return;
    if (changeInfo.url || changeInfo.status === "complete" || changeInfo.title) {
      inspectActiveTab({ notifyIfChanged: !!changeInfo.url });
    }
  };

  chrome.storage.onChanged.addListener(onStorageChanged);
  chrome.tabs.onActivated.addListener(onTabActivated);
  chrome.tabs.onUpdated.addListener(onTabUpdated);

  // Initial state
  const { languagePreference = "english" } = await chrome.storage.local.get("languagePreference");
  updateLanguageIndicator(languagePreference);
  await inspectActiveTab({ notifyIfChanged: false });

  onRegisterContextActionHandler?.(runContextMenuAction);

  if (pendingAction) {
    // Trigger asynchronously after view finishes mounting so the user sees immediate streaming
    runContextMenuAction(pendingAction).catch((err) => {
      console.error("[Sahayak Chat] Failed to run pending context menu action:", err);
    });
  } else if (pendingSkill) {
    (async () => {
      try {
        let pageContext = "";
        if (tabCanBeRead) {
          const ctx = await ensurePageContext().catch(() => null);
          pageContext = ctx?.textContent?.slice(0, 6000) || "";
        }
        const userProfile = await getProfileForPrompts();
        chatInput.value = interpolateSkillTemplate(pendingSkill.promptTemplate, {
          pageContext,
          userProfile: userProfile || ""
        });
        await handleSend();
      } catch (err) {
        console.error("[Sahayak Chat] Failed to run saved skill:", err);
      }
    })();
  }

  return () => {
    onRegisterContextActionHandler?.(null);
    activeAbortController?.abort();
    chrome.storage.onChanged.removeListener(onStorageChanged);
    chrome.tabs.onActivated.removeListener(onTabActivated);
    chrome.tabs.onUpdated.removeListener(onTabUpdated);
  };
}
