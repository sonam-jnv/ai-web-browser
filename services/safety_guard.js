// services/safety_guard.js — Deterministic Code-Level Safety Rails (Phase 4 / Task 4.3)
// Enforces domain/URL blocking for banking, payment, and checkout portals (EC-801)
// in ES module contexts (background service worker and side panel).

export const RESTRICTED_DOMAIN_PATTERNS = [
  /\b(bank|netbanking|banking|payment|paytm|razorpay|stripe|paypal|billdesk|upi|checkout|onlinesbi|hdfcbank|icicibank|axisbank|kotakbank|phonepe|cashfree|ccavenue)\b/i
];

export const RESTRICTED_PATH_PATTERNS = [
  /\b(checkout|payment|netbanking|upi-pay|pay-now)\b/i
];

/**
 * Inspect a URL for restricted financial, banking, payment, or checkout domains/paths (EC-801).
 * Uses the standard WHATWG URL parser so Punycode/IDN hostnames are normalized to ASCII.
 * @param {string} [url]
 * @returns {{ restricted: boolean, reason: string, matchedRule: string|null, hostname: string }}
 */
export function isRestrictedFinancialUrl(url) {
  if (!url || typeof url !== "string") {
    return { restricted: false, reason: "", matchedRule: null, hostname: "" };
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { restricted: false, reason: "", matchedRule: null, hostname: "" };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "http:" && protocol !== "https:") {
    return { restricted: false, reason: "", matchedRule: null, hostname: parsed.hostname || "" };
  }

  const hostname = (parsed.hostname || "").toLowerCase();
  const pathname = (parsed.pathname || "").toLowerCase();

  for (const regex of RESTRICTED_DOMAIN_PATTERNS) {
    const match = hostname.match(regex);
    if (match) {
      return {
        restricted: true,
        reason: `Sahayak Safety Guard blocked this page because the domain "${hostname}" matches restricted financial/payment rule "${match[0]}".`,
        matchedRule: match[0],
        hostname
      };
    }
  }

  for (const regex of RESTRICTED_PATH_PATTERNS) {
    const match = pathname.match(regex);
    if (match) {
      return {
        restricted: true,
        reason: `Sahayak Safety Guard blocked this page because the path "${pathname}" matches restricted payment/checkout rule "${match[0]}".`,
        matchedRule: match[0],
        hostname
      };
    }
  }

  return { restricted: false, reason: "", matchedRule: null, hostname };
}

/**
 * Boolean helper for quick restricted-domain checks.
 * @param {string} [url]
 * @returns {boolean}
 */
export function isPageRestricted(url) {
  return isRestrictedFinancialUrl(url).restricted;
}

export const HIGH_RISK_ACTION_REGEX = /submit|pay|buy|delete|transfer|order/i;

/**
 * Determine whether a proposed agent step is a consequential / irreversible click action
 * (e.g., Submit, Pay, Buy, Delete, Transfer, Order) requiring elevated confirmation (Task 4.4).
 * @param {Object|null} step
 * @returns {{ isHighRisk: boolean, matchedKeyword: string|null, label: string }}
 */
export function inspectHighRiskAction(step) {
  if (!step || String(step.action || "").toLowerCase() !== "click") {
    return { isHighRisk: false, matchedKeyword: null, label: "" };
  }

  const label = String(step.targetElement?.label || "").trim();
  const match = label.match(HIGH_RISK_ACTION_REGEX);
  if (match) {
    return {
      isHighRisk: true,
      matchedKeyword: match[0],
      label
    };
  }

  return { isHighRisk: false, matchedKeyword: null, label };
}
