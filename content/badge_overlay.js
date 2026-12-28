// content/badge_overlay.js — Numbered Badge Overlay Subsystem (Phase 3 / Task 3.2)
// Renders high-contrast, pointer-events:none numbered badges aligned to [data-sahayak-id] elements.
// Enhancements:
// - Host-page CSS isolation via !important defensive rules & stacking context
// - Scroll/overflow ancestor clipping check so hidden-in-scroll elements hide their badges (EC-603)
// - Lightweight overlap de-cluttering for densely packed buttons/links
// - Pulsing target highlight ring overlay (never mutates target element inline styles)
// - rAF-throttled scroll/resize + MutationObserver layout tracking with clean teardown

(function () {
  if (window.__sahayakBadgeOverlayLoaded) {
    return;
  }
  window.__sahayakBadgeOverlayLoaded = true;

  const SAHAYAK_ID_ATTR = "data-sahayak-id";
  const CONTAINER_ID = "sahayak-badge-overlay-root";
  const BADGE_CLASS = "sahayak-badge";
  const HIGHLIGHT_CLASS = "sahayak-badge-highlight";
  const RING_CLASS = "sahayak-highlight-ring";

  const BADGE_EST_WIDTH = 24;
  const BADGE_EST_HEIGHT = 18;
  const RING_PADDING = 3;

  let badgeEntries = []; // Array<{ id: string, target: Element, badge: HTMLDivElement }>
  let containerEl = null;
  let highlightRingEl = null;
  let mutationObserver = null;
  let rafScheduled = false;
  let listenersAttached = false;
  let highlightedId = null;

  /**
   * Collect all tagged elements across the document and open Shadow DOM roots (EC-601).
   * @returns {Element[]}
   */
  function findTaggedElements() {
    const results = [];
    const seen = new Set();

    function collect(root) {
      if (!root || typeof root.querySelectorAll !== "function") return;

      let matched = [];
      try {
        matched = Array.from(root.querySelectorAll(`[${SAHAYAK_ID_ATTR}]`));
      } catch {
        return;
      }

      for (const el of matched) {
        if (!seen.has(el)) {
          seen.add(el);
          results.push(el);
        }
      }

      try {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (node.shadowRoot) {
            collect(node.shadowRoot);
          }
        }
      } catch {
        // Skip exotic nodes that disallow TreeWalker
      }
    }

    collect(document);
    return results;
  }

  /**
   * Ensure the z-index isolated overlay container is mounted on document.documentElement.
   * @returns {HTMLDivElement}
   */
  function ensureContainer() {
    if (containerEl && containerEl.isConnected) {
      return containerEl;
    }

    const existing = document.getElementById(CONTAINER_ID);
    if (existing) {
      containerEl = existing;
      return containerEl;
    }

    const root = document.createElement("div");
    root.id = CONTAINER_ID;
    root.className = "sahayak-badge-container";
    root.setAttribute("aria-hidden", "true");
    (document.documentElement || document.body).appendChild(root);
    containerEl = root;
    return containerEl;
  }

  /**
   * Ensure the non-intrusive target highlight ring exists inside the overlay container.
   * @returns {HTMLDivElement}
   */
  function ensureHighlightRing() {
    const root = ensureContainer();
    if (highlightRingEl && highlightRingEl.isConnected) {
      return highlightRingEl;
    }
    const ring = document.createElement("div");
    ring.className = RING_CLASS;
    ring.setAttribute("aria-hidden", "true");
    root.appendChild(ring);
    highlightRingEl = ring;
    return ring;
  }

  /**
   * Check whether a rect is visibly inside the viewport and not completely clipped
   * by an overflow-hidden/scroll/auto ancestor container (EC-603).
   * @param {Element} el
   * @param {DOMRect} rect
   * @returns {boolean}
   */
  function isRectClippedByAncestor(el, rect) {
    let parent = el.parentElement;
    let depth = 0;

    while (parent && parent !== document.body && parent !== document.documentElement && depth < 14) {
      let style;
      try {
        style = window.getComputedStyle(parent);
      } catch {
        break;
      }

      const clipsX = style.overflowX === "hidden" || style.overflowX === "scroll" || style.overflowX === "auto" || style.overflowX === "clip";
      const clipsY = style.overflowY === "hidden" || style.overflowY === "scroll" || style.overflowY === "auto" || style.overflowY === "clip";

      if (clipsX || clipsY) {
        const pRect = parent.getBoundingClientRect();
        if (pRect.width > 0 && pRect.height > 0) {
          if (clipsX && (rect.right <= pRect.left + 1 || rect.left >= pRect.right - 1)) {
            return true;
          }
          if (clipsY && (rect.bottom <= pRect.top + 1 || rect.top >= pRect.bottom - 1)) {
            return true;
          }
        }
      }

      parent = parent.parentElement;
      depth += 1;
    }

    return false;
  }

  /**
   * Clamp a badge position so top-left edge stays readable inside the viewport.
   * @param {number} top
   * @param {number} left
   * @returns {{ top: number, left: number }}
   */
  function clampBadgeCoords(top, left) {
    const offsetTop = Math.max(2, top - 8);
    const offsetLeft = Math.max(2, left - 4);
    const maxTop = Math.max(2, window.innerHeight - 20);
    const maxLeft = Math.max(2, window.innerWidth - 28);
    return {
      top: Math.min(offsetTop, maxTop),
      left: Math.min(offsetLeft, maxLeft)
    };
  }

  /**
   * Nudge a badge slightly when it would directly collide with an already-placed badge.
   * @param {{ top: number, left: number }} coords
   * @param {Array<{ top: number, left: number, right: number, bottom: number }>} placed
   * @returns {{ top: number, left: number }}
   */
  function resolveBadgeOverlap(coords, placed) {
    let { top, left } = coords;
    const maxTop = Math.max(2, window.innerHeight - BADGE_EST_HEIGHT - 2);
    const maxLeft = Math.max(2, window.innerWidth - BADGE_EST_WIDTH - 2);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const hit = placed.some((box) => {
        const overlapX = Math.min(left + BADGE_EST_WIDTH, box.right) - Math.max(left, box.left);
        const overlapY = Math.min(top + BADGE_EST_HEIGHT, box.bottom) - Math.max(top, box.top);
        return overlapX > 10 && overlapY > 8;
      });
      if (!hit) break;

      if (left + BADGE_EST_WIDTH + 6 <= maxLeft) {
        left += BADGE_EST_WIDTH - 2;
      } else {
        top = Math.min(maxTop, top + BADGE_EST_HEIGHT + 2);
      }
    }

    return { top, left };
  }

  /**
   * Position the pulsing highlight ring around a target element.
   * @param {Element|null} target
   * @param {DOMRect|null} rect
   */
  function updateHighlightRing(target, rect) {
    if (!highlightRingEl) return;
    if (!target || !rect) {
      highlightRingEl.style.display = "none";
      return;
    }

    const top = Math.max(0, rect.top - RING_PADDING);
    const left = Math.max(0, rect.left - RING_PADDING);
    const width = Math.max(0, rect.width + RING_PADDING * 2);
    const height = Math.max(0, rect.height + RING_PADDING * 2);

    highlightRingEl.style.display = "block";
    highlightRingEl.style.top = `${Math.round(top)}px`;
    highlightRingEl.style.left = `${Math.round(left)}px`;
    highlightRingEl.style.width = `${Math.round(width)}px`;
    highlightRingEl.style.height = `${Math.round(height)}px`;
  }

  /**
   * Recompute viewport coordinates for every active badge (EC-603).
   * Removes orphaned badges whose target elements were unmounted by SPAs.
   */
  function updateBadgePositions() {
    rafScheduled = false;
    if (!badgeEntries.length) {
      updateHighlightRing(null, null);
      return;
    }

    const surviving = [];
    const placedBoxes = [];
    let highlightedTarget = null;
    let highlightedRect = null;

    for (const entry of badgeEntries) {
      const { id, target, badge } = entry;
      if (!target || !target.isConnected) {
        badge.remove();
        continue;
      }

      const rect = target.getBoundingClientRect();
      const isOffscreen =
        rect.width < 1 ||
        rect.height < 1 ||
        rect.bottom < 0 ||
        rect.top > window.innerHeight ||
        rect.right < 0 ||
        rect.left > window.innerWidth;

      if (isOffscreen || isRectClippedByAncestor(target, rect)) {
        badge.style.display = "none";
      } else {
        const base = clampBadgeCoords(rect.top, rect.left);
        const coords =
          highlightedId && String(highlightedId) === id
            ? base
            : resolveBadgeOverlap(base, placedBoxes);

        badge.style.display = "block";
        badge.style.top = `${Math.round(coords.top)}px`;
        badge.style.left = `${Math.round(coords.left)}px`;

        const w = Math.max(BADGE_EST_WIDTH, badge.offsetWidth || BADGE_EST_WIDTH);
        placedBoxes.push({
          left: coords.left,
          top: coords.top,
          right: coords.left + w,
          bottom: coords.top + BADGE_EST_HEIGHT
        });

        if (highlightedId && String(highlightedId) === id) {
          highlightedTarget = target;
          highlightedRect = rect;
        }
      }

      surviving.push(entry);
    }

    badgeEntries = surviving;
    updateHighlightRing(highlightedTarget, highlightedRect);
  }

  function schedulePositionUpdate() {
    if (rafScheduled) return;
    rafScheduled = true;
    window.requestAnimationFrame(updateBadgePositions);
  }

  function attachListeners() {
    if (listenersAttached) return;
    window.addEventListener("scroll", schedulePositionUpdate, { capture: true, passive: true });
    window.addEventListener("resize", schedulePositionUpdate, { passive: true });

    if (typeof MutationObserver === "function" && document.body) {
      mutationObserver = new MutationObserver((mutations) => {
        // Ignore mutations that happen solely inside our own overlay container
        const relevant = mutations.some((m) => {
          if (containerEl && (m.target === containerEl || containerEl.contains(m.target))) {
            return false;
          }
          return true;
        });
        if (relevant) {
          schedulePositionUpdate();
        }
      });
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style", "class", "hidden", "open"]
      });
    }

    listenersAttached = true;
  }

  function detachListeners() {
    if (!listenersAttached) return;
    window.removeEventListener("scroll", schedulePositionUpdate, { capture: true });
    window.removeEventListener("resize", schedulePositionUpdate);
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
    listenersAttached = false;
  }

  /**
   * Remove all rendered badges, highlight ring, listeners (and optionally data-sahayak-id attributes).
   * @param {{ clearIds?: boolean }} [options]
   * @returns {number} Number of badges removed
   */
  function clearAllBadges(options = { clearIds: true }) {
    const removedCount = badgeEntries.length;
    detachListeners();
    highlightedId = null;

    for (const entry of badgeEntries) {
      entry.badge.remove();
    }
    badgeEntries = [];

    if (highlightRingEl) {
      highlightRingEl.remove();
      highlightRingEl = null;
    }

    if (containerEl) {
      containerEl.remove();
      containerEl = null;
    }

    const orphanRoot = document.getElementById(CONTAINER_ID);
    if (orphanRoot) orphanRoot.remove();

    if (options.clearIds !== false) {
      if (typeof window.__sahayakClearElementIds === "function") {
        window.__sahayakClearElementIds();
      } else {
        const tagged = findTaggedElements();
        for (const el of tagged) {
          el.removeAttribute(SAHAYAK_ID_ATTR);
        }
      }
    }

    return removedCount;
  }

  /**
   * Render high-contrast numbered badges over every currently tagged [data-sahayak-id] element.
   * @returns {{ renderedCount: number }}
   */
  function renderBadges() {
    clearAllBadges({ clearIds: false });

    const targets = findTaggedElements();
    if (!targets.length) {
      return { renderedCount: 0 };
    }

    const root = ensureContainer();
    ensureHighlightRing();
    const fragment = document.createDocumentFragment();

    for (const target of targets) {
      const id = target.getAttribute(SAHAYAK_ID_ATTR);
      if (!id) continue;

      const badge = document.createElement("div");
      badge.className = BADGE_CLASS;
      badge.setAttribute("data-target-id", id);
      badge.textContent = id;

      if (highlightedId && String(highlightedId) === String(id)) {
        badge.classList.add(HIGHLIGHT_CLASS);
      }

      fragment.appendChild(badge);
      badgeEntries.push({ id: String(id), target, badge });
    }

    root.appendChild(fragment);
    attachListeners();
    updateBadgePositions();

    return { renderedCount: badgeEntries.length };
  }

  /**
   * Scroll a tagged element into view, pulse its badge red, and frame it with a highlight ring.
   * @param {number|string} elementId
   * @returns {{ success: boolean, elementId: string }}
   */
  function highlightBadge(elementId) {
    const idStr = String(elementId);
    highlightedId = idStr;

    // Auto-render badges if elements are tagged but overlay isn't currently mounted
    if (!badgeEntries.length) {
      renderBadges();
    } else {
      ensureHighlightRing();
    }

    let matchedEntry = null;
    for (const entry of badgeEntries) {
      const isMatch = entry.id === idStr;
      entry.badge.classList.toggle(HIGHLIGHT_CLASS, isMatch);
      if (isMatch) {
        matchedEntry = entry;
      }
    }

    if (!matchedEntry || !matchedEntry.target || !matchedEntry.target.isConnected) {
      updateHighlightRing(null, null);
      return { success: false, elementId: idStr };
    }

    try {
      matchedEntry.target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    } catch {
      matchedEntry.target.scrollIntoView(true);
    }

    // Recalculate badge and highlight ring coordinates immediately and after smooth scroll settles
    schedulePositionUpdate();
    window.setTimeout(schedulePositionUpdate, 250);
    window.setTimeout(schedulePositionUpdate, 550);

    return { success: true, elementId: idStr };
  }

  window.__sahayakRenderBadges = renderBadges;
  window.__sahayakHighlightBadge = highlightBadge;
  window.__sahayakClearAllBadges = clearAllBadges;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === "RENDER_BADGES") {
      try {
        const result = renderBadges();
        sendResponse({
          type: "RENDER_BADGES_RESPONSE",
          success: true,
          ...result,
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      } catch (err) {
        sendResponse({
          type: "RENDER_BADGES_RESPONSE",
          success: false,
          error: err.message || "Failed to render numbered badges.",
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      }
      return false;
    }

    if (message.type === "HIGHLIGHT_BADGE") {
      try {
        const result = highlightBadge(message.elementId);
        sendResponse({
          type: "HIGHLIGHT_BADGE_RESPONSE",
          ...result,
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      } catch (err) {
        sendResponse({
          type: "HIGHLIGHT_BADGE_RESPONSE",
          success: false,
          error: err.message || "Failed to highlight badge.",
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      }
      return false;
    }

    if (message.type === "CLEAR_BADGES") {
      try {
        const removedCount = clearAllBadges({
          clearIds: message.clearIds !== false
        });
        sendResponse({
          type: "CLEAR_BADGES_RESPONSE",
          success: true,
          removedCount,
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      } catch (err) {
        sendResponse({
          type: "CLEAR_BADGES_RESPONSE",
          success: false,
          error: err.message || "Failed to clear badges.",
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      }
      return false;
    }

    return false;
  });

  console.log("[Sahayak] Badge Overlay initialized on:", window.location.hostname);
})();
