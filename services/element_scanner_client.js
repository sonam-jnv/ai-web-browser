// services/element_scanner_client.js — Side-panel / service-worker helper for Phase 3 / Task 3.1
// Resolves the target tab, blocks restricted/PDF pages, injects element_scanner.js if needed,
// and returns the scanned interactive elements payload.

import { isPdfUrl, isRestrictedPageUrl } from "./article_extractor.js";
import { isRestrictedFinancialUrl } from "./safety_guard.js";

/**
 * Wait for a tab to finish reloading (used for EC-105 discarded tabs).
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

/**
 * Send a message to the tab's content script, returning null if unreachable.
 * @param {number} tabId
 * @param {Object} message
 * @returns {Promise<Object|null>}
 */
function sendTabMessage(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError || !response) {
        resolve(null);
        return;
      }
      resolve(response);
    });
  });
}

/**
 * Scan interactive DOM elements on the given tab (auto-injecting content/element_scanner.js if needed).
 * @param {number} tabId
 * @param {{ includeOverlays?: boolean }} [options]
 * @returns {Promise<Object>}
 */
export async function scanElementsInTab(tabId, options = {}) {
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
      "Sahayak is inactive on internal browser system pages and the Chrome Web Store. Please navigate to any standard website."
    );
  }

  const financialCheck = isRestrictedFinancialUrl(tab.url);
  if (financialCheck.restricted) {
    throw new Error(financialCheck.reason);
  }

  if (isPdfUrl(tab.url)) {
    throw new Error(
      "PDF documents do not expose interactive HTML DOM elements to scan."
    );
  }

  if (tab.discarded) {
    await chrome.tabs.reload(tabId);
    await waitForTabComplete(tabId);
  }

  const message = { type: "SCAN_INTERACTIVE_ELEMENTS", options };
  const first = await sendTabMessage(tabId, message);
  if (first?.success && first.payload) {
    if (first.payload.blocked) {
      throw new Error(first.payload.blockReason || "Blocked by Sahayak Safety Guard.");
    }
    return first.payload;
  }
  if (first && first.success === false) {
    throw new Error(first.error || "Element scan failed on this page.");
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content/safety_guard.js", "content/element_scanner.js"]
    });
  } catch (injectErr) {
    throw new Error(`Failed to inject element scanner script: ${injectErr.message}`);
  }

  const second = await sendTabMessage(tabId, message);
  if (second?.success && second.payload) {
    if (second.payload.blocked) {
      throw new Error(second.payload.blockReason || "Blocked by Sahayak Safety Guard.");
    }
    return second.payload;
  }
  if (second && second.success === false) {
    throw new Error(second.error || "Element scan failed on this page.");
  }

  try {
    const [exec] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [options],
      func: (scanOpts) =>
        typeof window.__sahayakScanElements === "function"
          ? window.__sahayakScanElements(scanOpts)
          : null
    });
    if (exec?.result) return exec.result;
  } catch (err) {
    throw new Error(`Unable to scan elements on this page: ${err.message}`);
  }

  throw new Error("Unable to scan elements on this page. Please refresh and try again.");
}

/**
 * Ensure content/badge_overlay.css and content/badge_overlay.js are injected into the tab.
 * @param {number} tabId
 * @returns {Promise<void>}
 */
async function injectBadgeOverlay(tabId) {
  try {
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ["content/badge_overlay.css"]
    });
  } catch {
    // Ignore duplicate CSS insertion errors
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/badge_overlay.js"]
  });
}

/**
 * Render high-contrast numbered badges over currently tagged [data-sahayak-id] elements.
 * @param {number} tabId
 * @returns {Promise<{ renderedCount: number }>}
 */
export async function renderBadgesInTab(tabId) {
  if (!tabId) return { renderedCount: 0 };

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { renderedCount: 0 };
  }

  if (isRestrictedPageUrl(tab.url) || isRestrictedFinancialUrl(tab.url).restricted || isPdfUrl(tab.url) || tab.discarded) {
    return { renderedCount: 0 };
  }

  const first = await sendTabMessage(tabId, { type: "RENDER_BADGES" });
  if (first?.success) {
    return { renderedCount: first.renderedCount || 0 };
  }

  try {
    await injectBadgeOverlay(tabId);
  } catch (err) {
    throw new Error(`Failed to inject badge overlay: ${err.message}`);
  }

  const second = await sendTabMessage(tabId, { type: "RENDER_BADGES" });
  if (second?.success) {
    return { renderedCount: second.renderedCount || 0 };
  }

  try {
    const [exec] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () =>
        typeof window.__sahayakRenderBadges === "function"
          ? window.__sahayakRenderBadges()
          : { renderedCount: 0 }
    });
    return { renderedCount: exec?.result?.renderedCount || 0 };
  } catch (err) {
    throw new Error(`Unable to render badges on this page: ${err.message}`);
  }
}

