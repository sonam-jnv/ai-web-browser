// content/safety_guard.js — Deterministic Code-Level Safety Rails (Phase 4 / Task 4.3)
// Client-side, deterministic blocking of restricted financial/banking domains (EC-801),
// password & CSS-disguised password fields (EC-804), sensitive financial/auth inputs,
// and split multi-box OTP/2FA challenges (EC-802).

(function () {
  if (window.__sahayakSafetyGuardLoaded) {
    return;
  }
  window.__sahayakSafetyGuardLoaded = true;

  const RESTRICTED_DOMAIN_PATTERNS = [
    /\b(bank|netbanking|banking|payment|paytm|razorpay|stripe|paypal|billdesk|upi|checkout|onlinesbi|hdfcbank|icicibank|axisbank|kotakbank|phonepe|cashfree|ccavenue)\b/i
  ];

  const RESTRICTED_PATH_PATTERNS = [
    /\b(checkout|payment|netbanking|upi-pay|pay-now)\b/i
  ];

  const SENSITIVE_FIELD_REGEX =
    /\b(otp|cvv|cvc|cardnumber|card[-_ ]?num|credit[-_ ]?card|debit[-_ ]?card|expiry|exp[-_ ]?date|pin|passwd|password|passcode|secret|ssn|social[-_ ]?security|aadhaar|pan[-_ ]?card|routing[-_ ]?number|account[-_ ]?number)\b/i;

  const SENSITIVE_AUTOCOMPLETE = new Set([
    "current-password",
    "new-password",
    "one-time-code",
    "cc-number",
    "cc-csc",
    "cc-exp",
    "cc-exp-month",
    "cc-exp-year"
  ]);

  /**
   * Inspect a URL for restricted financial, banking, payment, or checkout domains/paths (EC-801).
   * @param {string} [url]
   * @returns {{ restricted: boolean, reason: string, matchedRule: string|null, hostname: string }}
   */
  function inspectPageSafety(url = window.location.href) {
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
          reason: `Sahayak Safety Guard blocked "${hostname}" (matches restricted financial/payment rule "${match[0]}").`,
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
          reason: `Sahayak Safety Guard blocked "${pathname}" (matches restricted payment/checkout rule "${match[0]}").`,
          matchedRule: match[0],
          hostname
        };
      }
    }

    return { restricted: false, reason: "", matchedRule: null, hostname };
  }

  /**
   * Boolean helper matching Task 4.3 API.
   * @param {string} [url]
   * @returns {boolean}
   */
  function isPageRestricted(url = window.location.href) {
    return inspectPageSafety(url).restricted;
  }

  /**
   * Detect split 4-to-8 digit OTP / 2FA input boxes (EC-802).
   * @param {Element} element
   * @returns {boolean}
   */
  function isOtpGroupInput(element) {
    if (!element || element.tagName?.toLowerCase() !== "input") return false;
    const type = (element.getAttribute("type") || "text").toLowerCase();
    if (type !== "text" && type !== "tel" && type !== "number" && type !== "password") {
      return false;
    }

    const maxLenAttr = element.getAttribute("maxlength");
    if (maxLenAttr !== "1" && element.maxLength !== 1) {
      return false;
    }

    let container = element.parentElement;
    for (let depth = 0; depth < 2 && container && container !== document.body; depth += 1) {
      const singleCharInputs = Array.from(
        container.querySelectorAll('input[maxlength="1"]')
      ).filter((inp) => !inp.disabled && inp.type !== "hidden");

      if (singleCharInputs.length >= 4) {
        return true;
      }
      container = container.parentElement;
    }

    return false;
  }

  /**
   * Inspect an individual DOM element for password, CSS-masked password (EC-804),
   * sensitive financial/auth attributes, or split OTP groups (EC-802).
   * @param {Element} element
   * @returns {{ blocked: boolean, reason: string|null, detail: string|null }}
   */
  function inspectElementSafety(element) {
    if (!element || !(element instanceof Element)) {
      return { blocked: false, reason: null, detail: null };
    }

    const tag = element.tagName?.toLowerCase();

    // 1. Explicit password input
    if (tag === "input" && (element.type || "").toLowerCase() === "password") {
      return {
        blocked: true,
        reason: "password",
        detail: "Password fields are deterministically blocked from AI interaction."
      };
    }

    // 2. CSS-disguised password field (EC-804)
    try {
      const style = window.getComputedStyle(element);
      const textSecurity = (
        style.getPropertyValue("-webkit-text-security") ||
        style.webkitTextSecurity ||
        ""
      )
        .trim()
        .toLowerCase();
      if (textSecurity && textSecurity !== "none") {
        return {
          blocked: true,
          reason: "css-password",
          detail: "CSS-masked password fields are deterministically blocked."
        };
      }
    } catch {
      // Ignore computed style errors on detached/exotic nodes
    }

    // 3. Sensitive autocomplete tokens
    const autocomplete = (element.getAttribute("autocomplete") || "").trim().toLowerCase();
    if (autocomplete) {
      const tokens = autocomplete.split(/\s+/);
      for (const token of tokens) {
        if (SENSITIVE_AUTOCOMPLETE.has(token)) {
          return {
            blocked: true,
            reason: "sensitive-autocomplete",
            detail: `Sensitive field (autocomplete="${token}") is blocked.`
          };
        }
      }
    }

    // 4. Sensitive identifier / label keywords
    const identifier = [
      element.getAttribute("name") || "",
      element.id || "",
      element.getAttribute("aria-label") || "",
      element.getAttribute("placeholder") || "",
      element.getAttribute("data-testid") || ""
    ]
      .join(" ")
      .toLowerCase();

    const sensitiveMatch = identifier.match(SENSITIVE_FIELD_REGEX);
    if (sensitiveMatch && (tag === "input" || tag === "textarea" || tag === "select")) {
      return {
        blocked: true,
        reason: "sensitive-field",
        detail: `Sensitive field ("${sensitiveMatch[0]}") is deterministically blocked.`
      };
    }

    // 5. Split OTP / 2FA input group (EC-802)
    if (isOtpGroupInput(element)) {
      return {
        blocked: true,
        reason: "otp-group",
        detail: "Authentication challenges (OTP/2FA) are strictly blocked from AI interaction."
      };
    }

    return { blocked: false, reason: null, detail: null };
  }

  /**
   * Boolean helper matching Task 4.3 API.
   * @param {Element} element
   * @returns {boolean}
   */
  function isElementSensitive(element) {
    return inspectElementSafety(element).blocked;
  }

  window.__sahayakSafetyGuard = {
    RESTRICTED_DOMAIN_PATTERNS,
    RESTRICTED_PATH_PATTERNS,
    SENSITIVE_FIELD_REGEX,
    SENSITIVE_AUTOCOMPLETE,
    inspectPageSafety,
    isPageRestricted,
    isOtpGroupInput,
    inspectElementSafety,
    isElementSensitive
  };
})();
