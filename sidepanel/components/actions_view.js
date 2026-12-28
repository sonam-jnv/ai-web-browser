// sidepanel/components/actions_view.js — Interactive Element Scanner & Locator UI (Phase 3 / Task 3.1–3.4)
// Vertical-slice UI mounted on the Actions tab: scan the active tab, inspect filtered interactive
// elements and their assigned data-sahayak-id tags, locate elements with natural language, and clear tags cleanly.

import { buildActionMapPayload } from "../../services/action_map_serializer.js";
import { getSidePanelActiveTab, isRestrictedPageUrl } from "../../services/article_extractor.js";
import { locateElementByQuery } from "../../services/element_locator.js";
import {
  clearBadgesInTab,
  clearElementIdsInTab,
  highlightBadgeInTab,
  renderBadgesInTab,
  scanElementsInTab
} from "../../services/element_scanner_client.js";
import { resolveGeminiModel } from "../../services/gemini_client.js";
import { getProfileForPrompts } from "../../services/profile_storage.js";
import { isRestrictedFinancialUrl, inspectHighRiskAction } from "../../services/safety_guard.js";
import { interpolateSkillTemplate } from "../../services/skills_storage.js";
import {
  approveAgentStep,
  getAgentState,
  skipAgentStep,
  startAgentTask,
  stopAgentTask
} from "../../background/agent_orchestrator.js";
import { renderActionCard } from "./action_card.js";

/**
 * Send scan request through the background service worker, with direct helper fallback.
 * @param {number} tabId
 * @param {Object} options
 * @returns {Promise<Object>}
 */
function requestScan(tabId, options) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      { type: "SCAN_INTERACTIVE_ELEMENTS", tabId, options },
      async (response) => {
        if (!chrome.runtime.lastError && response) {
          if (response.success && response.payload) {
            resolve(response.payload);
            return;
          }
          reject(new Error(response.error || "Failed to scan interactive elements."));
          return;
        }

        try {
          const payload = await scanElementsInTab(tabId, options);
          resolve(payload);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

function requestRenderBadges(tabId) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: "RENDER_BADGES", tabId }, async (response) => {
      if (!chrome.runtime.lastError && response) {
        if (response.success) {
          resolve({ renderedCount: response.renderedCount || 0 });
          return;
        }
        reject(new Error(response.error || "Failed to render badges."));
        return;
      }
      try {
        resolve(await renderBadgesInTab(tabId));
      } catch (err) {
        reject(err);
      }
    });
  });
}

function requestHighlightBadge(tabId, elementId) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: "HIGHLIGHT_BADGE", tabId, elementId }, async (response) => {
      if (!chrome.runtime.lastError && response) {
        resolve({ success: Boolean(response.success), elementId: String(elementId) });
        return;
      }
      try {
        resolve(await highlightBadgeInTab(tabId, elementId));
      } catch (err) {
        reject(err);
      }
    });
  });
}

function requestClearBadges(tabId, clearIds = false) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "CLEAR_BADGES", tabId, clearIds }, async (response) => {
      if (!chrome.runtime.lastError && response?.success) {
        resolve({ removedCount: response.removedCount || 0 });
        return;
      }
      resolve(await clearBadgesInTab(tabId, { clearIds }));
    });
  });
}

/**
 * Send clear request through the background service worker, with direct helper fallback.
 * @param {number} tabId
 * @returns {Promise<{ clearedCount: number }>}
 */
function requestClear(tabId) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "CLEAR_ELEMENT_IDS", tabId }, async (response) => {
      if (!chrome.runtime.lastError && response?.success) {
        resolve({ clearedCount: response.clearedCount || 0 });
        return;
      }
      resolve(await clearElementIdsInTab(tabId));
    });
  });
}

function requestFindElement({ tabId, query, scanPayload, actionMap, includeOverlays }) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        type: "FIND_INTERACTIVE_ELEMENT",
        tabId,
        query,
        scanPayload,
        actionMap,
        includeOverlays
      },
      async (response) => {
        if (!chrome.runtime.lastError && response) {
          if (response.success && response.result) {
            resolve(response.result);
            return;
          }
          reject(new Error(response.error || "Failed to locate element."));
          return;
        }

        try {
          const settings = await chrome.storage.local.get([
            "geminiApiKey",
            "groqApiKey",
            "selectedModel",
            "languagePreference"
          ]);
          const result = await locateElementByQuery({
            tabId,
            query,
            scanPayload,
            actionMap,
            includeOverlays,
            geminiApiKey: settings.geminiApiKey || "",
            groqApiKey: settings.groqApiKey || "",
            model: resolveGeminiModel(settings.selectedModel),
            language: settings.languagePreference || "english"
          });
          resolve(result);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

async function runAgentDirectFallback(payload) {
  switch (payload?.type) {
    case "AGENT_GET_STATE":
      return getAgentState();
    case "AGENT_START_TASK":
      return startAgentTask({
        tabId: payload.tabId,
        goal: payload.goal,
        includeOverlays: Boolean(payload.includeOverlays)
      });
    case "AGENT_APPROVE_STEP":
      return approveAgentStep();
    case "AGENT_SKIP_STEP":
      return skipAgentStep();
    case "AGENT_STOP_TASK":
      return stopAgentTask();
    default:
      throw new Error("Agent service worker unavailable.");
  }
}

function sendAgentMessage(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, async (response) => {
      if (!chrome.runtime.lastError && response) {
        if (response.success) {
          resolve(response.state || null);
          return;
        }
        reject(new Error(response.error || "Agent request failed."));
        return;
      }

      try {
        const state = await runAgentDirectFallback(payload);
        resolve(state || null);
      } catch (err) {
        reject(err);
      }
    });
  });
}