/**
 * Scroll an element into view and pulse its numbered badge red.
 * @param {number} tabId
 * @param {number|string} elementId
 * @returns {Promise<{ success: boolean, elementId: string }>}
 */
export async function highlightBadgeInTab(tabId, elementId) {
  if (!tabId) throw new Error("Active tab is not reachable.");

  const first = await sendTabMessage(tabId, { type: "HIGHLIGHT_BADGE", elementId });
  if (first) {
    return { success: Boolean(first.success), elementId: String(elementId) };
  }

  await injectBadgeOverlay(tabId);
  const second = await sendTabMessage(tabId, { type: "HIGHLIGHT_BADGE", elementId });
  if (second) {
    return { success: Boolean(second.success), elementId: String(elementId) };
  }

  const [exec] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [elementId],
    func: (id) =>
      typeof window.__sahayakHighlightBadge === "function"
        ? window.__sahayakHighlightBadge(id)
        : { success: false, elementId: String(id) }
  });
  return exec?.result || { success: false, elementId: String(elementId) };
}

/**
 * Remove all numbered badge overlays (and optionally data-sahayak-id attributes) from the tab.
 * @param {number} tabId
 * @param {{ clearIds?: boolean }} [options]
 * @returns {Promise<{ removedCount: number }>}
 */
export async function clearBadgesInTab(tabId, options = { clearIds: true }) {
  if (!tabId) return { removedCount: 0 };

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { removedCount: 0 };
  }

  if (isRestrictedPageUrl(tab.url) || isPdfUrl(tab.url) || tab.discarded) {
    return { removedCount: 0 };
  }

  const res = await sendTabMessage(tabId, {
    type: "CLEAR_BADGES",
    clearIds: options.clearIds !== false
  });
  if (res?.success) {
    return { removedCount: res.removedCount || 0 };
  }

  try {
    const [exec] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [options.clearIds !== false],
      func: (shouldClearIds) => {
        if (typeof window.__sahayakClearAllBadges === "function") {
          return window.__sahayakClearAllBadges({ clearIds: shouldClearIds });
        }
        return 0;
      }
    });
    return { removedCount: exec?.result || 0 };
  } catch {
    return { removedCount: 0 };
  }
}

/**
 * Remove data-sahayak-id attributes from the given tab.
 * @param {number} tabId
 * @returns {Promise<{ clearedCount: number }>}
 */
export async function clearElementIdsInTab(tabId) {
  await clearBadgesInTab(tabId, { clearIds: true });
  if (!tabId) return { clearedCount: 0 };

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { clearedCount: 0 };
  }

  if (isRestrictedPageUrl(tab.url) || isPdfUrl(tab.url) || tab.discarded) {
    return { clearedCount: 0 };
  }

  const res = await sendTabMessage(tabId, { type: "CLEAR_ELEMENT_IDS" });
  if (res?.success) {
    return { clearedCount: res.clearedCount || 0 };
  }

  try {
    const [exec] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () =>
        typeof window.__sahayakClearElementIds === "function"
          ? window.__sahayakClearElementIds()
          : 0
    });
    return { clearedCount: exec?.result || 0 };
  } catch {
    return { clearedCount: 0 };
  }
}

/**
 * Execute an approved synthetic DOM action in `tabId` (auto-injecting content/action_executor.js if needed).
 * @param {number} tabId
 * @param {{ action: string, element_id?: number|string|null, value?: string }} step
 * @returns {Promise<{ success: boolean, action: string, elementId: string|null, detail: string }>}
 */
export async function executeActionInTab(tabId, step) {
  if (!tabId) {
    throw new Error("Active tab is not reachable.");
  }

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    throw new Error("Active tab is not reachable.");
  }

  if (isRestrictedPageUrl(tab.url)) {
    throw new Error("Sahayak cannot execute actions on internal browser system pages.");
  }
  const financialCheck = isRestrictedFinancialUrl(tab.url);
  if (financialCheck.restricted) {
    throw new Error(financialCheck.reason);
  }
  if (isPdfUrl(tab.url)) {
    throw new Error("Sahayak cannot execute DOM actions on PDF documents.");
  }

  const message = { type: "EXECUTE_ACTION", step };
  const first = await sendTabMessage(tabId, message);
  if (first?.success) return first;
  if (first && first.success === false) {
    throw new Error(first.error || "Action execution failed.");
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/safety_guard.js", "content/action_executor.js"]
  });

  const second = await sendTabMessage(tabId, message);
  if (second?.success) return second;
  if (second && second.success === false) {
    throw new Error(second.error || "Action execution failed.");
  }

  const [exec] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [step],
    func: (s) =>
      typeof window.__sahayakExecuteAction === "function"
        ? window.__sahayakExecuteAction(s)
        : null
  });
  if (exec?.result?.success) {
    return exec.result;
  }

  throw new Error(exec?.result?.error || "Unable to execute action on this page.");
}
