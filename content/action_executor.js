// content/action_executor.js — Trusted Synthetic DOM Event Dispatcher (Phase 3 / Task 3.7)
// Executes approved agent actions (type, click, select, scroll) with React 16+/Vue/Angular
// native value setter bypass (EC-701), masked input keystroke support (EC-702), and open Shadow DOM lookup.

(function () {
  if (window.__sahayakActionExecutorLoaded) {
    return;
  }
  window.__sahayakActionExecutorLoaded = true;

  const SAHAYAK_ID_ATTR = "data-sahayak-id";

  /**
   * Find a tagged element by data-sahayak-id across document and open Shadow DOM roots (EC-601).
   * @param {number|string} elementId
   * @returns {Element|null}
   */
  function findElementBySahayakId(elementId) {
    const idStr = String(elementId);
    const selector = `[${SAHAYAK_ID_ATTR}="${CSS.escape ? CSS.escape(idStr) : idStr}"]`;

    function search(root) {
      if (!root || typeof root.querySelector !== "function") return null;
      const direct = root.querySelector(selector);
      if (direct) return direct;

      try {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (node.shadowRoot) {
            const found = search(node.shadowRoot);
            if (found) return found;
          }
        }
      } catch {
        // Ignore exotic nodes
      }
      return null;
    }

    return search(document);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Set an input/textarea value using the native prototype descriptor so React/Vue/Angular
   * internal value trackers detect the mutation (EC-701).
   * @param {HTMLInputElement|HTMLTextAreaElement} el
   * @param {string} nextValue
   */
  function setNativeValue(el, nextValue) {
    const tag = el.tagName?.toLowerCase();
    const proto =
      tag === "textarea"
        ? window.HTMLTextAreaElement?.prototype
        : tag === "select"
        ? window.HTMLSelectElement?.prototype
        : window.HTMLInputElement?.prototype;

    const nativeSetter = proto
      ? Object.getOwnPropertyDescriptor(proto, "value")?.set
      : null;

    // Reset React's internal value tracker if present so identical/new values always fire onChange
    if (el._valueTracker && typeof el._valueTracker.setValue === "function") {
      try {
        el._valueTracker.setValue("__sahayak_prev__");
      } catch {
        // Ignore read-only tracker errors
      }
    }

    if (nativeSetter) {
      nativeSetter.call(el, nextValue);
    } else {
      el.value = nextValue;
    }
  }

  /**
   * Detect masked phone/date inputs that expect incremental keystrokes (EC-702).
   * @param {Element} el
   * @returns {boolean}
   */
  function isMaskedInput(el) {
    if (!el || el.tagName?.toLowerCase() !== "input") return false;
    const maskAttr = el.getAttribute("data-mask") || el.getAttribute("data-inputmask") || "";
    const placeholder = el.getAttribute("placeholder") || "";
    if (maskAttr) return true;
    return /[_#].*[/\-()]|[/\-()].*[_#]/.test(placeholder);
  }

  /**
   * Dispatch a full click lifecycle for buttons, links, checkboxes, radios, and ARIA controls.
   * @param {Element} el
   */
  function dispatchSyntheticClick(el) {
    const rect = el.getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    const eventOpts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY
    };

    try {
      el.dispatchEvent(new PointerEvent("pointerdown", eventOpts));
    } catch {
      // PointerEvent may not be constructible in some contexts
    }
    el.dispatchEvent(new MouseEvent("mousedown", eventOpts));
    try {
      el.dispatchEvent(new PointerEvent("pointerup", eventOpts));
    } catch {
      // Ignore
    }
    el.dispatchEvent(new MouseEvent("mouseup", eventOpts));

    if (typeof el.click === "function") {
      el.click();
    } else {
      el.dispatchEvent(new MouseEvent("click", eventOpts));
    }
  }

  /**
   * Execute a typing action on an input, textarea, or contenteditable element.
   * @param {Element} el
   * @param {string} value
   */
  async function performType(el, value) {
    const text = String(value ?? "");
    const tag = el.tagName?.toLowerCase();
    const inputType = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : "";

    if (tag === "input" && (inputType === "checkbox" || inputType === "radio")) {
      dispatchSyntheticClick(el);
      return `Toggled ${inputType}`;
    }

    if (el.isContentEditable) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: text }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return `Typed ${text.length} characters into editable area`;
    }

    if (isMaskedInput(el)) {
      setNativeValue(el, "");
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      let accumulated = "";
      for (const ch of text) {
        accumulated += ch;
        el.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true, cancelable: true }));
        setNativeValue(el, accumulated);
        el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: ch }));
        el.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));
        await sleep(18);
      }
      el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      return `Typed masked value (${text.length} chars)`;
    }

    setNativeValue(el, text);
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        composed: true,
        data: text,
        inputType: "insertText"
      })
    );
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));

    return `Typed "${text.slice(0, 40)}${text.length > 40 ? "…" : ""}"`;
  }

  /**
   * Execute a select action on a native <select> or custom combobox/listbox.
   * @param {Element} el
   * @param {string} value
   */
  async function performSelect(el, value) {
    const targetText = String(value ?? "").trim();
    const targetLower = targetText.toLowerCase();
    const tag = el.tagName?.toLowerCase();

    if (tag === "select") {
      const options = Array.from(el.options || []);
      const matched =
        options.find((opt) => opt.value === targetText) ||
        options.find((opt) => opt.value.toLowerCase() === targetLower) ||
        options.find((opt) => opt.text.trim() === targetText) ||
        options.find((opt) => opt.text.trim().toLowerCase() === targetLower) ||
        options.find((opt) => opt.text.trim().toLowerCase().includes(targetLower));

      if (!matched) {
        throw new Error(`Option "${targetText}" not found in <select>.`);
      }

      setNativeValue(el, matched.value);
      matched.selected = true;
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      return `Selected "${matched.text.trim() || matched.value}"`;
    }

    // Custom dropdown / combobox (EC-604)
    dispatchSyntheticClick(el);
    await sleep(180);

    const listOptions = Array.from(
      document.querySelectorAll('[role="option"], [role="menuitem"], li[data-value]')
    );
    const matchedCustom =
      listOptions.find((opt) => (opt.textContent || "").trim().toLowerCase() === targetLower) ||
      listOptions.find((opt) => (opt.textContent || "").trim().toLowerCase().includes(targetLower));

    if (!matchedCustom) {
      throw new Error(`Custom dropdown option "${targetText}" was not found after opening.`);
    }

    dispatchSyntheticClick(matchedCustom);
    return `Selected custom option "${(matchedCustom.textContent || targetText).trim()}"`;
  }

  /**
   * Execute an approved action step in the active page DOM.
   * @param {{ action: string, element_id?: number|string|null, value?: string }} step
   * @returns {Promise<{ success: boolean, action: string, elementId: string|null, detail: string }>}
   */
  async function executeAction({ action, element_id, value }) {
    const pageSafety = window.__sahayakSafetyGuard?.inspectPageSafety?.(window.location.href);
    if (pageSafety?.restricted) {
      throw new Error(pageSafety.reason || "Blocked by Sahayak Safety Guard: restricted financial domain.");
    }

    const normalizedAction = String(action || "").toLowerCase().trim();

    if (normalizedAction === "done") {
      return {
        success: true,
        action: "done",
        elementId: null,
        detail: "Task marked complete."
      };
    }

    if (normalizedAction === "scroll") {
      if (element_id != null) {
        const target = findElementBySahayakId(element_id);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
          return {
            success: true,
            action: "scroll",
            elementId: String(element_id),
            detail: `Scrolled to element #${element_id}.`
          };
        }
      }
      const dir = String(value || "down").toLowerCase();
      const delta = dir === "up" ? -Math.round(window.innerHeight * 0.7) : Math.round(window.innerHeight * 0.7);
      window.scrollBy({ top: delta, behavior: "smooth" });
      return {
        success: true,
        action: "scroll",
        elementId: null,
        detail: `Scrolled page ${dir === "up" ? "up" : "down"}.`
      };
    }

    if (element_id == null) {
      throw new Error(`Action "${normalizedAction}" requires a valid element_id.`);
    }

    const el = findElementBySahayakId(element_id);
    if (!el || !el.isConnected) {
      throw new Error(`Element #${element_id} no longer exists on the page.`);
    }

    if (el.disabled || el.getAttribute("aria-disabled") === "true") {
      throw new Error(`Element #${element_id} is currently disabled.`);
    }

    const elementSafety = window.__sahayakSafetyGuard?.inspectElementSafety?.(el);
    if (elementSafety?.blocked) {
      throw new Error(
        elementSafety.detail ||
          `Blocked by Sahayak Safety Guard: element #${element_id} is a sensitive field.`
      );
    }

    try {
      el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    } catch {
      el.scrollIntoView(true);
    }
    if (typeof el.focus === "function") {
      el.focus({ preventScroll: true });
    }

    let detail = "";
    if (normalizedAction === "type") {
      detail = await performType(el, value);
    } else if (normalizedAction === "click") {
      dispatchSyntheticClick(el);
      detail = `Clicked element #${element_id}`;
    } else if (normalizedAction === "select") {
      detail = await performSelect(el, value);
    } else {
      throw new Error(`Unsupported action type: "${normalizedAction}".`);
    }

    return {
      success: true,
      action: normalizedAction,
      elementId: String(element_id),
      detail
    };
  }

  window.__sahayakExecuteAction = executeAction;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "EXECUTE_ACTION") return false;

    executeAction(message.step || message)
      .then((result) => {
        sendResponse({
          type: "EXECUTE_ACTION_RESPONSE",
          ...result,
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "EXECUTE_ACTION_RESPONSE",
          success: false,
          error: err.message || "Failed to execute action on page.",
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      });

    return true;
  });

  console.log("[Sahayak] Action Executor initialized on:", window.location.hostname);
})();
