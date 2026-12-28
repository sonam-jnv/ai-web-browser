// sidepanel/components/audit_view.js — Chronological Audit Trail Viewer (Phase 4 / Task 4.5)
// Displays all agent actions and user decisions from chrome.storage.local ("sahayak_audit_log")
// with search/decision filtering, CSV export, Clear Log, and live storage change updates.

import {
  AUDIT_LOG_KEY,
  MAX_AUDIT_ENTRIES,
  clearAuditLog,
  exportAuditLogCsv,
  loadAuditLog
} from "../../services/audit_storage.js";

function formatTimestamp(ts) {
  try {
    const d = new Date(ts);
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  } catch {
    return String(ts || "");
  }
}

function getHostnameLabel(url) {
  if (!url) return "Unknown page";
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

function decisionBadgeClass(decision) {
  switch (String(decision || "").toUpperCase()) {
    case "APPROVED":
      return "audit-decision-approved";
    case "SKIPPED":
      return "audit-decision-skipped";
    case "STOPPED":
      return "audit-decision-stopped";
    case "FAILED":
      return "audit-decision-failed";
    default:
      return "audit-decision-approved";
  }
}

/**
 * Mount the Audit Log view inside `container`.
 * @param {HTMLElement} container
 * @returns {Promise<() => void>} Teardown callback
 */
export async function initAuditView(container) {
  let isDisposed = false;
  let allEntries = [];
  let searchQuery = "";
  let decisionFilter = "ALL";
  let newestFirst = true;
  let confirmClearArmed = false;
  let confirmClearTimer = null;

  container.innerHTML = `
    <div class="audit-view">
      <div class="card audit-header-card">
        <div class="audit-header-top">
          <div>
            <h2>Action Audit Log</h2>
            <p class="audit-subtitle">Chronological record of agent steps and your decisions (max ${MAX_AUDIT_ENTRIES}, 30-day retention).</p>
          </div>
          <span class="audit-count-pill" id="auditCountPill">0 / ${MAX_AUDIT_ENTRIES}</span>
        </div>

        <div class="audit-toolbar-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btnExportAuditCsv" disabled>
            Export Audit CSV
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="btnToggleAuditOrder">
            Newest First
          </button>
          <button type="button" class="btn btn-danger-outline btn-sm" id="btnClearAuditLog" disabled>
            Clear Log
          </button>
        </div>

        <div class="audit-filters">
          <input
            type="search"
            id="auditSearchInput"
            class="audit-search-input"
            placeholder="Filter by URL, element, value, or reason..."
            aria-label="Filter audit log"
          >
          <select id="auditDecisionFilter" class="audit-decision-select" aria-label="Filter by decision">
            <option value="ALL">All Decisions</option>
            <option value="APPROVED">APPROVED</option>
            <option value="SKIPPED">SKIPPED</option>
            <option value="STOPPED">STOPPED</option>
            <option value="FAILED">FAILED</option>
          </select>
        </div>
      </div>

      <div id="auditStatus" class="audit-status" style="display: none;"></div>
      <div id="auditList" class="audit-list"></div>
      <div id="auditEmptyState" class="card audit-empty" style="display: none;">
        <p>No agent actions recorded yet. Run a task in the <strong>Actions</strong> tab to populate the audit trail.</p>
      </div>
    </div>
  `;

  const countPill = container.querySelector("#auditCountPill");
  const btnExportCsv = container.querySelector("#btnExportAuditCsv");
  const btnToggleOrder = container.querySelector("#btnToggleAuditOrder");
  const btnClear = container.querySelector("#btnClearAuditLog");
  const searchInput = container.querySelector("#auditSearchInput");
  const decisionSelect = container.querySelector("#auditDecisionFilter");
  const statusEl = container.querySelector("#auditStatus");
  const listEl = container.querySelector("#auditList");
  const emptyEl = container.querySelector("#auditEmptyState");

  function setStatus(message, kind = "info") {
    if (!statusEl) return;
    if (!message) {
      statusEl.style.display = "none";
      statusEl.textContent = "";
      statusEl.className = "audit-status";
      return;
    }
    statusEl.style.display = "block";
    statusEl.className = `audit-status audit-status-${kind}`;
    statusEl.textContent = message;
  }

  function getFilteredEntries() {
    const query = searchQuery.trim().toLowerCase();
    const filtered = allEntries.filter((entry) => {
      if (decisionFilter !== "ALL" && entry.userDecision !== decisionFilter) {
        return false;
      }
      if (!query) return true;
      const hay = `${entry.url} ${entry.action} ${entry.elementLabel} ${entry.value || ""} ${entry.reason} ${entry.userDecision}`.toLowerCase();
      return hay.includes(query);
    });

    return newestFirst ? [...filtered].reverse() : filtered;
  }

  function renderEntries() {
    if (!listEl || !emptyEl) return;

    if (countPill) {
      countPill.textContent = `${allEntries.length} / ${MAX_AUDIT_ENTRIES}`;
    }
    if (btnExportCsv) {
      btnExportCsv.disabled = allEntries.length === 0;
    }
    if (btnClear) {
      btnClear.disabled = allEntries.length === 0;
    }

    listEl.innerHTML = "";
    const entries = getFilteredEntries();

    if (allEntries.length === 0) {
      emptyEl.style.display = "block";
      return;
    }
    emptyEl.style.display = "none";

    if (entries.length === 0) {
      const noMatch = document.createElement("div");
      noMatch.className = "card audit-no-match";
      noMatch.textContent = "No audit log entries match the current filter.";
      listEl.appendChild(noMatch);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const entry of entries) {
      const item = document.createElement("div");
      item.className = "card audit-entry-card";

      const top = document.createElement("div");
      top.className = "audit-entry-top";

      const stepAction = document.createElement("div");
      stepAction.className = "audit-entry-step-action";

      const stepBadge = document.createElement("span");
      stepBadge.className = "audit-step-badge";
      stepBadge.textContent = `Step ${entry.step}`;

      const actionTag = document.createElement("span");
      actionTag.className = "audit-action-tag";
      actionTag.textContent = entry.action.toUpperCase();

      const elementEl = document.createElement("span");
      elementEl.className = "audit-element-label";
      elementEl.textContent = entry.elementLabel || "Page";

      stepAction.appendChild(stepBadge);
      stepAction.appendChild(actionTag);
      stepAction.appendChild(elementEl);

      const decisionBadge = document.createElement("span");
      decisionBadge.className = `audit-decision-badge ${decisionBadgeClass(entry.userDecision)}`;
      decisionBadge.textContent = entry.userDecision;

      top.appendChild(stepAction);
      top.appendChild(decisionBadge);
      item.appendChild(top);

      if (entry.value != null && entry.value !== "") {
        const valueRow = document.createElement("div");
        valueRow.className = "audit-entry-value";
        const valLabel = document.createElement("span");
        valLabel.className = "audit-field-label";
        valLabel.textContent = "Value: ";
        const valCode = document.createElement("code");
        valCode.className = "audit-value-code";
        valCode.textContent = entry.value;
        valueRow.appendChild(valLabel);
        valueRow.appendChild(valCode);
        item.appendChild(valueRow);
      }

      if (entry.reason) {
        const reasonEl = document.createElement("div");
        reasonEl.className = "audit-entry-reason";
        reasonEl.textContent = entry.reason;
        item.appendChild(reasonEl);
      }

      const meta = document.createElement("div");
      meta.className = "audit-entry-meta";

      const timeEl = document.createElement("span");
      timeEl.textContent = formatTimestamp(entry.timestamp);

      const urlEl = document.createElement("span");
      urlEl.className = "audit-entry-url";
      urlEl.title = entry.url || "";
      urlEl.textContent = getHostnameLabel(entry.url);

      meta.appendChild(timeEl);
      meta.appendChild(urlEl);
      item.appendChild(meta);

      fragment.appendChild(item);
    }

    listEl.appendChild(fragment);
  }

  async function refresh() {
    try {
      const entries = await loadAuditLog();
      if (isDisposed) return;
      allEntries = entries;
      renderEntries();
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Failed to load audit log.", "error");
      }
    }
  }

  function handleExportCsv() {
    const entries = getFilteredEntries();
    if (!entries.length) return;

    const csv = exportAuditLogCsv(entries);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `sahayak-audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setStatus(`Exported ${entries.length} audit event${entries.length === 1 ? "" : "s"} to CSV.`, "success");
  }

  function handleToggleOrder() {
    newestFirst = !newestFirst;
    if (btnToggleOrder) {
      btnToggleOrder.textContent = newestFirst ? "Newest First" : "Oldest First";
    }
    renderEntries();
  }

  async function handleClearClick() {
    if (!confirmClearArmed) {
      confirmClearArmed = true;
      if (btnClear) btnClear.textContent = "Confirm Clear?";
      confirmClearTimer = window.setTimeout(() => {
        confirmClearArmed = false;
        if (!isDisposed && btnClear) {
          btnClear.textContent = "Clear Log";
        }
      }, 3000);
      return;
    }

    if (confirmClearTimer) {
      clearTimeout(confirmClearTimer);
      confirmClearTimer = null;
    }
    confirmClearArmed = false;
    if (btnClear) btnClear.textContent = "Clear Log";

    try {
      await clearAuditLog();
      if (isDisposed) return;
      allEntries = [];
      renderEntries();
      setStatus("Audit log cleared.", "info");
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Failed to clear audit log.", "error");
      }
    }
  }

  function handleSearchInput(event) {
    searchQuery = event.target?.value || "";
    renderEntries();
  }

  function handleDecisionChange(event) {
    decisionFilter = event.target?.value || "ALL";
    renderEntries();
  }

  function handleStorageChanged(changes, areaName) {
    if (areaName === "local" && changes[AUDIT_LOG_KEY] && !isDisposed) {
      allEntries = Array.isArray(changes[AUDIT_LOG_KEY].newValue)
        ? changes[AUDIT_LOG_KEY].newValue
        : [];
      renderEntries();
    }
  }

  btnExportCsv?.addEventListener("click", handleExportCsv);
  btnToggleOrder?.addEventListener("click", handleToggleOrder);
  btnClear?.addEventListener("click", handleClearClick);
  searchInput?.addEventListener("input", handleSearchInput);
  decisionSelect?.addEventListener("change", handleDecisionChange);
  chrome.storage?.onChanged?.addListener(handleStorageChanged);

  await refresh();

  return () => {
    isDisposed = true;
    if (confirmClearTimer) {
      clearTimeout(confirmClearTimer);
    }
    btnExportCsv?.removeEventListener("click", handleExportCsv);
    btnToggleOrder?.removeEventListener("click", handleToggleOrder);
    btnClear?.removeEventListener("click", handleClearClick);
    searchInput?.removeEventListener("input", handleSearchInput);
    decisionSelect?.removeEventListener("change", handleDecisionChange);
    chrome.storage?.onChanged?.removeListener(handleStorageChanged);
  };
}
