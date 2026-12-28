// sidepanel/sidepanel.js - Main Controller & Navigation Router
import { initSettingsView } from "./components/settings_view.js";
import { initSummaryView } from "./components/summary_view.js";
import { initChatView } from "./components/chat_view.js";
import { initActionsView } from "./components/actions_view.js";
import { initAuditView } from "./components/audit_view.js";
import { initProfileView } from "./components/profile_view.js";
import { getSidePanelActiveTab, isRestrictedPageUrl } from "../services/article_extractor.js";

class SidePanelApp {
  constructor() {
    this.viewContainer = document.getElementById("viewContainer");
    this.currentTab = "settings";
    this.settingsBadge = document.getElementById("settingsBadge");
    this.btnLangEnglish = document.getElementById("btnLangEnglish");
    this.btnLangHinglish = document.getElementById("btnLangHinglish");
    this.connectionDot = document.getElementById("connectionDot");
    this.connectionLabel = document.getElementById("connectionLabel");
    this.hasApiKey = false;
    this.teardownCurrentView = null;
    this.currentWindowId = null;
    this.lastContextActionId = null;
    this.activeChatContextHandler = null;
  }

  async init() {
    console.log("[Sahayak SidePanel] Initializing...");

    try {
      const currentWin = await chrome.windows.getCurrent();
      this.currentWindowId = currentWin?.id ?? null;
    } catch {
      this.currentWindowId = null;
    }

    // Check initial API Key & language status
    await this.checkApiKeyStatus();
    await this.initLanguageToggle();
    this.bindNavigation();
    this.bindTabConnectionStatus();
    this.bindContextMenuMessages();
    await this.refreshConnectionStatus();

    // Check if the side panel was opened via a right-click context menu action
    const pendingAction = await this.consumePendingContextMenuAction();
    if (pendingAction) {
      this.lastContextActionId = pendingAction.id;
      await this.switchTab("chat", { pendingAction });
      return;
    }

    // Default to settings if no API key is present, otherwise start on summary
    if (!this.hasApiKey) {
      this.switchTab("settings");
    } else {
      this.switchTab("summary");
    }
  }

