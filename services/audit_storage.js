// services/audit_storage.js — Chronological Audit Trail Storage (Phase 4 / Task 4.5)
// Stores agent actions and user decisions in chrome.storage.local under "sahayak_audit_log"
// with a 200-entry FIFO ring buffer and 30-day automatic pruning (EC-901).

export const AUDIT_LOG_KEY = "sahayak_audit_log";
export const MAX_AUDIT_ENTRIES = 200;
export const AUDIT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Normalize an audit log entry to the canonical schema.
 * @param {Object} raw
 * @returns {Object}
 */
export function normalizeAuditEntry(raw) {
  const timestamp =
    typeof raw?.timestamp === "number" && Number.isFinite(raw.timestamp)
      ? raw.timestamp
      : Date.now();

  return {
    id:
      typeof raw?.id === "string" && raw.id
        ? raw.id
        : `audit_${timestamp}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp,
    url: typeof raw?.url === "string" ? raw.url.slice(0, 500) : "",
    step: Number.isFinite(Number(raw?.step)) ? Number(raw.step) : 1,
    action: typeof raw?.action === "string" ? raw.action.toLowerCase() : "unknown",
    elementLabel:
      typeof raw?.elementLabel === "string" && raw.elementLabel.trim()
        ? raw.elementLabel.trim().slice(0, 160)
        : "Page",
    value: raw?.value != null ? String(raw.value).slice(0, 300) : null,
    reason: typeof raw?.reason === "string" ? raw.reason.trim().slice(0, 400) : "",
    userDecision:
      typeof raw?.userDecision === "string" && raw.userDecision.trim()
        ? raw.userDecision.trim().toUpperCase()
        : "APPROVED"
  };
}

/**
 * Prune entries older than 30 days and cap to the most recent MAX_AUDIT_ENTRIES (FIFO).
 * @param {Array<Object>} entries
 * @param {number} [now]
 * @returns {Array<Object>}
 */
export function trimAuditEntries(entries, now = Date.now()) {
  if (!Array.isArray(entries)) return [];
  const cutoff = now - AUDIT_RETENTION_MS;
  const fresh = entries
    .map(normalizeAuditEntry)
    .filter((entry) => entry.timestamp >= cutoff)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (fresh.length > MAX_AUDIT_ENTRIES) {
    return fresh.slice(fresh.length - MAX_AUDIT_ENTRIES);
  }
  return fresh;
}

/**
 * Persist audit entries with quota-safe fallback (EC-901).
 * @param {Array<Object>} entries
 * @returns {Promise<Array<Object>>}
 */
async function saveAuditEntries(entries) {
  let trimmed = trimAuditEntries(entries);
  try {
    await chrome.storage.local.set({ [AUDIT_LOG_KEY]: trimmed });
    return trimmed;
  } catch (err) {
    if (String(err?.message || "").toLowerCase().includes("quota")) {
      trimmed = trimmed.slice(Math.max(0, trimmed.length - Math.floor(MAX_AUDIT_ENTRIES / 2)));
      await chrome.storage.local.set({ [AUDIT_LOG_KEY]: trimmed });
      return trimmed;
    }
    throw err;
  }
}

/**
 * Load all valid (non-expired) audit log entries in chronological order.
 * @returns {Promise<Array<Object>>}
 */
export async function loadAuditLog() {
  const data = await chrome.storage.local.get(AUDIT_LOG_KEY);
  const raw = Array.isArray(data?.[AUDIT_LOG_KEY]) ? data[AUDIT_LOG_KEY] : [];
  const trimmed = trimAuditEntries(raw);
  if (trimmed.length !== raw.length) {
    await chrome.storage.local.set({ [AUDIT_LOG_KEY]: trimmed }).catch(() => {});
  }
  return trimmed;
}

/**
 * Append a new entry to the chronological audit log.
 * @param {Object} entry
 * @returns {Promise<Array<Object>>}
 */
export async function appendAuditEntry(entry) {
  const existing = await loadAuditLog();
  const normalized = normalizeAuditEntry(entry);
  return saveAuditEntries([...existing, normalized]);
}

/**
 * Prune expired (>30 days) entries on extension startup.
 * @returns {Promise<number>} Number of remaining entries
 */
export async function pruneExpiredAuditEntries() {
  const entries = await loadAuditLog();
  return entries.length;
}

/**
 * Clear all audit log entries from chrome.storage.local.
 * @returns {Promise<void>}
 */
export async function clearAuditLog() {
  await chrome.storage.local.remove(AUDIT_LOG_KEY);
}

/**
 * Escape a single CSV cell per RFC 4180.
 * @param {unknown} value
 * @returns {string}
 */
function escapeCsvCell(value) {
  const str = value == null ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serialize audit log entries into a CSV string for download.
 * @param {Array<Object>} entries
 * @returns {string}
 */
export function exportAuditLogCsv(entries) {
  const headers = [
    "Timestamp",
    "ISO Date",
    "URL",
    "Step",
    "Action",
    "Element Label",
    "Value",
    "Reason",
    "User Decision"
  ];

  const rows = (Array.isArray(entries) ? entries : []).map((entry) => [
    entry.timestamp,
    new Date(entry.timestamp).toISOString(),
    entry.url || "",
    entry.step,
    entry.action,
    entry.elementLabel || "",
    entry.value ?? "",
    entry.reason || "",
    entry.userDecision || ""
  ]);

  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\r\n");
}
