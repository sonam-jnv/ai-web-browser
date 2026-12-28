// background/background.js - Sahayak Background Service Worker (Manifest V3)
import { extractArticleFromTab } from "../services/article_extractor.js";
import { pruneExpiredAuditEntries } from "../services/audit_storage.js";
import {
  clearBadgesInTab,
  clearElementIdsInTab,
  highlightBadgeInTab,
  renderBadgesInTab,
  scanElementsInTab
} from "../services/element_scanner_client.js";
import { locateElementByQuery } from "../services/element_locator.js";
import {
  approveAgentStep,
  getAgentState,
  skipAgentStep,
  startAgentTask,
  stopAgentTask
} from "./agent_orchestrator.js";
import { DEV_GEMINI_API_KEY, DEV_GROQ_API_KEY } from "../services/dev_secrets.js";
import { DEFAULT_GEMINI_MODEL, resolveGeminiModel } from "../services/gemini_client.js";
import { initContextMenuListeners, registerContextMenus } from "./context_menus.js";
import { captureActiveTabScreenshot } from "./tab_capture.js";

// Register top-level context menu click listener so hibernated workers wake up cleanly
initContextMenuListeners();

async function seedApiKeysFromLocalEnv() {
  const updates = {};
  if (DEV_GEMINI_API_KEY && String(DEV_GEMINI_API_KEY).trim()) {
    updates.geminiApiKey = String(DEV_GEMINI_API_KEY).trim();
  }
  if (DEV_GROQ_API_KEY && String(DEV_GROQ_API_KEY).trim()) {
    updates.groqApiKey = String(DEV_GROQ_API_KEY).trim();
  }
  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
    console.log("[Sahayak] Seeded API keys from local .env into chrome.storage.local");
  }
}

seedApiKeysFromLocalEnv().catch((err) => {
  console.warn("[Sahayak] Could not seed API keys from local env:", err);
});

async function migrateDeprecatedModelSetting() {
  const { selectedModel } = await chrome.storage.local.get("selectedModel");
  const resolved = resolveGeminiModel(selectedModel);
  if (!selectedModel || selectedModel !== resolved) {
    await chrome.storage.local.set({ selectedModel: resolved });
    console.log(`[Sahayak] Updated selectedModel to ${resolved}`);
  }
}

migrateDeprecatedModelSetting().catch((err) => {
  console.warn("[Sahayak] Could not migrate selectedModel:", err);
});

pruneExpiredAuditEntries().catch((err) => {
  console.warn("[Sahayak] Could not prune expired audit entries:", err);
});

async function enableSidePanel() {
  if (!chrome.sidePanel) return;
  if (chrome.sidePanel.setOptions) {
    await chrome.sidePanel.setOptions({
      path: "sidepanel/sidepanel.html",
      enabled: true
    });
  }
  if (chrome.sidePanel.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  }
}

enableSidePanel().catch((error) => {
  console.error("[Sahayak] Failed to enable side panel on startup:", error);
});

chrome.runtime.onInstalled.addListener(async (details) => {
  console.log(`[Sahayak] Extension installed / updated (reason: ${details.reason})`);

  // Ensure clicking the toolbar action icon opens the side panel
  try {
    await enableSidePanel();
    console.log("[Sahayak] Side panel behavior configured: openPanelOnActionClick enabled");
  } catch (error) {
    console.error("[Sahayak] Failed to set side panel behavior:", error);
  }

  // Register right-click selection context menus (Task 2.2)
  await registerContextMenus();

  // Initialize default settings if not already present
  const existingSettings = await chrome.storage.local.get([
    "geminiApiKey",
    "groqApiKey",
    "selectedModel",
    "languagePreference"
  ]);

  const defaults = {};
  const resolvedModel = resolveGeminiModel(existingSettings.selectedModel);
  if (!existingSettings.selectedModel || existingSettings.selectedModel !== resolvedModel) {
    defaults.selectedModel = resolvedModel || DEFAULT_GEMINI_MODEL;
  }
  if (!existingSettings.languagePreference) {
    defaults.languagePreference = "english";
  }

  if (Object.keys(defaults).length > 0) {
    await chrome.storage.local.set(defaults);
  }
});

