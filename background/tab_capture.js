// background/tab_capture.js - Visible Tab Screenshot Capture (Phase 2 / Task 2.3)
// Implements EC-501 (minimized window / background tab guard) and EC-503 (JPEG quality 80).

import { isRestrictedPageUrl } from "../services/article_extractor.js";

/**
 * Extract pure base64 payload from a data URL.
 * @param {string} dataUrl
 * @returns {string}
 */
export function stripDataUrlPrefix(dataUrl) {
  if (typeof dataUrl !== "string") return "";
  const commaIdx = dataUrl.indexOf(",");
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

/**
 * Capture the visible viewport of the target tab as JPEG (quality 80).
 * Ensures the target window is focused and tab is active first (EC-501).
 * @param {Object} [options]
 * @param {number|null} [options.tabId]
 * @param {number|null} [options.windowId]
 * @returns {Promise<{dataUrl: string, base64: string, mimeType: string, tabId: number, windowId: number, url: string, title: string, capturedAt: number}>}
 */
export async function captureActiveTabScreenshot({ tabId = null, windowId = null } = {}) {
  let targetTab = null;

  if (tabId != null) {
    try {
      targetTab = await chrome.tabs.get(tabId);
    } catch {
      targetTab = null;
    }
  }

  if (!targetTab) {
    const query = windowId != null ? { active: true, windowId } : { active: true, lastFocusedWindow: true };
    const tabs = await chrome.tabs.query(query);
    targetTab = tabs?.[0] || null;
  }

  if (!targetTab?.id || targetTab.windowId == null) {
    throw new Error("Could not find an active browser tab to capture.");
  }

  if (!targetTab.url || isRestrictedPageUrl(targetTab.url)) {
    throw new Error(
      "Cannot capture screenshots on internal browser pages (chrome://, edge://, or Chrome Web Store). Switch to a regular webpage."
    );
  }

  // EC-501: Make sure window is visible/focused and tab is active before capturing
  try {
    const win = await chrome.windows.get(targetTab.windowId);
    if (win.state === "minimized") {
      throw new Error(
        "Cannot capture screenshot while the browser window is minimized. Please restore the window and try again."
      );
    }
    if (!win.focused) {
      await chrome.windows.update(targetTab.windowId, { focused: true });
    }
    if (!targetTab.active) {
      await chrome.tabs.update(targetTab.id, { active: true });
    }
  } catch (err) {
    if (err?.message?.includes("minimized")) throw err;
    console.warn("[Sahayak TabCapture] Could not focus window/tab before capture:", err?.message || err);
  }

  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(targetTab.windowId, {
      format: "jpeg",
      quality: 80
    });
  } catch (err) {
    const msg = err?.message || String(err);
    if (msg.toLowerCase().includes("render widget") || msg.toLowerCase().includes("minimized")) {
      throw new Error(
        "Cannot capture screenshot while window is minimized or inactive. Please keep the tab visible and try again."
      );
    }
    if (msg.toLowerCase().includes("cannot access contents") || msg.toLowerCase().includes("permission")) {
      throw new Error(
        "Chrome blocked screenshot capture on this page. Switch to a standard webpage and try again."
      );
    }
    throw new Error(`Screenshot capture failed: ${msg}`);
  }

  if (!dataUrl || typeof dataUrl !== "string") {
    throw new Error("Screenshot capture returned an empty image.");
  }

  return {
    dataUrl,
    base64: stripDataUrlPrefix(dataUrl),
    mimeType: "image/jpeg",
    tabId: targetTab.id,
    windowId: targetTab.windowId,
    url: targetTab.url,
    title: targetTab.title || targetTab.url,
    capturedAt: Date.now()
  };
}