  bindContextMenuMessages() {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== "CONTEXT_MENU_ACTION" || !message.action) return false;
      this.handleIncomingContextMenuAction(message.action).catch((err) => {
        console.error("[Sahayak SidePanel] Failed to handle context menu action:", err);
      });
      return false;
    });
  }

  async consumePendingContextMenuAction() {
    try {
      const result = await chrome.storage.session.get("pendingContextMenuAction");
      const action = result?.pendingContextMenuAction;
      if (!action?.id || !action?.selectionText) return null;

      // Ignore actions intended for a different browser window (EC-103)
      if (
        action.windowId != null &&
        this.currentWindowId != null &&
        action.windowId !== this.currentWindowId
      ) {
        return null;
      }

      // Expire stale pending actions (> 2 minutes old)
      if (action.timestamp && Date.now() - action.timestamp > 120000) {
        await chrome.storage.session.remove("pendingContextMenuAction");
        return null;
      }

      await chrome.storage.session.remove("pendingContextMenuAction");
      return action;
    } catch (err) {
      console.warn("[Sahayak SidePanel] Could not read pending context action:", err);
      return null;
    }
  }

  async handleIncomingContextMenuAction(action) {
    if (!action?.id || !action?.selectionText) return;
    if (action.id === this.lastContextActionId) return;

    if (
      action.windowId != null &&
      this.currentWindowId != null &&
      action.windowId !== this.currentWindowId
    ) {
      return;
    }

    this.lastContextActionId = action.id;

    try {
      await chrome.storage.session.remove("pendingContextMenuAction");
    } catch {
      // Ignore cleanup failures
    }

    if (this.currentTab === "chat" && typeof this.activeChatContextHandler === "function") {
      await this.activeChatContextHandler(action);
      return;
    }

    await this.switchTab("chat", { pendingAction: action });
  }

  async checkApiKeyStatus() {
    const { geminiApiKey } = await chrome.storage.local.get("geminiApiKey");
    this.hasApiKey = !!(geminiApiKey && geminiApiKey.trim());

    if (this.settingsBadge) {
      this.settingsBadge.style.display = this.hasApiKey ? "none" : "block";
    }
  }

  async initLanguageToggle() {
    const { languagePreference = "english" } = await chrome.storage.local.get("languagePreference");
    this.updateLanguageUI(languagePreference);

    this.btnLangEnglish?.addEventListener("click", () => this.setLanguage("english"));
    this.btnLangHinglish?.addEventListener("click", () => this.setLanguage("hinglish"));
  }

  async setLanguage(lang) {
    await chrome.storage.local.set({ languagePreference: lang });
    this.updateLanguageUI(lang);
    console.log(`[Sahayak] Language updated to: ${lang}`);
  }

  updateLanguageUI(lang) {
    if (lang === "hinglish") {
      this.btnLangEnglish?.classList.remove("active");
      this.btnLangHinglish?.classList.add("active");
    } else {
      this.btnLangEnglish?.classList.add("active");
      this.btnLangHinglish?.classList.remove("active");
    }
  }

  bindNavigation() {
    const tabs = document.querySelectorAll(".nav-tab");
    tabs.forEach(tab => {
      tab.addEventListener("click", () => {
        const targetTab = tab.getAttribute("data-tab");
        if (targetTab) {
          this.switchTab(targetTab);
        }
      });
    });
  }

  bindTabConnectionStatus() {
    chrome.tabs.onActivated.addListener(() => this.refreshConnectionStatus());
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (changeInfo.status === "complete" || changeInfo.url) {
        this.refreshConnectionStatus();
      }
    });
  }

  async refreshConnectionStatus() {
    if (!this.connectionLabel || !this.connectionDot) return;

    try {
      const tab = await getSidePanelActiveTab();
      if (!tab?.url) {
        this.setConnectionStatus(false, "No tab");
        return;
      }
      if (isRestrictedPageUrl(tab.url)) {
        this.setConnectionStatus(false, "System page");
        return;
      }
      this.setConnectionStatus(true, "Tab connected");
    } catch {
      this.setConnectionStatus(false, "Disconnected");
    }
  }

  setConnectionStatus(connected, label) {
    this.connectionLabel.textContent = label;
    this.connectionDot.classList.toggle("connected", connected);
    this.connectionDot.classList.toggle("disconnected", !connected);
  }

  async switchTab(tabName, routeOptions = {}) {
    if (typeof this.teardownCurrentView === "function") {
      this.teardownCurrentView();
      this.teardownCurrentView = null;
    }

    this.currentTab = tabName;

    // Update tab bar active classes
    document.querySelectorAll(".nav-tab").forEach(tab => {
      const isTarget = tab.getAttribute("data-tab") === tabName;
      tab.classList.toggle("active", isTarget);
      tab.setAttribute("aria-selected", isTarget ? "true" : "false");
    });

    // Clear and render active view
    this.viewContainer.innerHTML = "";

    switch (tabName) {
      case "settings":
        await initSettingsView(this.viewContainer, {
          onSettingsSaved: (savedData) => {
            this.hasApiKey = !!(savedData.geminiApiKey && savedData.geminiApiKey.trim());
            if (this.settingsBadge) {
              this.settingsBadge.style.display = this.hasApiKey ? "none" : "block";
            }
            if (savedData.languagePreference) {
              this.updateLanguageUI(savedData.languagePreference);
            }
          }
        });
        break;

      case "summary":
        this.teardownCurrentView = await initSummaryView(this.viewContainer, {
          onNavigateToSettings: () => this.switchTab("settings")
        });
        break;

      case "chat":
        this.teardownCurrentView = await initChatView(this.viewContainer, {
          onNavigateToSettings: () => this.switchTab("settings"),
          pendingAction: routeOptions.pendingAction || null,
          pendingSkill: routeOptions.pendingSkill || null,
          onRegisterContextActionHandler: (handler) => {
            this.activeChatContextHandler = handler;
          }
        });
        break;

      case "actions":
        this.teardownCurrentView = await initActionsView(this.viewContainer, {
          pendingSkill: routeOptions.pendingSkill || null
        });
        break;

      case "profile":
        this.teardownCurrentView = await initProfileView(this.viewContainer, {
          initialSubTab: routeOptions.subTab || "profile",
          onRunSkill: async (skill) => {
            if (skill?.mode === "agent") {
              await this.switchTab("actions", { pendingSkill: skill });
            } else {
              await this.switchTab("chat", { pendingSkill: skill });
            }
          }
        });
        break;

      case "audit":
        this.teardownCurrentView = await initAuditView(this.viewContainer);
        break;

      default:
        this.switchTab("settings");
    }
  }

  renderPlaceholder(title, description, iconSvg) {
    this.viewContainer.innerHTML = `
      <div class="placeholder-view">
        <div class="placeholder-icon">${iconSvg}</div>
        <h3>${title}</h3>
        <p>${description}</p>
        ${
          !this.hasApiKey
            ? `<div style="margin-top: 10px;">
                <button type="button" class="btn btn-primary" id="btnGoToSettings">Configure API Key</button>
               </div>`
            : ""
        }
      </div>
    `;

    const btnGo = this.viewContainer.querySelector("#btnGoToSettings");
    if (btnGo) {
      btnGo.addEventListener("click", () => this.switchTab("settings"));
    }
  }
}

// Instantiate and initialize app when DOM loads
document.addEventListener("DOMContentLoaded", () => {
  const app = new SidePanelApp();
  app.init();
});
