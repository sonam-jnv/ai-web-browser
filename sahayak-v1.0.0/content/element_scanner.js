// content/element_scanner.js — Interactive DOM Element Scanner & Heuristic Filter (Phase 3 / Task 3.1)
// Walks the DOM (including open Shadow DOM per EC-601), filters hidden/tiny/overlay elements,
// tags surviving elements with data-sahayak-id="1..N", and extracts priority-ordered labels.

(function () {
  if (window.__sahayakElementScannerLoaded) {
    return;
  }
  window.__sahayakElementScannerLoaded = true;

  const SAHAYAK_ID_ATTR = "data-sahayak-id";
  const MIN_DIMENSION_PX = 6;
  const MIN_OPACITY = 0.1;
  const MAX_LABEL_LENGTH = 120;
  const MAX_SELECT_OPTIONS = 25;

  const INTERACTIVE_SELECTORS = [
    "button",
    "a[href]",
    'input:not([type="hidden"])',
    "select",
    "textarea",
    '[role="button"]',
    '[role="link"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="combobox"]',
    '[tabindex]:not([tabindex="-1"])'
  ].join(",");

  const COOKIE_OVERLAY_REGEX = /\b(cookie|cookies|gdpr|consent|privacy policy|accept all|manage preferences)\b/i;

  /**
   * Recursively query matching elements across the document and any open Shadow DOM roots (EC-601).
   * Closed shadow roots are unreachable by browser design and safely skipped.
   * @param {string} selector
   * @param {Document|ShadowRoot} [root]
   * @returns {Element[]}
   */
  function queryAllDeep(selector, root = document) {
    const results = [];
    const seen = new Set();

    function collect(currentRoot) {
      if (!currentRoot || typeof currentRoot.querySelectorAll !== "function") return;

      let matched = [];
      try {
        matched = Array.from(currentRoot.querySelectorAll(selector));
      } catch {
        return;
      }

      for (const node of matched) {
        if (!seen.has(node)) {
          seen.add(node);
          results.push(node);
        }
      }

      try {
        const walker = document.createTreeWalker(currentRoot, NodeFilter.SHOW_ELEMENT);
        while (walker.nextNode()) {
          const el = walker.currentNode;
          if (el.shadowRoot) {
            collect(el.shadowRoot);
          }
        }
      } catch {
        // Ignore unexpected DOM traversal errors in exotic nodes
      }
    }

    collect(root);
    return results;
  }

  /**
   * Remove all existing data-sahayak-id attributes from the document and open shadow roots.
   * @returns {number} Count of cleared attributes
   */
  function clearScannedElementIds() {
    const tagged = queryAllDeep(`[${SAHAYAK_ID_ATTR}]`);
    for (const el of tagged) {
      el.removeAttribute(SAHAYAK_ID_ATTR);
    }
    return tagged.length;
  }

  /**
   * Collapse whitespace and cap label length cleanly.
   * @param {string} raw
   * @returns {string}
   */
  function normalizeLabel(raw) {
    if (!raw) return "";
    const cleaned = String(raw).replace(/\s+/g, " ").trim();
    if (!cleaned) return "";
    return cleaned.length > MAX_LABEL_LENGTH
      ? `${cleaned.slice(0, MAX_LABEL_LENGTH - 1).trim()}…`
      : cleaned;
  }

  /**
   * Extract a readable label from an SVG icon inside an icon-only button (EC-803).
   * @param {Element} el
   * @returns {string}
   */
  function extractSvgHint(el) {
    const svg = el.querySelector?.("svg");
    if (!svg) return "";

    const svgTitle = svg.querySelector("title")?.textContent;
    if (svgTitle) return normalizeLabel(svgTitle);

    const svgAria = svg.getAttribute("aria-label");
    if (svgAria) return normalizeLabel(svgAria);

    const classStr =
      typeof svg.className === "string"
        ? svg.className
        : svg.className?.baseVal || "";
    const iconHint = [classStr, svg.getAttribute("data-icon") || "", svg.id || ""]
      .join(" ")
      .trim();

    if (iconHint) {
      const match = iconHint.match(
        /\b(trash|delete|remove|bin|close|search|menu|edit|save|download|upload|send|copy|share|settings|gear|plus|add|minus|submit|check|arrow|chevron|next|prev|back|login|logout|sign-in|sign-out)\b/i
      );
      if (match) return match[1].toLowerCase();
    }

    return "";
  }

  /**
   * Resolve associated <label for="id"> or wrapping <label> text as a fallback for form fields.
   * @param {Element} el
   * @returns {string}
   */
  function extractAssociatedLabel(el) {
    if (el.id) {
      try {
        const root = el.getRootNode?.() || document;
        const explicit = root.querySelector?.(`label[for="${CSS.escape(el.id)}"]`);
        if (explicit) {
          const text = normalizeLabel(explicit.innerText || explicit.textContent);
          if (text) return text;
        }
      } catch {
        // Fallback silently if CSS.escape or querySelector fails
      }
    }

    const parentLabel = el.closest?.("label");
    if (parentLabel) {
      const text = normalizeLabel(parentLabel.innerText || parentLabel.textContent);
      if (text) return text;
    }

    return "";
  }

  /**
   * Extract label in priority order defined by Task 3.1:
   * aria-label -> innerText -> placeholder -> name -> title
   * (with associated <label> and SVG icon metadata fallbacks for accessibility / EC-803).
   * @param {Element} el
   * @returns {string}
   */
  function extractElementLabel(el) {
    const ariaLabel = normalizeLabel(el.getAttribute("aria-label"));
    if (ariaLabel) return ariaLabel;

    const tag = el.tagName.toLowerCase();
    const innerText =
      tag === "select" ? "" : normalizeLabel(el.innerText || el.value && (tag === "input" && (el.type === "button" || el.type === "submit" || el.type === "reset") ? el.value : ""));
    if (innerText) return innerText;

    const placeholder = normalizeLabel(el.getAttribute("placeholder"));
    if (placeholder) return placeholder;

    const name = normalizeLabel(el.getAttribute("name"));
    if (name) return name;

    const title = normalizeLabel(el.getAttribute("title"));
    if (title) return title;

    const associatedLabel = extractAssociatedLabel(el);
    if (associatedLabel) return associatedLabel;

    const svgHint = extractSvgHint(el);
    if (svgHint) return svgHint;

    return "";
  }

  /**
   * Detect whether an element is inside a fixed/sticky cookie or GDPR consent overlay (EC-204).
   * @param {Element} el
   * @returns {boolean}
   */
  function isInsideCookieOverlay(el) {
    let curr = el;
    let depth = 0;

    while (curr && curr !== document.body && depth < 12) {
      const style = window.getComputedStyle(curr);
      const zIndex = parseInt(style.zIndex, 10);
      const isFloatingOverlay =
        (style.position === "fixed" || style.position === "sticky") &&
        Number.isFinite(zIndex) &&
        zIndex >= 999;

      if (isFloatingOverlay) {
        const meta = `${curr.id || ""} ${curr.className || ""} ${curr.getAttribute("aria-label") || ""}`;
        const snippet = (curr.innerText || "").slice(0, 400);
        if (COOKIE_OVERLAY_REGEX.test(meta) || COOKIE_OVERLAY_REGEX.test(snippet)) {
          return true;
        }
      }

      curr = curr.parentElement;
      depth += 1;
    }

    return false;
  }

  /**
   * Visibility & interactability heuristic filter.
   * @param {Element} el
   * @param {{ includeOverlays?: boolean }} options
   * @returns {{ keep: boolean, reason?: string, rect?: DOMRect }}
   */
  function evaluateElement(el, options = {}) {
    if (!el || !(el instanceof Element)) {
      return { keep: false, reason: "invalid" };
    }

    if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
      return { keep: false, reason: "disabled" };
    }

    if (el.closest?.("[inert]")) {
      return { keep: false, reason: "inert" };
    }

    if (el.getAttribute("aria-hidden") === "true") {
      return { keep: false, reason: "aria-hidden" };
    }

    let style;
    try {
      style = window.getComputedStyle(el);
    } catch {
      return { keep: false, reason: "no-style" };
    }

    if (style.display === "none") {
      return { keep: false, reason: "display-none" };
    }

    if (style.visibility === "hidden" || style.visibility === "collapse") {
      return { keep: false, reason: "visibility-hidden" };
    }

    const opacity = parseFloat(style.opacity);
    if (Number.isFinite(opacity) && opacity < MIN_OPACITY) {
      return { keep: false, reason: "low-opacity" };
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < MIN_DIMENSION_PX || rect.height < MIN_DIMENSION_PX) {
      return { keep: false, reason: "too-small" };
    }

    // Avoid redundant container-level tabindex wrappers when an explicit input/button sits inside?
    // Keep non-negative tabindex elements only if they aren't the document root/body.
    const tag = el.tagName.toLowerCase();
    if (tag === "html" || tag === "body") {
      return { keep: false, reason: "root" };
    }

    if (!options.includeOverlays && isInsideCookieOverlay(el)) {
      return { keep: false, reason: "cookie-overlay" };
    }

    const safety = window.__sahayakSafetyGuard?.inspectElementSafety?.(el);
    if (safety?.blocked) {
      return {
        keep: false,
        reason: "sensitive",
        safetyReason: safety.reason || "sensitive"
      };
    }

    return { keep: true, rect };
  }

  /**
   * Scan the active document for visible, interactive elements and assign sequential data-sahayak-id tags.
   * @param {{ includeOverlays?: boolean }} [options]
   * @returns {Object} Scan payload containing element metadata and filter stats
   */
  function scanInteractiveElements(options = {}) {
    clearScannedElementIds();

    const pageSafety = window.__sahayakSafetyGuard?.inspectPageSafety?.(window.location.href);
    if (pageSafety?.restricted) {
      return {
        url: window.location.href,
        title: document.title || "Untitled Page",
        scannedAt: Date.now(),
        blocked: true,
        blockReason: pageSafety.reason,
        matchedRule: pageSafety.matchedRule,
        totalCandidates: 0,
        count: 0,
        filteredCount: 0,
        filteredCounts: { sensitive: 0 },
        blockedSensitiveCount: 0,
        hasOtpChallenge: false,
        hasOpenShadowDom: false,
        elements: []
      };
    }

    const candidates = queryAllDeep(INTERACTIVE_SELECTORS);
    const elements = [];
    const filteredCounts = {
      disabled: 0,
      inert: 0,
      "aria-hidden": 0,
      "display-none": 0,
      "visibility-hidden": 0,
      "low-opacity": 0,
      "too-small": 0,
      "cookie-overlay": 0,
      sensitive: 0,
      other: 0
    };

    let nextId = 1;
    let hasOpenShadowDom = false;
    let hasOtpChallenge = false;

    for (const el of candidates) {
      if (el.getRootNode?.() instanceof ShadowRoot) {
        hasOpenShadowDom = true;
      }

      const evaluation = evaluateElement(el, options);
      if (!evaluation.keep) {
        const key = Object.prototype.hasOwnProperty.call(filteredCounts, evaluation.reason)
          ? evaluation.reason
          : "other";
        filteredCounts[key] += 1;
        if (evaluation.safetyReason === "otp-group") {
          hasOtpChallenge = true;
        }
        continue;
      }

      const id = nextId++;
      el.setAttribute(SAHAYAK_ID_ATTR, String(id));

      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role") || null;
      const inputType = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : null;
      const kind = inputType || role || (tag === "a" ? "link" : tag);
      const label = extractElementLabel(el);
      const rect = evaluation.rect;

      const entry = {
        id,
        tag,
        kind,
        label: label || `${tag}${inputType ? ` (${inputType})` : ""}`,
        hasExplicitLabel: Boolean(label),
        inShadowDom: el.getRootNode?.() instanceof ShadowRoot,
        rect: {
          x: Math.round(rect.left + window.scrollX),
          y: Math.round(rect.top + window.scrollY),
          top: Math.round(rect.top),
          left: Math.round(rect.left),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        }
      };

      if (tag === "a") {
        const href = el.getAttribute("href");
        if (href) entry.href = href.slice(0, 180);
      }

      if (tag === "select") {
        const optionList = Array.from(el.options || [])
          .slice(0, MAX_SELECT_OPTIONS)
          .map((opt) => normalizeLabel(opt.text || opt.value))
          .filter(Boolean);
        if (optionList.length > 0) {
          entry.options = optionList;
        }
      }

      if (role === "combobox" || el.getAttribute("aria-haspopup") === "listbox") {
        entry.isCustomDropdown = true;
      }

      elements.push(entry);
    }

    return {
      url: window.location.href,
      title: document.title || "Untitled Page",
      scannedAt: Date.now(),
      totalCandidates: candidates.length,
      count: elements.length,
      filteredCount: candidates.length - elements.length,
      filteredCounts,
      blockedSensitiveCount: filteredCounts.sensitive,
      hasOtpChallenge,
      hasOpenShadowDom,
      elements
    };
  }

  window.__sahayakScanElements = scanInteractiveElements;
  window.__sahayakClearElementIds = clearScannedElementIds;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === "SCAN_INTERACTIVE_ELEMENTS") {
      try {
        const result = scanInteractiveElements(message.options || {});
        sendResponse({
          type: "SCAN_ELEMENTS_RESPONSE",
          success: true,
          payload: result,
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      } catch (err) {
        sendResponse({
          type: "SCAN_ELEMENTS_RESPONSE",
          success: false,
          error: err.message || "Failed to scan interactive elements.",
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      }
      return false;
    }

    if (message.type === "CLEAR_ELEMENT_IDS") {
      try {
        const clearedCount = clearScannedElementIds();
        sendResponse({
          type: "CLEAR_ELEMENT_IDS_RESPONSE",
          success: true,
          clearedCount,
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      } catch (err) {
        sendResponse({
          type: "CLEAR_ELEMENT_IDS_RESPONSE",
          success: false,
          error: err.message || "Failed to clear scanned element IDs.",
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      }
      return false;
    }

    return false;
  });

  console.log("[Sahayak] Element Scanner initialized on:", window.location.hostname);
})();