// Generic message router for extension communication
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "PING") {
    sendResponse({ status: "PONG", timestamp: Date.now() });
    return false;
  }

  if (message.type === "EXTRACT_ARTICLE" && message.tabId) {
    extractArticleFromTab(message.tabId)
      .then((payload) => {
        sendResponse({
          type: "ARTICLE_DATA_RESPONSE",
          payload,
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "ARTICLE_DATA_RESPONSE",
          payload: { error: err.message, textContent: "", length: 0 },
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      });
    return true;
  }

  if (message.type === "SCAN_INTERACTIVE_ELEMENTS" && message.tabId) {
    scanElementsInTab(message.tabId, message.options || {})
      .then((payload) => {
        sendResponse({
          type: "SCAN_ELEMENTS_RESPONSE",
          success: true,
          payload,
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "SCAN_ELEMENTS_RESPONSE",
          success: false,
          error: err.message || "Failed to scan interactive elements.",
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      });
    return true;
  }

  if (message.type === "RENDER_BADGES" && message.tabId) {
    renderBadgesInTab(message.tabId)
      .then((result) => {
        sendResponse({
          type: "RENDER_BADGES_RESPONSE",
          success: true,
          renderedCount: result.renderedCount || 0,
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "RENDER_BADGES_RESPONSE",
          success: false,
          error: err.message || "Failed to render badges.",
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      });
    return true;
  }

  if (message.type === "HIGHLIGHT_BADGE" && message.tabId && message.elementId != null) {
    highlightBadgeInTab(message.tabId, message.elementId)
      .then((result) => {
        sendResponse({
          type: "HIGHLIGHT_BADGE_RESPONSE",
          ...result,
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "HIGHLIGHT_BADGE_RESPONSE",
          success: false,
          error: err.message || "Failed to highlight badge.",
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      });
    return true;
  }

  if (message.type === "CLEAR_BADGES" && message.tabId) {
    clearBadgesInTab(message.tabId, { clearIds: message.clearIds !== false })
      .then((result) => {
        sendResponse({
          type: "CLEAR_BADGES_RESPONSE",
          success: true,
          removedCount: result.removedCount || 0,
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "CLEAR_BADGES_RESPONSE",
          success: false,
          error: err.message || "Failed to clear badges.",
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      });
    return true;
  }

  if (message.type === "CLEAR_ELEMENT_IDS" && message.tabId) {
    clearElementIdsInTab(message.tabId)
      .then((result) => {
        sendResponse({
          type: "CLEAR_ELEMENT_IDS_RESPONSE",
          success: true,
          clearedCount: result.clearedCount || 0,
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "CLEAR_ELEMENT_IDS_RESPONSE",
          success: false,
          error: err.message || "Failed to clear scanned element IDs.",
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      });
    return true;
  }

  if (message.type === "FIND_INTERACTIVE_ELEMENT" && message.tabId) {
    (async () => {
      try {
        const settings = await chrome.storage.local.get([
          "geminiApiKey",
          "groqApiKey",
          "selectedModel",
          "languagePreference"
        ]);
        const result = await locateElementByQuery({
          tabId: message.tabId,
          query: message.query,
          scanPayload: message.scanPayload || null,
          actionMap: message.actionMap || null,
          includeOverlays: Boolean(message.includeOverlays),
          geminiApiKey: settings.geminiApiKey || "",
          groqApiKey: settings.groqApiKey || "",
          model: resolveGeminiModel(settings.selectedModel),
          language: settings.languagePreference || "english"
        });
        sendResponse({
          type: "FIND_ELEMENT_RESPONSE",
          success: true,
          result,
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      } catch (err) {
        sendResponse({
          type: "FIND_ELEMENT_RESPONSE",
          success: false,
          error: err.message || "Failed to locate element.",
          sourceContext: "SERVICE_WORKER",
          timestamp: Date.now()
        });
      }
    })();
    return true;
  }

  if (message.type === "CAPTURE_VISIBLE_TAB") {
    captureActiveTabScreenshot({
      tabId: message.tabId ?? sender?.tab?.id ?? null,
      windowId: message.windowId ?? sender?.tab?.windowId ?? null
    })
      .then((payload) => {
        sendResponse({
          type: "CAPTURE_VISIBLE_TAB_RESPONSE",
          success: true,
          payload,
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "CAPTURE_VISIBLE_TAB_RESPONSE",
          success: false,
          error: err.message || "Failed to capture screenshot.",
          timestamp: Date.now()
        });
      });
    return true;
  }

  if (message.type === "AGENT_GET_STATE") {
    getAgentState()
      .then((state) => {
        sendResponse({ type: "AGENT_STATE_RESPONSE", success: true, state });
      })
      .catch((err) => {
        sendResponse({
          type: "AGENT_STATE_RESPONSE",
          success: false,
          error: err.message || "Failed to read agent state."
        });
      });
    return true;
  }

  if (message.type === "AGENT_START_TASK" && message.tabId) {
    startAgentTask({
      tabId: message.tabId,
      goal: message.goal,
      includeOverlays: Boolean(message.includeOverlays)
    })
      .then((state) => {
        sendResponse({ type: "AGENT_STATE_RESPONSE", success: true, state });
      })
      .catch((err) => {
        sendResponse({
          type: "AGENT_STATE_RESPONSE",
          success: false,
          error: err.message || "Failed to start agent task."
        });
      });
    return true;
  }

  if (message.type === "AGENT_APPROVE_STEP") {
    approveAgentStep()
      .then((state) => {
        sendResponse({ type: "AGENT_STATE_RESPONSE", success: true, state });
      })
      .catch((err) => {
        sendResponse({
          type: "AGENT_STATE_RESPONSE",
          success: false,
          error: err.message || "Failed to approve step."
        });
      });
    return true;
  }

  if (message.type === "AGENT_SKIP_STEP") {
    skipAgentStep()
      .then((state) => {
        sendResponse({ type: "AGENT_STATE_RESPONSE", success: true, state });
      })
      .catch((err) => {
        sendResponse({
          type: "AGENT_STATE_RESPONSE",
          success: false,
          error: err.message || "Failed to skip step."
        });
      });
    return true;
  }

  if (message.type === "AGENT_STOP_TASK") {
    stopAgentTask()
      .then((state) => {
        sendResponse({ type: "AGENT_STATE_RESPONSE", success: true, state });
      })
      .catch((err) => {
        sendResponse({
          type: "AGENT_STATE_RESPONSE",
          success: false,
          error: err.message || "Failed to stop agent task."
        });
      });
    return true;
  }

  return false;
});
