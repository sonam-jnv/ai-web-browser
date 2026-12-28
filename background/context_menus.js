// background/context_menus.js - Native Right-Click Context Menus (Phase 2 / Task 2.2)
// Registers selection-based actions (Explain, Translate, Draft Reply) and routes them
// to the Sahayak side panel with an in-page confirmation toast.

import { CONTEXT_MENU_ACTION_META } from "../services/prompt_templates.js";
import { isRestrictedPageUrl } from "../services/article_extractor.js";

export const PENDING_CONTEXT_ACTION_KEY = "pendingContextMenuAction";

const MENU_ID_TO_ACTION = {
  [CONTEXT_MENU_ACTION_META.explain.id]: "explain",
  [CONTEXT_MENU_ACTION_META.translate.id]: "translate",
  [CONTEXT_MENU_ACTION_META.draft_reply.id]: "draft_reply"
};

/**
 * Register (or idempotently recreate) Sahayak selection context menus.
 * Safe to call inside chrome.runtime.onInstalled.
 */
export async function registerContextMenus() {
  try {
    await chrome.contextMenus.removeAll();
  } catch (err) {
    console.warn("[Sahayak ContextMenu] Could not clear existing menus:", err);
  }

  const definitions = [
    CONTEXT_MENU_ACTION_META.explain,
    CONTEXT_MENU_ACTION_META.translate,
    CONTEXT_MENU_ACTION_META.draft_reply
  ];

  for (const item of definitions) {
    chrome.contextMenus.create(
      {
        id: item.id,
        title: item.title,
        contexts: ["selection"]
      },
      () => {
        if (chrome.runtime.lastError) {
          console.warn(
            `[Sahayak ContextMenu] Failed to create "${item.id}":`,
            chrome.runtime.lastError.message
          );
        }
      }
    );
  }

  console.log("[Sahayak ContextMenu] Registered selection context menus");
}

/**
 * Inject a lightweight, non-blocking confirmation toast into the active page.
 * Runs in page world safely using textContent only (no innerHTML / XSS).
 * @param {number} tabId
 * @param {string} tabUrl
 * @param {string} message
 */
async function showInPageToast(tabId, tabUrl, message) {
  if (!tabId || !tabUrl || isRestrictedPageUrl(tabUrl)) return;

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [message],
      func: (toastMessage) => {
        const TOAST_ID = "sahayak-selection-toast";
        const existing = document.getElementById(TOAST_ID);
        if (existing) existing.remove();

        const toast = document.createElement("div");
        toast.id = TOAST_ID;
        toast.setAttribute("role", "status");
        toast.setAttribute("aria-live", "polite");

        Object.assign(toast.style, {
          position: "fixed",
          bottom: "20px",
          right: "20px",
          zIndex: "2147483647",
          pointerEvents: "none",
          display: "flex",
          alignItems: "center",
          gap: "8px",
          padding: "10px 14px",
          borderRadius: "10px",
          background: "rgba(15, 23, 42, 0.94)",
          color: "#F8FAFC",
          border: "1px solid rgba(99, 102, 241, 0.55)",
          boxShadow: "0 10px 25px rgba(0, 0, 0, 0.35)",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          fontSize: "12.5px",
          fontWeight: "600",
          lineHeight: "1.35",
          opacity: "0",
          transform: "translateY(8px)",
          transition: "opacity 0.18s ease, transform 0.18s ease"
        });

        const dot = document.createElement("span");
        Object.assign(dot.style, {
          width: "8px",
          height: "8px",
          borderRadius: "50%",
          background: "#6366F1",
          flexShrink: "0"
        });

        const label = document.createElement("span");
        label.textContent = toastMessage;

        toast.appendChild(dot);
        toast.appendChild(label);
        (document.body || document.documentElement).appendChild(toast);

        requestAnimationFrame(() => {
          toast.style.opacity = "1";
          toast.style.transform = "translateY(0)";
        });

        setTimeout(() => {
          toast.style.opacity = "0";
          toast.style.transform = "translateY(8px)";
          setTimeout(() => toast.remove(), 220);
        }, 2500);
      }
    });
  } catch (err) {
    // Non-fatal: e.g. PDF viewer, restricted frame, or tab navigated away
    console.warn("[Sahayak ContextMenu] Could not inject toast:", err?.message || err);
  }
}

/**
 * Handle context menu click events.
 * NOTE: chrome.sidePanel.open() MUST be called synchronously before any await
 * so Chrome preserves the user gesture required to open the side panel.
 * @param {chrome.contextMenus.OnClickData} info
 * @param {chrome.tabs.Tab} [tab]
 */
export async function handleContextMenuClick(info, tab) {
  const actionType = MENU_ID_TO_ACTION[info.menuItemId];
  if (!actionType) return;

  const selectionText = (info.selectionText || "").trim();
  if (!selectionText) return;

  // 1. Open the side panel immediately within the user gesture turn (no prior await!)
  if (tab?.windowId != null && chrome.sidePanel?.open) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((err) => {
      console.warn("[Sahayak ContextMenu] Failed to open side panel:", err?.message || err);
    });
  }

  const meta = CONTEXT_MENU_ACTION_META[actionType];
  const actionPayload = {
    id: `ctx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    actionType,
    selectionText,
    pageTitle: tab?.title || "",
    pageUrl: tab?.url || info.pageUrl || "",
    tabId: tab?.id ?? null,
    windowId: tab?.windowId ?? null,
    timestamp: Date.now()
  };

  // 2. Persist in chrome.storage.session so a freshly opened side panel picks it up reliably
  try {
    await chrome.storage.session.set({
      [PENDING_CONTEXT_ACTION_KEY]: actionPayload
    });
  } catch (err) {
    console.error("[Sahayak ContextMenu] Failed to persist pending action:", err);
  }

  // 3. Notify an already-open side panel immediately (deduped by action.id)
  try {
    await chrome.runtime.sendMessage({
      type: "CONTEXT_MENU_ACTION",
      action: actionPayload
    });
  } catch {
    // Expected when the side panel is just opening and hasn't registered listeners yet
  }

  // 4. Show non-blocking in-page confirmation toast
  if (tab?.id != null) {
    await showInPageToast(tab.id, tab.url || info.pageUrl || "", meta.toastLabel);
  }
}

/**
 * Bind top-level context menu click listener.
 * Call once from the service worker entry module so woken workers always handle clicks.
 */
export function initContextMenuListeners() {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    handleContextMenuClick(info, tab).catch((err) => {
      console.error("[Sahayak ContextMenu] Unhandled click error:", err);
    });
  });
}
