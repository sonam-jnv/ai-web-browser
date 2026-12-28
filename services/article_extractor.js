// services/article_extractor.js — Side-panel / service-worker helper for Task 1.3
// Resolves the tab bound to the side panel, injects Readability if needed, and returns article payload.

const RESTRICTED_SCHEME = /^(chrome|edge|about|chrome-extension|view-source|devtools|brave|opera):/i;

/**
 * Pages Chrome will not let content scripts read.
 * @param {string} [url]
 * @returns {boolean}
 */
export function isRestrictedPageUrl(url) {
  if (!url) return true;
  if (RESTRICTED_SCHEME.test(url)) return true;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "chromewebstore.google.com") return true;
    if (host === "chrome.google.com" && parsed.pathname.startsWith("/webstore")) return true;
  } catch {
    return true;
  }

  return false;
}

/**
 * True for PDF viewer URLs that do not expose an HTML article DOM.
 * @param {string} [url]
 * @returns {boolean}
 */
export function isPdfUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.pathname.toLowerCase().endsWith(".pdf");
  } catch {
    return /\.pdf($|\?)/i.test(url);
  }
}

/**
 * Active tab in the window this side panel is attached to (not lastFocusedWindow).
 * @returns {Promise<chrome.tabs.Tab|null>}
 */
export async function getSidePanelActiveTab() {
  try {
    const win = await chrome.windows.getCurrent();
    if (win?.id != null) {
      const inWindow = await chrome.tabs.query({ active: true, windowId: win.id });
      if (inWindow[0]) return inWindow[0];
    }
  } catch (err) {
    console.warn("[Sahayak] windows.getCurrent failed, falling back:", err);
  }

  const [fallback] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return fallback || null;
}

/**
 * Extract a Readability article payload from a tab (injects scripts when the listener is missing).
 * @param {number} tabId
 * @returns {Promise<Object>}
 */
export async function extractArticleFromTab(tabId) {
  if (!tabId) {
    throw new Error("Active tab is not reachable. Please reload the page.");
  }

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    throw new Error("Active tab is not reachable. Please reload the page.");
  }

  if (isRestrictedPageUrl(tab.url)) {
    throw new Error(
      "Chrome extension permissions do not allow accessing internal browser system pages. Please switch to a public webpage."
    );
  }

  if (isPdfUrl(tab.url)) {
    throw new Error(
      "PDF documents do not expose an HTML article DOM. Open an HTML article page to summarise."
    );
  }

  if (tab.discarded) {
    await chrome.tabs.reload(tabId);
    await waitForTabComplete(tabId);
  }

  const first = await sendExtractMessage(tabId);
  if (first) return first;

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["lib/readability.js", "content/dom_extractor.js"]
    });
  } catch (injectErr) {
    throw new Error(`Failed to inject perception script: ${injectErr.message}`);
  }

  const second = await sendExtractMessage(tabId);
  if (second) return second;

  try {
    const [exec] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () =>
        typeof window.__sahayakExtractArticle === "function"
          ? window.__sahayakExtractArticle()
          : null
    });
    if (exec?.result) return exec.result;
  } catch (err) {
    throw new Error(`Unable to extract content from this page: ${err.message}`);
  }

  throw new Error("Unable to extract content from this page. Please refresh the page and try again.");
}

/**
 * @param {number} tabId
 * @returns {Promise<Object|null>}
 */
function sendExtractMessage(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: "EXTRACT_ARTICLE" }, (response) => {
      if (chrome.runtime.lastError || !response) {
        resolve(null);
        return;
      }
      resolve(response.payload || null);
    });
  });
}

/**
 * @param {number} tabId
 * @param {number} [timeoutMs]
 * @returns {Promise<void>}
 */
function waitForTabComplete(tabId, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Timed out waiting for the page to finish loading."));
    }, timeoutMs);

    function onUpdated(id, info) {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}
