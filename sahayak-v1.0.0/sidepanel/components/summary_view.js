// sidepanel/components/summary_view.js - Article & YouTube Structured Summarizer UI
// Implements Tasks 1.3, 1.4, 1.5, 1.6 & DoD 1, 2, 3

import {
  DEFAULT_GEMINI_MODEL,
  resolveGeminiModel
} from "../../services/gemini_client.js";
import { generateWithResilience } from "../../services/ai_gateway.js";
import {
  buildArticleSummaryPrompt,
  buildYouTubeSummaryPrompt,
  buildYouTubeDescriptionSummaryPrompt,
  getSystemInstruction
} from "../../services/prompt_templates.js";
import {
  isYouTubeUrl,
  getYouTubeVideoData,
  seekYouTubeVideo,
  parseTimestampToSeconds
} from "../../services/youtube_parser.js";
import {
  extractArticleFromTab,
  getSidePanelActiveTab,
  isPdfUrl,
  isRestrictedPageUrl
} from "../../services/article_extractor.js";

/** @type {null | (() => void)} */
let summaryTabWatchCleanup = null;

/**
 * Initialize the Summary View component
 * @param {HTMLElement} container
 * @param {Object} options
 * @param {Function} [options.onNavigateToSettings]
 */
export async function initSummaryView(container, options = {}) {
  const { onNavigateToSettings } = options;

  container.innerHTML = `
    <div class="summary-view" id="summaryViewRoot">
      <!-- Active Tab Metadata Banner -->
      <div class="page-preview-card" id="pagePreviewCard">
        <div class="page-preview-top">
          <div class="page-preview-badge" id="pageTypeBadge">
            <span class="badge-icon" id="pageTypeIcon"></span>
            <span class="badge-text" id="pageTypeText">Detecting page...</span>
          </div>
          <span class="lang-indicator-pill" id="summaryLangIndicator">EN</span>
        </div>
        <h2 class="page-preview-title" id="pagePreviewTitle">Loading current tab...</h2>
        <div class="page-preview-url" id="pagePreviewUrl">about:blank</div>
      </div>

      <!-- Action & Trigger Area -->
      <div class="summary-actions-area" id="summaryActionsArea">
        <button type="button" class="btn btn-primary btn-lg btn-summarize" id="btnSummarize">
          <svg class="summarize-btn-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
          </svg>
          <span id="btnSummarizeText">Summarise Current Page</span>
        </button>
      </div>

      <!-- Live Progress / Feedback Box -->
      <div class="summary-progress-card" id="summaryProgressCard" style="display: none;">
        <div class="spinner"></div>
        <div class="progress-details">
          <div class="progress-title" id="progressTitle">Analyzing page...</div>
          <div class="progress-subtitle" id="progressSubtitle">Extracting structured content</div>
        </div>
      </div>

      <!-- Error / Notice Banner -->
      <div class="summary-notice-box" id="summaryNoticeBox" style="display: none;"></div>

      <!-- Summary Results Container -->
      <div class="summary-result-container" id="summaryResultContainer" style="display: none;">
        <div class="result-toolbar">
          <div class="result-meta">
            <span class="result-tag" id="resultTypeTag">Article</span>
            <span class="result-time" id="resultWordCount"></span>
          </div>
          <div class="result-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="btnCopySummary" title="Copy summary to clipboard">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
              <span id="copyBtnText">Copy</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnResummarize" title="Re-generate summary">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="23 4 23 10 17 10"></polyline>
                <polyline points="1 20 1 14 7 14"></polyline>
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
              </svg>
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <!-- Rendered Summary Content -->
        <div class="summary-content-body" id="summaryContentBody"></div>
      </div>
    </div>
  `;

  // Element handles
  const pagePreviewTitle = container.querySelector("#pagePreviewTitle");
  const pagePreviewUrl = container.querySelector("#pagePreviewUrl");
  const pageTypeBadge = container.querySelector("#pageTypeBadge");
  const pageTypeIcon = container.querySelector("#pageTypeIcon");
  const pageTypeText = container.querySelector("#pageTypeText");
  const summaryLangIndicator = container.querySelector("#summaryLangIndicator");
  const btnSummarize = container.querySelector("#btnSummarize");
  const btnSummarizeText = container.querySelector("#btnSummarizeText");
  const summaryProgressCard = container.querySelector("#summaryProgressCard");
  const progressTitle = container.querySelector("#progressTitle");
  const progressSubtitle = container.querySelector("#progressSubtitle");
  const summaryNoticeBox = container.querySelector("#summaryNoticeBox");
  const summaryResultContainer = container.querySelector("#summaryResultContainer");
  const summaryContentBody = container.querySelector("#summaryContentBody");
  const resultTypeTag = container.querySelector("#resultTypeTag");
  const resultWordCount = container.querySelector("#resultWordCount");
  const btnCopySummary = container.querySelector("#btnCopySummary");
  const copyBtnText = container.querySelector("#copyBtnText");
  const btnResummarize = container.querySelector("#btnResummarize");

  let activeTab = null;
  let isYouTube = false;
  let currentRawMarkdown = "";
  let currentLanguage = "english";

  // Check language preference and sync UI indicator
  async function syncLanguage() {
    const { languagePreference = "english" } = await chrome.storage.local.get("languagePreference");
    currentLanguage = languagePreference;
    if (summaryLangIndicator) {
      summaryLangIndicator.textContent = currentLanguage === "hinglish" ? "Hinglish (HI)" : "English (EN)";
      summaryLangIndicator.className =
        currentLanguage === "hinglish" ? "lang-indicator-pill hinglish" : "lang-indicator-pill";
    }
  }

  await syncLanguage();

  // Listen to storage changes to keep language preference live (cleaned up on view teardown)
  const onStorageChanged = (changes, area) => {
    if (area === "local" && changes.languagePreference) {
      currentLanguage = changes.languagePreference.newValue || "english";
      if (summaryLangIndicator) {
        summaryLangIndicator.textContent = currentLanguage === "hinglish" ? "Hinglish (HI)" : "English (EN)";
        summaryLangIndicator.className =
          currentLanguage === "hinglish" ? "lang-indicator-pill hinglish" : "lang-indicator-pill";
      }
    }
  };
  chrome.storage.onChanged.addListener(onStorageChanged);

  // Inspect the active browser tab bound to this side panel window
  async function inspectActiveTab() {
    try {
      activeTab = await getSidePanelActiveTab();

      if (!activeTab || !activeTab.url) {
        showNotice("warning", "Unable to detect active tab. Please ensure a webpage is open.");
        btnSummarize.disabled = true;
        return;
      }

      const url = activeTab.url;
      pagePreviewTitle.textContent = activeTab.title || "Untitled Page";
      pagePreviewUrl.textContent = url;

      if (isRestrictedPageUrl(url)) {
        setPageBadge("system", "Internal Browser Page");
        btnSummarize.disabled = true;
        btnSummarizeText.textContent = "Cannot Summarise Browser Page";
        showNotice(
          "info",
          "Chrome extension permissions do not allow accessing internal browser system pages (chrome://, edge://, Chrome Web Store). Please switch to a public webpage or YouTube video."
        );
        return;
      }

      if (isPdfUrl(url)) {
        setPageBadge("system", "PDF Document");
        btnSummarize.disabled = true;
        btnSummarizeText.textContent = "Cannot Summarise PDF";
        showNotice(
          "info",
          "PDF viewers do not expose an HTML article. Open a standard webpage to extract and summarise content."
        );
        return;
      }

      hideNotice();

      // Check if YouTube
      isYouTube = isYouTubeUrl(url);
      if (isYouTube) {
        setPageBadge("youtube", "YouTube Video");
        btnSummarize.disabled = false;
        btnSummarizeText.textContent = "Summarise YouTube Video";
      } else {
        setPageBadge("article", "Web Article");
        btnSummarize.disabled = false;
        btnSummarizeText.textContent = "Summarise Current Page";
      }
    } catch (err) {
      console.error("[Sahayak SummaryView] Error inspecting tab:", err);
      showNotice("error", `Error connecting to active tab: ${err.message}`);
    }
  }

  function setPageBadge(type, label) {
    pageTypeText.textContent = label;
    pageTypeBadge.className = `page-preview-badge badge-${type}`;

    if (type === "youtube") {
      pageTypeIcon.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
          <polygon points="5 3 19 12 5 21 5 3"></polygon>
        </svg>`;
    } else if (type === "article") {
      pageTypeIcon.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="16" y1="13" x2="8" y2="13"></line>
          <line x1="16" y1="17" x2="8" y2="17"></line>
        </svg>`;
    } else {
      pageTypeIcon.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>`;
    }
  }

  function showNotice(type, message, actionBtn = null) {
    summaryNoticeBox.style.display = "block";
    summaryNoticeBox.className = `summary-notice-box notice-${type}`;

    let actionHtml = "";
    if (actionBtn) {
      actionHtml = `<div class="notice-action-row"><button type="button" class="btn btn-sm btn-primary" id="btnNoticeAction">${escapeNotice(actionBtn.text)}</button></div>`;
    }

    summaryNoticeBox.innerHTML = `
      <div class="notice-content">
        <div class="notice-message">${escapeNotice(message)}</div>
        ${actionHtml}
      </div>
    `;

    if (actionBtn && actionBtn.onClick) {
      const btn = summaryNoticeBox.querySelector("#btnNoticeAction");
      btn?.addEventListener("click", actionBtn.onClick);
    }
  }

  function hideNotice() {
    summaryNoticeBox.style.display = "none";
    summaryNoticeBox.innerHTML = "";
  }

  function setProgress(visible, title = "", subtitle = "") {
    if (visible) {
      summaryProgressCard.style.display = "flex";
      progressTitle.textContent = title;
      progressSubtitle.textContent = subtitle;
      btnSummarize.disabled = true;
      hideNotice();
    } else {
      summaryProgressCard.style.display = "none";
      const canSummarize = !!(activeTab?.url && !isRestrictedPageUrl(activeTab.url) && !isPdfUrl(activeTab.url));
      btnSummarize.disabled = !canSummarize;
    }
  }

  function escapeNotice(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Request DOM article extraction (Readability) from the active tab.
   */
  async function requestArticleExtraction(tabId) {
    return extractArticleFromTab(tabId);
  }

  /**
   * Safe Vanilla Markdown Parser & Timestamp Link Injector (Manifest V3 CSP Compliant)
   */
  function renderMarkdownWithTimestamps(rawMarkdown) {
    if (!rawMarkdown) return "";

    // Escape HTML first for safety
    let escaped = rawMarkdown
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // Replace [MM:SS], [HH:MM:SS], or [MM:SS - MM:SS] with clickable timestamp pills
    escaped = escaped.replace(
      /\[(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[-–]\s*(\d{1,2}:\d{2}(?::\d{2})?))?\]/g,
      (match, startStr, endStr) => {
        const seconds = parseTimestampToSeconds(startStr);
        const label = endStr ? `${startStr}–${endStr}` : startStr;
        return `<button type="button" class="timestamp-pill" data-seconds="${seconds}" title="Jump to ${startStr} in video">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
          <polygon points="5 3 19 12 5 21 5 3"></polygon>
        </svg>
        <span>${label}</span>
      </button>`;
      }
    );

    // Parse sections
    const lines = escaped.split("\n");
    const outputHtml = [];
    let inList = false;
    let inCard = false;

    for (let line of lines) {
      const trimmed = line.trim();

      // Heading 2 or 3 (Sections: TL;DR, Key Takeaways, Next Steps)
      if (/^#{2,3}\s+/.test(trimmed)) {
        if (inList) {
          outputHtml.push("</ul>");
          inList = false;
        }
        if (inCard) {
          outputHtml.push("</div>");
          inCard = false;
        }

        const headingText = trimmed.replace(/^#{2,3}\s+/, "");
        const isTldr = headingText.toLowerCase().includes("tl;dr");
        const cardClass = isTldr ? "summary-card tldr-card" : "summary-card";

        outputHtml.push(`<div class="${cardClass}">`);
        outputHtml.push(`<h3 class="summary-section-title">${headingText}</h3>`);
        inCard = true;
        continue;
      }

      // Blockquote note
      if (trimmed.startsWith("&gt;")) {
        let quoteText = trimmed.replace(/^&gt;\s*/, "");
        quoteText = quoteText.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
        quoteText = quoteText.replace(/\*(.*?)\*/g, "<em>$1</em>");
        outputHtml.push(`<blockquote class="summary-disclaimer">${quoteText}</blockquote>`);
        continue;
      }

      // Bullet items
      if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
        if (!inList) {
          outputHtml.push('<ul class="summary-list">');
          inList = true;
        }

        let itemText = trimmed.slice(2);
        // Bold formatting
        itemText = itemText.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
        // Italic formatting
        itemText = itemText.replace(/\*(.*?)\*/g, "<em>$1</em>");

        outputHtml.push(`<li>${itemText}</li>`);
        continue;
      }

      // If not in a bullet list but list was open, close it
      if (inList && trimmed.length === 0) {
        outputHtml.push("</ul>");
        inList = false;
        continue;
      }

      // Regular paragraph text
      if (trimmed.length > 0) {
        let paraText = trimmed;
        paraText = paraText.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
        paraText = paraText.replace(/\*(.*?)\*/g, "<em>$1</em>");
        outputHtml.push(`<p class="summary-paragraph">${paraText}</p>`);
      }
    }

    if (inList) outputHtml.push("</ul>");
    if (inCard) outputHtml.push("</div>");

    return outputHtml.join("\n");
  }

  // Bind timestamp buttons to trigger video seek
  function bindTimestampButtons() {
    const pills = summaryContentBody.querySelectorAll(".timestamp-pill");
    pills.forEach((pill) => {
      pill.addEventListener("click", async (e) => {
        e.preventDefault();
        const seconds = parseInt(pill.getAttribute("data-seconds") || "0", 10);
        if (activeTab && activeTab.id) {
          try {
            await seekYouTubeVideo(activeTab.id, seconds);
            // Flash pill to confirm seek
            pill.classList.add("pill-active");
            setTimeout(() => pill.classList.remove("pill-active"), 800);
          } catch (err) {
            console.error("[Sahayak] Error seeking video:", err);
          }
        }
      });
    });
  }

  /**
   * Main Summarize Execution Routine
   */
  async function executeSummary() {
    await syncLanguage();
    hideNotice();
    summaryResultContainer.style.display = "none";

    // 1. Check API Key
    const { geminiApiKey, groqApiKey = "", selectedModel: storedModel } =
      await chrome.storage.local.get(["geminiApiKey", "groqApiKey", "selectedModel"]);
    const selectedModel = resolveGeminiModel(storedModel || DEFAULT_GEMINI_MODEL);
    if (storedModel !== selectedModel) {
      await chrome.storage.local.set({ selectedModel });
    }

    if (!geminiApiKey || !geminiApiKey.trim()) {
      showNotice(
        "warning",
        "Google Gemini API Key is required to generate summaries. Please add your free key in Settings.",
        {
          text: "Open Settings",
          onClick: () => onNavigateToSettings && onNavigateToSettings()
        }
      );
      return;
    }

    if (!activeTab || !activeTab.id) {
      showNotice("error", "Active tab is not reachable. Please reload the page.");
      return;
    }

    // Re-evaluate YouTube vs Article in case of SPA navigation since mount
    isYouTube = isYouTubeUrl(activeTab.url);

    // 2. Branch: YouTube vs Article
    if (isYouTube) {
      try {
        setProgress(true, "Perceiving YouTube Video", "Extracting transcript and timestamped chapters...");

        const videoData = await getYouTubeVideoData(activeTab.id, activeTab.url);

        if (videoData.isLiveOrUpcoming) {
          setProgress(false);
          showNotice("info", videoData.message);
          return;
        }

        let prompt = "";
        if (videoData.captionsAvailable) {
          prompt = buildYouTubeSummaryPrompt(videoData, currentLanguage);
        } else {
          prompt = buildYouTubeDescriptionSummaryPrompt(videoData, currentLanguage);
        }

        setProgress(
          true,
          "Generating Structured Notes",
          `Generating response via ${selectedModel} (${currentLanguage === "hinglish" ? "Hinglish" : "English"})...`
        );

        const result = await generateWithResilience({
          geminiApiKey,
          groqApiKey,
          model: selectedModel,
          contents: prompt,
          systemInstruction: getSystemInstruction(currentLanguage),
          onRetry: ({ attempt, maxRetries, delayMs }) => {
            setProgress(
              true,
              "Rate Limit — Retrying",
              `HTTP 429 received. Retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt}/${maxRetries})...`
            );
          },
          onFallback: () => {
            setProgress(
              true,
              "Switched to Groq Fallback",
              "Gemini free tier rate limited. Generating summary via Groq Llama 3.3 70B..."
            );
          }
        });
        const summaryMarkdown = result.text;

        currentRawMarkdown = summaryMarkdown;
        renderSummaryResult({
          type: "YouTube Video",
          rawText: summaryMarkdown,
          wordCount: summaryMarkdown.split(/\s+/).length,
          fallbackUsed: result.fallbackUsed
        });
      } catch (err) {
        setProgress(false);
        console.error("[Sahayak Summary] YouTube summarization failed:", err);
        showNotice("error", `YouTube Summarization Error: ${err.message}`);
      }
    } else {
      // Standard Article Flow
      try {
        setProgress(true, "Reading Webpage", "Extracting clean article DOM with Readability.js...");

        const articleData = await requestArticleExtraction(activeTab.id);

        if (articleData.isRestricted) {
          setProgress(false);
          showNotice("error", articleData.reason);
          return;
        }

        if (articleData.isCanvasOnly) {
          setProgress(false);
          showNotice(
            "warning",
            "This application renders content via Canvas (e.g. Google Docs / Figma). Standard DOM text extraction is not available. Visual Screenshot-and-Ask will be enabled in Phase 2."
          );
          return;
        }

        if (articleData.error) {
          setProgress(false);
          showNotice("error", articleData.error);
          return;
        }

        if (!articleData.textContent || articleData.textContent.length < 50) {
          setProgress(false);
          showNotice(
            "warning",
            "Could not extract sufficient text from this page. The page may require user login or is protected by an interactive paywall."
          );
          return;
        }

        setProgress(
          true,
          "Synthesizing 3-Part Summary",
          articleData.isTruncated
            ? "Long page truncated to 24,000 characters. Generating TL;DR, 5 takeaways, and next steps..."
            : `Consulting Gemini (${currentLanguage === "hinglish" ? "Hinglish" : "English"})...`
        );

        const prompt = buildArticleSummaryPrompt(articleData, currentLanguage);

        const result = await generateWithResilience({
          geminiApiKey,
          groqApiKey,
          model: selectedModel,
          contents: prompt,
          systemInstruction: getSystemInstruction(currentLanguage),
          onRetry: ({ attempt, maxRetries, delayMs }) => {
            setProgress(
              true,
              "Rate Limit — Retrying",
              `HTTP 429 received. Retrying in ${Math.round(delayMs / 1000)}s (attempt ${attempt}/${maxRetries})...`
            );
          },
          onFallback: () => {
            setProgress(
              true,
              "Switched to Groq Fallback",
              "Gemini free tier rate limited. Generating summary via Groq Llama 3.3 70B..."
            );
          }
        });
        const summaryMarkdown = result.text;

        currentRawMarkdown = summaryMarkdown;
        renderSummaryResult({
          type: "Article",
          rawText: summaryMarkdown,
          wordCount: summaryMarkdown.split(/\s+/).length,
          fallbackUsed: result.fallbackUsed
        });
      } catch (err) {
        setProgress(false);
        console.error("[Sahayak Summary] Article summarization failed:", err);
        showNotice("error", `Summary Generation Error: ${err.message}`);
      }
    }
  }

  function renderSummaryResult({ type, rawText, wordCount, fallbackUsed = false }) {
    setProgress(false);
    summaryResultContainer.style.display = "block";

    resultTypeTag.textContent = type;
    resultWordCount.textContent = `~${wordCount} words`;

    const existingBadge = summaryResultContainer.querySelector(".provider-fallback-badge");
    if (existingBadge) existingBadge.remove();
    if (fallbackUsed && resultTypeTag?.parentElement) {
      const badge = document.createElement("span");
      badge.className = "provider-fallback-badge";
      badge.textContent = "Switched to Groq Fallback";
      resultTypeTag.parentElement.appendChild(badge);
    }

    const html = renderMarkdownWithTimestamps(rawText);
    summaryContentBody.innerHTML = html;

    // Attach click listeners to timestamps
    bindTimestampButtons();

    // Scroll smoothly to results
    summaryResultContainer.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // Copy to clipboard with visual feedback
  btnCopySummary?.addEventListener("click", async () => {
    if (!currentRawMarkdown) return;
    try {
      await navigator.clipboard.writeText(currentRawMarkdown);
      copyBtnText.textContent = "Copied!";
      setTimeout(() => (copyBtnText.textContent = "Copy"), 2000);
    } catch (err) {
      console.error("[Sahayak] Failed to copy:", err);
    }
  });

  // Re-generate button
  btnResummarize?.addEventListener("click", () => {
    executeSummary();
  });

  // Main Summarize button
  btnSummarize?.addEventListener("click", () => {
    executeSummary();
  });

  // Keep preview in sync with the tab this side panel is attached to
  if (summaryTabWatchCleanup) {
    summaryTabWatchCleanup();
    summaryTabWatchCleanup = null;
  }

  const onTabActivated = (activeInfo) => {
    if (activeTab && activeInfo.windowId != null && activeTab.windowId !== activeInfo.windowId) {
      return;
    }
    inspectActiveTab();
  };

  const onTabUpdated = (tabId, changeInfo, tab) => {
    if (!activeTab || tabId !== activeTab.id) return;
    if (changeInfo.status === "complete" || changeInfo.url || changeInfo.title) {
      inspectActiveTab();
    }
  };

  chrome.tabs.onActivated.addListener(onTabActivated);
  chrome.tabs.onUpdated.addListener(onTabUpdated);

  summaryTabWatchCleanup = () => {
    chrome.tabs.onActivated.removeListener(onTabActivated);
    chrome.tabs.onUpdated.removeListener(onTabUpdated);
    chrome.storage.onChanged.removeListener(onStorageChanged);
  };

  // Initial tab inspection
  await inspectActiveTab();

  return () => {
    if (summaryTabWatchCleanup) {
      summaryTabWatchCleanup();
      summaryTabWatchCleanup = null;
    }
  };
}
