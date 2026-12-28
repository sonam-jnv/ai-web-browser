// services/action_map_serializer.js — Compact JSON Action Map Serializer (Phase 3 / Task 3.3)
// Transforms verbose element_scanner.js output into a lightweight, token-efficient JSON payload
// ready for Task 3.4 ("Find It for Me") and Task 3.5 (Agent Loop Orchestrator).

const DEFAULT_MAX_ELEMENTS = 150;
const DEFAULT_MAX_LABEL_LENGTH = 80;
const DEFAULT_MAX_OPTIONS = 15;
const DEFAULT_MAX_CHARS = 12000;

/**
 * Normalize and truncate a label string cleanly.
 * @param {string} raw
 * @param {number} maxLen
 * @returns {string}
 */
function compactLabel(raw, maxLen) {
  if (!raw) return "";
  const cleaned = String(raw).replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.length > maxLen
    ? `${cleaned.slice(0, maxLen - 1).trim()}…`
    : cleaned;
}

/**
 * Determine whether `kind` adds information beyond `tag`.
 * Matches Task 3.3 spec: omit redundant kind on <select>, <button>, <textarea>, and plain <a>.
 * @param {string} tag
 * @param {string|null|undefined} kind
 * @returns {boolean}
 */
function shouldIncludeKind(tag, kind) {
  if (!kind) return false;
  const normalizedKind = String(kind).toLowerCase();
  if (normalizedKind === tag) return false;
  if (tag === "a" && normalizedKind === "link") return false;
  return true;
}

/**
 * Serialize a single scanned element entry into a minimal Action Map object.
 * @param {Object} entry
 * @param {{ maxLabelLength?: number, maxOptions?: number }} [options]
 * @returns {Object|null}
 */
export function serializeElementEntry(entry, options = {}) {
  if (!entry || entry.id == null || !entry.tag) return null;

  const maxLabelLength = options.maxLabelLength ?? DEFAULT_MAX_LABEL_LENGTH;
  const maxOptions = options.maxOptions ?? DEFAULT_MAX_OPTIONS;

  const id = Number(entry.id);
  const tag = String(entry.tag).toLowerCase();
  const compact = { id: Number.isFinite(id) ? id : entry.id, tag };

  if (shouldIncludeKind(tag, entry.kind)) {
    compact.kind = String(entry.kind).toLowerCase();
  }

  const label = compactLabel(entry.label, maxLabelLength);
  if (label) {
    compact.label = label;
  }

  if (tag === "select" && Array.isArray(entry.options) && entry.options.length > 0) {
    const opts = entry.options
      .slice(0, maxOptions)
      .map((opt) => compactLabel(opt, 40))
      .filter(Boolean);
    if (opts.length > 0) {
      compact.options = opts;
    }
  }

  if (entry.isCustomDropdown) {
    compact.isCustomDropdown = true;
  }

  return compact;
}

/**
 * Serialize scanned elements (array or full scanner payload) into a compact Action Map array,
 * enforcing element-count and character-budget caps to protect free-tier token quotas.
 * @param {Object|Array<Object>} input
 * @param {{
 *   maxElements?: number,
 *   maxLabelLength?: number,
 *   maxOptions?: number,
 *   maxChars?: number
 * }} [options]
 * @returns {Array<Object>}
 */
export function serializeActionMap(input, options = {}) {
  const source = Array.isArray(input) ? input : input?.elements;
  if (!Array.isArray(source) || source.length === 0) {
    return [];
  }

  const maxElements = options.maxElements ?? DEFAULT_MAX_ELEMENTS;
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;

  const entries = [];
  let charBudget = 2; // Account for "[" and "]"

  for (const raw of source) {
    if (entries.length >= maxElements) break;

    const item = serializeElementEntry(raw, options);
    if (!item) continue;

    const itemJson = JSON.stringify(item);
    const commaCost = entries.length > 0 ? 1 : 0;
    if (charBudget + commaCost + itemJson.length > maxChars) {
      break;
    }

    entries.push(item);
    charBudget += commaCost + itemJson.length;
  }

  return entries;
}

/**
 * Build a complete compact Action Map payload with serialized strings and token/size metrics.
 * @param {Object|Array<Object>} input
 * @param {{
 *   maxElements?: number,
 *   maxLabelLength?: number,
 *   maxOptions?: number,
 *   maxChars?: number
 * }} [options]
 * @returns {{
 *   entries: Array<Object>,
 *   json: string,
 *   prettyJson: string,
 *   totalScanned: number,
 *   includedCount: number,
 *   truncated: boolean,
 *   estimatedTokens: number,
 *   rawBytes: number,
 *   compactBytes: number,
 *   savingsPct: number
 * }}
 */
export function buildActionMapPayload(input, options = {}) {
  const source = Array.isArray(input) ? input : Array.isArray(input?.elements) ? input.elements : [];
  const entries = serializeActionMap(source, options);

  const json = JSON.stringify(entries);
  const prettyJson = JSON.stringify(entries, null, 2);
  const rawBytes = JSON.stringify(source).length;
  const compactBytes = json.length;
  const estimatedTokens = entries.length === 0 ? 0 : Math.ceil(compactBytes / 4);
  const savingsPct =
    rawBytes > 0 ? Math.max(0, Math.round(((rawBytes - compactBytes) / rawBytes) * 100)) : 0;

  return {
    entries,
    json,
    prettyJson,
    totalScanned: source.length,
    includedCount: entries.length,
    truncated: entries.length < source.length,
    estimatedTokens,
    rawBytes,
    compactBytes,
    savingsPct
  };
}

/**
 * Format the compact Action Map for safe inclusion inside an LLM prompt (EC-401 XML boundary).
 * @param {Object|Array<Object>} input
 * @param {Object} [options]
 * @returns {string}
 */
export function formatActionMapForPrompt(input, options = {}) {
  const payload = buildActionMapPayload(input, options);
  const truncationNote = payload.truncated
    ? `\n[Note: Showing ${payload.includedCount} of ${payload.totalScanned} elements to stay within context budget.]`
    : "";
  return `<action_map_data>\n${payload.json}\n</action_map_data>${truncationNote}`;
}