/**
 * Mount the Actions tab view inside `container`.
 * @param {HTMLElement} container
 * @param {{ pendingSkill?: Object|null }} [options]
 * @returns {Promise<() => void>} Teardown callback
 */
export async function initActionsView(container, options = {}) {
  const { pendingSkill = null } = options;
  let isDisposed = false;
  let lastScan = null;
  let lastActionMap = null;
  let lastTabId = null;
  let filterQuery = "";
  let highlightedElementId = null;
  let isActionMapExpanded = false;

  container.innerHTML = `
    <div class="actions-view">
      <div id="actionsSafetyBanner" class="actions-safety-banner" role="alert" style="display: none;">
        <div class="actions-safety-banner-header">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <span>Safety Guard Active — Domain Blocked</span>
        </div>
        <p id="actionsSafetyBannerText" class="actions-safety-banner-text"></p>
        <p class="actions-safety-banner-sub">Element Scanner, Find It for Me, and the Step-by-Step Agent are disabled on banking, payment, and checkout pages.</p>
      </div>

      <div class="actions-hero card">
        <div class="actions-hero-header">
          <div>
            <h2>Element Scanner &amp; Agent</h2>
            <p class="actions-subtitle">Scan interactive elements, locate targets, and run step-by-step tasks.</p>
          </div>
          <span class="actions-phase-pill">Phase 3 · 3.1–3.8</span>
        </div>

        <div class="actions-controls">
          <button type="button" class="btn btn-primary" id="btnScanElements">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <span>Scan Elements</span>
          </button>
          <button type="button" class="btn btn-secondary" id="btnClearScan" disabled>
            Clear All
          </button>
        </div>

        <div class="actions-options-group">
          <label class="actions-option-row">
            <input type="checkbox" id="chkShowBadges" checked>
            <span>Show numbered badges on page</span>
          </label>
          <label class="actions-option-row">
            <input type="checkbox" id="chkIncludeOverlays">
            <span>Include cookie / consent overlay elements</span>
          </label>
        </div>
      </div>

      <div id="actionsStatus" class="actions-status" style="display: none;"></div>

      <div id="actionsAgentCard" class="card actions-agent-card">
        <div class="actions-find-header">
          <div>
            <span class="actions-find-title">Step-by-Step Agent</span>
            <span class="actions-find-subtitle">Proposes one step at a time — never clicks or types until you click Approve</span>
          </div>
        </div>
        <form id="actionsAgentForm" class="actions-find-form">
          <input
            type="text"
            id="agentGoalInput"
            class="actions-find-input"
            placeholder='e.g. "Fill practice form with sample details"'
            aria-label="Task goal for step-by-step agent"
          >
          <button type="submit" class="btn btn-primary btn-sm" id="btnStartAgent">
            Start
          </button>
        </form>
      </div>

      <div id="actionReviewCard" class="card action-review-card" style="display: none;"></div>

      <div id="elevatedConfirmModal" class="elevated-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="elevatedModalTitle" style="display: none;">
        <div class="elevated-modal-dialog">
          <div class="elevated-modal-header">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
              <line x1="12" y1="9" x2="12" y2="13"></line>
              <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
            <h3 id="elevatedModalTitle">Elevated Risk Confirmation</h3>
          </div>
          <p class="elevated-modal-warning">
            WARNING: This is a consequential action (Submit/Pay/Delete). Are you completely sure you want to proceed?
          </p>
          <div id="elevatedModalTarget" class="elevated-modal-target"></div>
          <div class="elevated-modal-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="btnElevatedCancel">Cancel</button>
            <button type="button" class="btn btn-stop btn-sm" id="btnElevatedConfirm">Confirm &amp; Proceed</button>
          </div>
        </div>
      </div>

      <div id="actionsFindCard" class="card actions-find-card">
        <div class="actions-find-header">
          <div>
            <span class="actions-find-title">Find It for Me</span>
            <span class="actions-find-subtitle">Describe any button, link, or field to locate &amp; pulse it (zero clicks)</span>
          </div>
        </div>
        <form id="actionsFindForm" class="actions-find-form">
          <input
            type="text"
            id="actionsFindInput"
            class="actions-find-input"
            placeholder='e.g. "Where is the download syllabus link?"'
            aria-label="Describe the element you want to find"
          >
          <button type="submit" class="btn btn-primary btn-sm" id="btnFindElement">
            Find
          </button>
        </form>
        <div id="actionsFindResult" class="actions-find-result" style="display: none;"></div>
      </div>

      <div id="actionsSummaryCard" class="card actions-summary-card" style="display: none;">
        <div class="actions-stats-grid">
          <div class="actions-stat">
            <span class="actions-stat-value" id="statDetected">0</span>
            <span class="actions-stat-label">Tagged</span>
          </div>
          <div class="actions-stat">
            <span class="actions-stat-value" id="statFiltered">0</span>
            <span class="actions-stat-label">Filtered</span>
          </div>
          <div class="actions-stat">
            <span class="actions-stat-value" id="statTotal">0</span>
            <span class="actions-stat-label">Candidates</span>
          </div>
        </div>
        <div class="actions-meta-line" id="actionsMetaLine"></div>
      </div>

      <div id="actionsMapCard" class="card actions-map-card" style="display: none;">
        <div class="actions-map-header">
          <div>
            <span class="actions-map-title">Compact Action Map</span>
            <span class="actions-map-metrics" id="actionsMapMetrics">0 tokens</span>
          </div>
          <div class="actions-map-btns">
            <button type="button" class="btn btn-secondary btn-sm" id="btnToggleActionMap">Show JSON</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnCopyActionMap">Copy</button>
          </div>
        </div>
        <div id="actionsMapTruncated" class="actions-map-truncated" style="display: none;"></div>
        <pre id="actionsMapPreview" class="actions-map-preview" style="display: none;"><code id="actionsMapCode"></code></pre>
      </div>

      <div id="actionsListSection" class="actions-list-section" style="display: none;">
        <div class="actions-filter-bar">
          <input
            type="search"
            id="actionsFilterInput"
            class="actions-filter-input"
            placeholder="Filter by #id, tag, kind, or label..."
            aria-label="Filter scanned elements"
          >
        </div>
        <div id="actionsElementList" class="actions-element-list"></div>
      </div>

      <div id="actionsEmptyState" class="actions-empty card">
        <p>Click <strong>Scan Elements</strong> on any webpage to tag interactive inputs, links, selects, and buttons.</p>
      </div>
    </div>
  `;

  const btnScan = container.querySelector("#btnScanElements");
  const btnClear = container.querySelector("#btnClearScan");
  const safetyBannerEl = container.querySelector("#actionsSafetyBanner");
  const safetyBannerTextEl = container.querySelector("#actionsSafetyBannerText");
  const chkShowBadges = container.querySelector("#chkShowBadges");
  const chkIncludeOverlays = container.querySelector("#chkIncludeOverlays");
  const statusEl = container.querySelector("#actionsStatus");
  const summaryCard = container.querySelector("#actionsSummaryCard");
  const statDetected = container.querySelector("#statDetected");
  const statFiltered = container.querySelector("#statFiltered");
  const statTotal = container.querySelector("#statTotal");
  const metaLine = container.querySelector("#actionsMetaLine");
  const mapCard = container.querySelector("#actionsMapCard");
  const mapMetrics = container.querySelector("#actionsMapMetrics");
  const mapTruncated = container.querySelector("#actionsMapTruncated");
  const mapPreview = container.querySelector("#actionsMapPreview");
  const mapCode = container.querySelector("#actionsMapCode");
  const btnToggleMap = container.querySelector("#btnToggleActionMap");
  const btnCopyMap = container.querySelector("#btnCopyActionMap");
  const listSection = container.querySelector("#actionsListSection");
  const filterInput = container.querySelector("#actionsFilterInput");
  const listEl = container.querySelector("#actionsElementList");
  const emptyState = container.querySelector("#actionsEmptyState");
  const findForm = container.querySelector("#actionsFindForm");
  const findInput = container.querySelector("#actionsFindInput");
  const btnFind = container.querySelector("#btnFindElement");
  const findResultEl = container.querySelector("#actionsFindResult");
  const agentForm = container.querySelector("#actionsAgentForm");
  const agentGoalInput = container.querySelector("#agentGoalInput");
  const btnStartAgent = container.querySelector("#btnStartAgent");
  const actionReviewCardEl = container.querySelector("#actionReviewCard");
  const elevatedModalEl = container.querySelector("#elevatedConfirmModal");
  const elevatedModalTargetEl = container.querySelector("#elevatedModalTarget");
  const btnElevatedCancel = container.querySelector("#btnElevatedCancel");
  const btnElevatedConfirm = container.querySelector("#btnElevatedConfirm");

  let agentState = null;
  let agentBusyAction = null;

  function applyDomainSafetyUI(tab) {
    const check = isRestrictedFinancialUrl(tab?.url);
    const blocked = Boolean(check.restricted);

    if (safetyBannerEl) {
      safetyBannerEl.style.display = blocked ? "flex" : "none";
    }
    if (safetyBannerTextEl) {
      safetyBannerTextEl.textContent = blocked ? check.reason : "";
    }

    if (btnScan) btnScan.disabled = blocked;
    if (btnFind) btnFind.disabled = blocked;
    if (btnStartAgent) btnStartAgent.disabled = blocked;
    if (findInput) findInput.disabled = blocked;
    if (agentGoalInput) agentGoalInput.disabled = blocked;

    return check;
  }

  async function refreshActiveTabSafety() {
    try {
      const tab = await getSidePanelActiveTab();
      if (!isDisposed) {
        applyDomainSafetyUI(tab);
      }
    } catch {
      // Ignore tab query errors
    }
  }

  function setStatus(message, kind = "info") {
    if (!statusEl) return;
    if (!message) {
      statusEl.style.display = "none";
      statusEl.textContent = "";
      statusEl.className = "actions-status";
      return;
    }
    statusEl.style.display = "block";
    statusEl.className = `actions-status actions-status-${kind}`;
    statusEl.textContent = message;
  }

  function renderElementsList() {
    if (!listEl || !lastScan) return;
    listEl.innerHTML = "";

    const query = filterQuery.trim().toLowerCase();
    const filtered = (lastScan.elements || []).filter((el) => {
      if (!query) return true;
      const hay = `#${el.id} ${el.id} ${el.tag} ${el.kind} ${el.label}`.toLowerCase();
      return hay.includes(query);
    });

    if (filtered.length === 0) {
      const noMatch = document.createElement("div");
      noMatch.className = "actions-no-match";
      noMatch.textContent = query
        ? `No elements match "${filterQuery.trim()}".`
        : "No visible interactive elements were found on this page.";
      listEl.appendChild(noMatch);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of filtered) {
      const row = document.createElement("div");
      row.className = "actions-element-row actions-element-row-interactive";
      if (highlightedElementId != null && String(highlightedElementId) === String(item.id)) {
        row.classList.add("is-highlighted");
      }
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.title = `Scroll to and highlight badge #${item.id}`;
      row.addEventListener("click", () => handleHighlightElement(item.id));
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleHighlightElement(item.id);
        }
      });

      const idBadge = document.createElement("span");
      idBadge.className = "actions-id-badge";
      idBadge.textContent = `#${item.id}`;

      const body = document.createElement("div");
      body.className = "actions-element-body";

      const labelEl = document.createElement("div");
      labelEl.className = "actions-element-label";
      labelEl.textContent = item.label || item.tag;

      const metaEl = document.createElement("div");
      metaEl.className = "actions-element-meta";
      const metaParts = [
        item.kind && item.kind !== item.tag ? `<${item.tag}> · ${item.kind}` : `<${item.tag}>`,
        `${item.rect?.width || 0}×${item.rect?.height || 0}px`
      ];
      if (item.inShadowDom) metaParts.push("Shadow DOM");
      if (item.isCustomDropdown) metaParts.push("Custom Dropdown");
      if (Array.isArray(item.options) && item.options.length > 0) {
        metaParts.push(`${item.options.length} options`);
      }
      metaEl.textContent = metaParts.join(" · ");

      body.appendChild(labelEl);
      body.appendChild(metaEl);

      if (Array.isArray(item.options) && item.options.length > 0) {
        const optsEl = document.createElement("div");
        optsEl.className = "actions-element-options";
        optsEl.textContent = `Options: ${item.options.slice(0, 5).join(", ")}${
          item.options.length > 5 ? "…" : ""
        }`;
        body.appendChild(optsEl);
      }

      row.appendChild(idBadge);
      row.appendChild(body);
      fragment.appendChild(row);
    }

    listEl.appendChild(fragment);
  }

  function renderScanResult(payload) {
    lastScan = payload;
    emptyState.style.display = "none";
    summaryCard.style.display = "block";
    listSection.style.display = "block";
    btnClear.disabled = false;

    statDetected.textContent = String(payload.count ?? 0);
    statFiltered.textContent = String(payload.filteredCount ?? 0);
    statTotal.textContent = String(payload.totalCandidates ?? 0);

    const timeText = payload.scannedAt
      ? new Date(payload.scannedAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit"
        })
      : "";

    const shadowNote = payload.hasOpenShadowDom ? " · Shadow DOM traversed" : "";
    const sensitiveNote =
      payload.blockedSensitiveCount > 0
        ? ` · ${payload.blockedSensitiveCount} sensitive field${payload.blockedSensitiveCount === 1 ? "" : "s"} blocked${
            payload.hasOtpChallenge ? " (OTP/2FA)" : ""
          }`
        : "";
    metaLine.textContent = `${payload.title || "Active page"}${timeText ? ` · ${timeText}` : ""}${shadowNote}${sensitiveNote}`;

    lastActionMap = buildActionMapPayload(payload);
    if (mapCard) {
      mapCard.style.display = "flex";
    }
    if (mapMetrics) {
      const parts = [
        `${lastActionMap.includedCount} items`,
        `~${lastActionMap.estimatedTokens} tokens`
      ];
      if (lastActionMap.savingsPct > 0) {
        parts.push(`${lastActionMap.savingsPct}% smaller`);
      }
      mapMetrics.textContent = parts.join(" · ");
    }
    if (mapTruncated) {
      if (lastActionMap.truncated) {
        mapTruncated.style.display = "block";
        mapTruncated.textContent = `Capped at ${lastActionMap.includedCount} of ${lastActionMap.totalScanned} elements to stay within context budget.`;
      } else {
        mapTruncated.style.display = "none";
        mapTruncated.textContent = "";
      }
    }
    if (mapCode) {
      mapCode.textContent = lastActionMap.prettyJson;
    }
    if (mapPreview && btnToggleMap) {
      mapPreview.style.display = isActionMapExpanded ? "block" : "none";
      btnToggleMap.textContent = isActionMapExpanded ? "Hide JSON" : "Show JSON";
    }

    renderElementsList();
  }

  async function handleScan() {
    btnScan.disabled = true;
    const span = btnScan.querySelector("span");
    const prevLabel = span ? span.textContent : "";
    if (span) span.textContent = "Scanning...";
    setStatus("Scanning active tab for interactive elements...", "info");

    try {
      const tab = await getSidePanelActiveTab();
      if (!tab?.id) {
        throw new Error("No active browser tab found.");
      }
      if (isRestrictedPageUrl(tab.url)) {
        throw new Error(
          "Sahayak is inactive on internal browser system pages and the Chrome Web Store."
        );
      }
      const safetyCheck = applyDomainSafetyUI(tab);
      if (safetyCheck.restricted) {
        throw new Error(safetyCheck.reason);
      }

      lastTabId = tab.id;
      const payload = await requestScan(tab.id, {
        includeOverlays: Boolean(chkIncludeOverlays?.checked)
      });

      if (isDisposed) return;

      highlightedElementId = null;
      let badgeNote = "";
      if (chkShowBadges?.checked && payload.count > 0) {
        const badgeResult = await requestRenderBadges(tab.id);
        if (isDisposed) return;
        badgeNote = ` · ${badgeResult.renderedCount} badges shown`;
      } else {
        await requestClearBadges(tab.id, false);
      }

      renderScanResult(payload);
      const sensitiveStatus =
        payload.blockedSensitiveCount > 0
          ? ` (${payload.blockedSensitiveCount} sensitive field${payload.blockedSensitiveCount === 1 ? "" : "s"} excluded by Safety Guard)`
          : "";
      setStatus(
        `Tagged ${payload.count} interactive element${payload.count === 1 ? "" : "s"} (${payload.filteredCount} filtered)${badgeNote}${sensitiveStatus}. Click a row to pulse its badge.`,
        "success"
      );
    } catch (err) {
      if (isDisposed) return;
      setStatus(err.message || "Element scan failed.", "error");
    } finally {
      if (!isDisposed) {
        btnScan.disabled = false;
        if (span) span.textContent = prevLabel || "Scan Elements";
        refreshActiveTabSafety();
      }
    }
  }

  async function handleHighlightElement(elementId) {
    try {
      const tab = lastTabId ? { id: lastTabId } : await getSidePanelActiveTab();
      if (!tab?.id) return;

      if (chkShowBadges && !chkShowBadges.checked) {
        chkShowBadges.checked = true;
      }

      const res = await requestHighlightBadge(tab.id, elementId);
      if (isDisposed) return;

      if (res.success) {
        highlightedElementId = elementId;
        renderElementsList();
        setStatus(`Highlighted element #${elementId} on the active page.`, "info");
      } else {
        setStatus(`Element #${elementId} is no longer on the page. Run Scan again.`, "error");
      }
    } catch (err) {
      if (isDisposed) return;
      setStatus(err.message || "Could not highlight element badge.", "error");
    }
  }

  async function handleToggleBadges() {
    if (!lastScan || !lastTabId) return;
    try {
      if (chkShowBadges?.checked) {
        const result = await requestRenderBadges(lastTabId);
        if (!isDisposed) {
          setStatus(`Displayed ${result.renderedCount} numbered badges on the page.`, "info");
        }
      } else {
        await requestClearBadges(lastTabId, false);
        highlightedElementId = null;
        if (!isDisposed) {
          renderElementsList();
          setStatus("Hid numbered badges (element IDs remain tagged).", "info");
        }
      }
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Failed to toggle badges.", "error");
      }
    }
  }

  function renderFindResult(result) {
    if (!findResultEl) return;
    if (!result) {
      findResultEl.style.display = "none";
      findResultEl.innerHTML = "";
      findResultEl.className = "actions-find-result";
      return;
    }

    findResultEl.style.display = "flex";
    findResultEl.innerHTML = "";

    if (result.found) {
      findResultEl.className = "actions-find-result actions-find-result-found";

      const topRow = document.createElement("div");
      topRow.className = "actions-find-result-top";

      const idPill = document.createElement("span");
      idPill.className = "actions-id-badge";
      idPill.textContent = `#${result.elementId}`;

      const titleEl = document.createElement("span");
      titleEl.className = "actions-find-result-label";
      titleEl.textContent =
        result.element?.label ||
        (result.element?.tag ? `<${result.element.tag}>` : `Element #${result.elementId}`);

      const pulseBtn = document.createElement("button");
      pulseBtn.type = "button";
      pulseBtn.className = "btn btn-secondary btn-sm";
      pulseBtn.textContent = "Pulse";
      pulseBtn.addEventListener("click", () => handleHighlightElement(result.elementId));

      topRow.appendChild(idPill);
      topRow.appendChild(titleEl);
      topRow.appendChild(pulseBtn);

      const reasonEl = document.createElement("div");
      reasonEl.className = "actions-find-result-reason";
      reasonEl.textContent = result.reason;

      const metaEl = document.createElement("div");
      metaEl.className = "actions-find-result-meta";
      const metaParts = [
        result.confidence ? `Confidence: ${result.confidence}` : null,
        result.fallbackUsed ? "Groq fallback" : result.provider ? `via ${result.provider}` : null,
        "Zero clicks fired"
      ].filter(Boolean);
      metaEl.textContent = metaParts.join(" · ");

      findResultEl.appendChild(topRow);
      findResultEl.appendChild(reasonEl);
      findResultEl.appendChild(metaEl);
    } else {
      findResultEl.className = "actions-find-result actions-find-result-miss";
      const reasonEl = document.createElement("div");
      reasonEl.className = "actions-find-result-reason";
      reasonEl.textContent = result.reason || "No matching interactive element found.";
      findResultEl.appendChild(reasonEl);
    }
  }

  async function handleFindSubmit(event) {
    event.preventDefault();
    const query = findInput?.value?.trim() || "";
    if (!query) {
      setStatus("Enter a description of the element you want to find.", "error");
      findInput?.focus();
      return;
    }

    btnFind.disabled = true;
    const prevBtnText = btnFind.textContent;
    btnFind.textContent = "Finding...";
    setStatus(`Searching page elements for "${query}"...`, "info");

    try {
      const tab = await getSidePanelActiveTab();
      if (!tab?.id) {
        throw new Error("No active browser tab found.");
      }
      if (isRestrictedPageUrl(tab.url)) {
        throw new Error(
          "Sahayak is inactive on internal browser system pages and the Chrome Web Store."
        );
      }
      const safetyCheck = applyDomainSafetyUI(tab);
      if (safetyCheck.restricted) {
        throw new Error(safetyCheck.reason);
      }

      const tabChanged = lastTabId !== tab.id;
      lastTabId = tab.id;

      const result = await requestFindElement({
        tabId: tab.id,
        query,
        scanPayload: tabChanged ? null : lastScan,
        actionMap: tabChanged ? null : lastActionMap,
        includeOverlays: Boolean(chkIncludeOverlays?.checked)
      });

      if (isDisposed) return;

      if (result.scanPayload && (tabChanged || !lastScan)) {
        renderScanResult(result.scanPayload);
      }

      if (result.found) {
        if (chkShowBadges && !chkShowBadges.checked) {
          chkShowBadges.checked = true;
        }
        highlightedElementId = result.elementId;
        renderElementsList();

        const highlightedRow = listEl?.querySelector(".actions-element-row.is-highlighted");
        highlightedRow?.scrollIntoView({ behavior: "smooth", block: "nearest" });

        renderFindResult(result);
        setStatus(
          `Found #${result.elementId} — scrolled into view and pulsing red (no click fired).`,
          "success"
        );
      } else {
        highlightedElementId = null;
        renderElementsList();
        renderFindResult(result);
        setStatus("No matching element found on this page.", "info");
      }
    } catch (err) {
      if (isDisposed) return;
      renderFindResult(null);
      setStatus(err.message || "Could not locate element.", "error");
    } finally {
      if (!isDisposed) {
        btnFind.disabled = false;
        btnFind.textContent = prevBtnText || "Find";
      }
    }
  }

  function syncActionCard(nextState, busy = agentBusyAction) {
    agentState = nextState;
    agentBusyAction = busy;
    renderActionCard(actionReviewCardEl, agentState, {
      busyAction: agentBusyAction,
      onApprove: handleApproveStep,
      onSkip: handleSkipStep,
      onStop: handleStopAgent,
      onPulseElement: handleHighlightElement
    });
  }

  async function handleStartAgent(event) {
    event.preventDefault();
    const goal = agentGoalInput?.value?.trim() || "";
    if (!goal) {
      setStatus("Enter a task goal for the step-by-step agent.", "error");
      agentGoalInput?.focus();
      return;
    }

    btnStartAgent.disabled = true;
    const prevText = btnStartAgent.textContent;
    btnStartAgent.textContent = "Starting…";
    setStatus(`Planning Step 1 for "${goal}" (zero actions executed yet)…`, "info");

    try {
      const tab = await getSidePanelActiveTab();
      if (!tab?.id) throw new Error("No active browser tab found.");
      if (isRestrictedPageUrl(tab.url)) {
        throw new Error(
          "Sahayak is inactive on internal browser system pages and the Chrome Web Store."
        );
      }
      const safetyCheck = applyDomainSafetyUI(tab);
      if (safetyCheck.restricted) {
        throw new Error(safetyCheck.reason);
      }

      lastTabId = tab.id;
      const nextState = await sendAgentMessage({
        type: "AGENT_START_TASK",
        tabId: tab.id,
        goal,
        includeOverlays: Boolean(chkIncludeOverlays?.checked)
      });
      if (isDisposed) return;

      syncActionCard(nextState, null);
      if (nextState?.proposedAction?.element_id != null) {
        highlightedElementId = nextState.proposedAction.element_id;
        renderElementsList();
      }
      setStatus(
        `Step ${nextState?.stepNumber || 1} proposed. Review and click Approve, Skip, or Stop.`,
        "info"
      );
    } catch (err) {
      if (isDisposed) return;
      setStatus(err.message || "Failed to start agent task.", "error");
    } finally {
      if (!isDisposed) {
        btnStartAgent.disabled = false;
        btnStartAgent.textContent = prevText || "Start";
      }
    }
  }

  function showElevatedConfirmModal(step, riskInfo) {
    return new Promise((resolve) => {
      if (!elevatedModalEl || !btnElevatedCancel || !btnElevatedConfirm) {
        resolve(true);
        return;
      }

      if (elevatedModalTargetEl) {
        const targetLabel = riskInfo?.label || `Element #${step?.element_id}`;
        elevatedModalTargetEl.textContent = `Target: Click #${step?.element_id} ("${targetLabel}") — matched "${riskInfo?.matchedKeyword || "high-risk"}"`;
      }

      elevatedModalEl.style.display = "flex";
      btnElevatedCancel.focus();

      function cleanup(result) {
        elevatedModalEl.style.display = "none";
        btnElevatedCancel.removeEventListener("click", onCancel);
        btnElevatedConfirm.removeEventListener("click", onConfirm);
        elevatedModalEl.removeEventListener("click", onBackdrop);
        resolve(result);
      }

      function onCancel() {
        cleanup(false);
      }

      function onConfirm() {
        cleanup(true);
      }

      function onBackdrop(e) {
        if (e.target === elevatedModalEl) {
          cleanup(false);
        }
      }

      btnElevatedCancel.addEventListener("click", onCancel);
      btnElevatedConfirm.addEventListener("click", onConfirm);
      elevatedModalEl.addEventListener("click", onBackdrop);
    });
  }

  async function handleApproveStep() {
    if (!agentState) return;

    const riskInfo = inspectHighRiskAction(agentState.proposedAction);
    if (riskInfo.isHighRisk) {
      const confirmed = await showElevatedConfirmModal(agentState.proposedAction, riskInfo);
      if (!confirmed || isDisposed) {
        setStatus("High-risk action cancelled. Review, skip, or stop the task.", "info");
        return;
      }
    }

    syncActionCard(agentState, "approve");
    setStatus("Executing approved step…", "info");

    try {
      const nextState = await sendAgentMessage({ type: "AGENT_APPROVE_STEP" });
      if (isDisposed) return;

      syncActionCard(nextState, null);
      if (nextState?.status === "completed") {
        highlightedElementId = null;
        setStatus("Agent task completed!", "success");
      } else if (nextState?.proposedAction?.element_id != null) {
        highlightedElementId = nextState.proposedAction.element_id;
        renderElementsList();
        setStatus(
          `Step ${nextState.stepNumber} proposed. Review and click Approve, Skip, or Stop.`,
          "info"
        );
      }
    } catch (err) {
      if (isDisposed) return;
      syncActionCard(agentState, null);
      setStatus(err.message || "Failed to execute approved step.", "error");
    }
  }

  async function handleSkipStep() {
    if (!agentState) return;
    syncActionCard(agentState, "skip");
    setStatus("Skipping step and requesting alternative…", "info");

    try {
      const nextState = await sendAgentMessage({ type: "AGENT_SKIP_STEP" });
      if (isDisposed) return;

      syncActionCard(nextState, null);
      if (nextState?.proposedAction?.element_id != null) {
        highlightedElementId = nextState.proposedAction.element_id;
        renderElementsList();
      }
      setStatus(
        `Step ${nextState?.stepNumber || ""} proposed after skip. Review and approve when ready.`,
        "info"
      );
    } catch (err) {
      if (isDisposed) return;
      syncActionCard(agentState, null);
      setStatus(err.message || "Failed to skip step.", "error");
    }
  }

  async function handleStopAgent() {
    syncActionCard(agentState, "stop");
    try {
      const nextState = await sendAgentMessage({ type: "AGENT_STOP_TASK" });
      if (isDisposed) return;

      highlightedElementId = null;
      renderElementsList();
      syncActionCard(nextState, null);
      setStatus("Agent task stopped and all page badges cleared.", "info");
    } catch (err) {
      if (isDisposed) return;
      syncActionCard(agentState, null);
      setStatus(err.message || "Failed to stop agent task.", "error");
    }
  }

  function handleAgentRuntimeMessage(message) {
    if (isDisposed || !message?.state) return;
    if (
      message.type === "PROPOSED_ACTION_READY" ||
      message.type === "AGENT_STATE_UPDATED" ||
      message.type === "AGENT_TASK_STOPPED"
    ) {
      syncActionCard(message.state, null);
    }
  }

  async function handleClear() {
    btnClear.disabled = true;
    try {
      const tab = lastTabId ? { id: lastTabId } : await getSidePanelActiveTab();
      if (tab?.id) {
        await requestClearBadges(tab.id, true);
        await requestClear(tab.id);
      }
      if (isDisposed) return;

      lastScan = null;
      lastActionMap = null;
      highlightedElementId = null;
      isActionMapExpanded = false;
      summaryCard.style.display = "none";
      if (mapCard) mapCard.style.display = "none";
      if (mapPreview) mapPreview.style.display = "none";
      if (mapCode) mapCode.textContent = "";
      if (btnToggleMap) btnToggleMap.textContent = "Show JSON";
      listSection.style.display = "none";
      emptyState.style.display = "block";
      filterQuery = "";
      if (filterInput) filterInput.value = "";
      if (findInput) findInput.value = "";
      renderFindResult(null);
      setStatus("Cleared all numbered badges and element ID tags.", "info");
    } catch (err) {
      if (isDisposed) return;
      setStatus(err.message || "Failed to clear badges and element IDs.", "error");
    }
  }

  function handleToggleActionMap() {
    isActionMapExpanded = !isActionMapExpanded;
    if (mapPreview) {
      mapPreview.style.display = isActionMapExpanded ? "block" : "none";
    }
    if (btnToggleMap) {
      btnToggleMap.textContent = isActionMapExpanded ? "Hide JSON" : "Show JSON";
    }
  }

  async function handleCopyActionMap() {
    if (!lastActionMap?.json || !btnCopyMap) return;
    const prevText = btnCopyMap.textContent;
    try {
      await navigator.clipboard.writeText(lastActionMap.json);
      btnCopyMap.textContent = "Copied!";
      setStatus(`Copied compact Action Map (${lastActionMap.includedCount} elements, ~${lastActionMap.estimatedTokens} tokens).`, "success");
    } catch {
      btnCopyMap.textContent = "Failed";
      setStatus("Could not copy Action Map to clipboard.", "error");
    }
    window.setTimeout(() => {
      if (!isDisposed && btnCopyMap) {
        btnCopyMap.textContent = prevText || "Copy";
      }
    }, 1500);
  }

  function handleFilterInput(event) {
    filterQuery = event.target?.value || "";
    renderElementsList();
  }

  function handleTabActivated() {
    refreshActiveTabSafety();
  }

  function handleTabUpdated(_tabId, changeInfo) {
    if (changeInfo.url || changeInfo.status === "complete") {
      refreshActiveTabSafety();
    }
  }

  btnScan?.addEventListener("click", handleScan);
  btnClear?.addEventListener("click", handleClear);
  btnToggleMap?.addEventListener("click", handleToggleActionMap);
  btnCopyMap?.addEventListener("click", handleCopyActionMap);
  chkShowBadges?.addEventListener("change", handleToggleBadges);
  filterInput?.addEventListener("input", handleFilterInput);
  findForm?.addEventListener("submit", handleFindSubmit);
  agentForm?.addEventListener("submit", handleStartAgent);
  chrome.runtime.onMessage.addListener(handleAgentRuntimeMessage);
  chrome.tabs?.onActivated?.addListener(handleTabActivated);
  chrome.tabs?.onUpdated?.addListener(handleTabUpdated);

  refreshActiveTabSafety();

  // Restore any active or awaiting-approval task from chrome.storage.session (Task 3.8)
  if (pendingSkill) {
    (async () => {
      try {
        const userProfile = await getProfileForPrompts();
        const goal = interpolateSkillTemplate(pendingSkill.promptTemplate, {
          userProfile: userProfile || ""
        });
        if (!isDisposed && agentGoalInput) {
          agentGoalInput.value = goal;
          await handleStartAgent(new Event("submit"));
        }
      } catch (err) {
        if (!isDisposed) {
          setStatus(err.message || "Failed to start skill in Agent.", "error");
        }
      }
    })();
  } else {
    sendAgentMessage({ type: "AGENT_GET_STATE" })
      .then((savedState) => {
        if (!isDisposed && savedState) {
          if (savedState.goal && agentGoalInput && !agentGoalInput.value) {
            agentGoalInput.value = savedState.goal;
          }
          if (savedState.tabId) {
            lastTabId = savedState.tabId;
          }
          syncActionCard(savedState, null);
        }
      })
      .catch(() => {
        // Ignore if no saved session state
      });
  }

  return () => {
    isDisposed = true;
    btnScan?.removeEventListener("click", handleScan);
    btnClear?.removeEventListener("click", handleClear);
    btnToggleMap?.removeEventListener("click", handleToggleActionMap);
    btnCopyMap?.removeEventListener("click", handleCopyActionMap);
    chkShowBadges?.removeEventListener("change", handleToggleBadges);
    filterInput?.removeEventListener("input", handleFilterInput);
    findForm?.removeEventListener("submit", handleFindSubmit);
    agentForm?.removeEventListener("submit", handleStartAgent);
    chrome.runtime.onMessage.removeListener(handleAgentRuntimeMessage);
    chrome.tabs?.onActivated?.removeListener(handleTabActivated);
    chrome.tabs?.onUpdated?.removeListener(handleTabUpdated);
  };
}
