// sidepanel/components/action_card.js — Action Review Card UI (Phase 3 / Task 3.6)
// Renders the proposed agent step with Approve (Green), Skip (Yellow), and Stop (Red) controls,
// plus step history and live status recovery display.

/**
 * Format a human-readable summary of the proposed action.
 * @param {Object} step
 * @returns {string}
 */
function formatProposedAction(step) {
  if (!step) return "";
  const id = step.element_id;
  const targetName =
    step.targetElement?.label ||
    (step.targetElement?.tag ? `<${step.targetElement.tag}>` : id != null ? `Element #${id}` : "page");

  switch (step.action) {
    case "type":
      return `Type "${step.value ?? ""}" into #${id} (${targetName})`;
    case "click":
      return `Click #${id} (${targetName})`;
    case "select":
      return `Select "${step.value ?? ""}" in #${id} (${targetName})`;
    case "scroll":
      return id != null
        ? `Scroll to #${id} (${targetName})`
        : `Scroll page ${step.value === "up" ? "up" : "down"}`;
    case "done":
      return "Task ready to finish";
    default:
      return `${step.action}${id != null ? ` #${id}` : ""}`;
  }
}

function getStatusBadgeInfo(status) {
  switch (status) {
    case "awaiting_approval":
      return { label: "Awaiting Approval", cls: "action-card-status-waiting" };
    case "planning":
      return { label: "Planning Step…", cls: "action-card-status-busy" };
    case "executing":
      return { label: "Executing…", cls: "action-card-status-busy" };
    case "completed":
      return { label: "Completed", cls: "action-card-status-done" };
    case "stopped":
      return { label: "Stopped", cls: "action-card-status-stopped" };
    case "error":
      return { label: "Error", cls: "action-card-status-error" };
    default:
      return { label: status || "Idle", cls: "action-card-status-waiting" };
  }
}

/**
 * Render the Action Review Card into `container`.
 * @param {HTMLElement} container
 * @param {Object|null} state
 * @param {{
 *   onApprove?: () => void,
 *   onSkip?: () => void,
 *   onStop?: () => void,
 *   onPulseElement?: (elementId: number|string) => void,
 *   busyAction?: string|null
 * }} [callbacks]
 */
export function renderActionCard(container, state, callbacks = {}) {
  if (!container) return;

  if (!state) {
    container.style.display = "none";
    container.innerHTML = "";
    return;
  }

  const { onApprove, onSkip, onStop, onPulseElement, busyAction = null } = callbacks;
  const isBusy = Boolean(busyAction) || state.status === "planning" || state.status === "executing";
  const statusInfo = getStatusBadgeInfo(state.status);

  container.style.display = "flex";
  container.innerHTML = "";

  // Header
  const header = document.createElement("div");
  header.className = "action-card-header";

  const titleWrap = document.createElement("div");
  titleWrap.className = "action-card-title-wrap";

  const stepPill = document.createElement("span");
  stepPill.className = "action-card-step-pill";
  stepPill.textContent = `Step ${state.stepNumber || 1}`;

  const goalEl = document.createElement("span");
  goalEl.className = "action-card-goal";
  goalEl.textContent = state.goal || "Agent Task";

  titleWrap.appendChild(stepPill);
  titleWrap.appendChild(goalEl);

  const statusBadge = document.createElement("span");
  statusBadge.className = `action-card-status ${statusInfo.cls}`;
  statusBadge.textContent = statusInfo.label;

  header.appendChild(titleWrap);
  header.appendChild(statusBadge);
  container.appendChild(header);

  // Proposed Action Body
  if (state.status === "awaiting_approval" && state.proposedAction) {
    const step = state.proposedAction;

    const proposalBox = document.createElement("div");
    proposalBox.className = "action-card-proposal";

    const actionLine = document.createElement("div");
    actionLine.className = "action-card-proposed-text";
    actionLine.textContent = formatProposedAction(step);
    proposalBox.appendChild(actionLine);

    const reasonLine = document.createElement("div");
    reasonLine.className = "action-card-rationale";
    reasonLine.textContent = `Rationale: ${step.reason}`;
    proposalBox.appendChild(reasonLine);

    if (step.element_id != null && step.action !== "done") {
      const highlightBtn = document.createElement("button");
      highlightBtn.type = "button";
      highlightBtn.className = "action-card-highlight-pill";
      highlightBtn.textContent = `Badge #${step.element_id} pulsing red on page`;
      highlightBtn.title = "Click to scroll and pulse this badge again";
      highlightBtn.addEventListener("click", () => onPulseElement?.(step.element_id));
      proposalBox.appendChild(highlightBtn);
    }

    container.appendChild(proposalBox);

    if (state.lastError) {
      const errBox = document.createElement("div");
      errBox.className = "action-card-error";
      errBox.textContent = state.lastError;
      container.appendChild(errBox);
    }

    // Human-in-the-loop Sovereign Gate Buttons: Approve (Green), Skip (Yellow), Stop (Red)
    const controls = document.createElement("div");
    controls.className = "action-card-controls";

    const btnApprove = document.createElement("button");
    btnApprove.type = "button";
    btnApprove.className = "btn btn-approve";
    btnApprove.disabled = isBusy;
    btnApprove.textContent =
      busyAction === "approve"
        ? "Running…"
        : step.action === "done"
        ? "Finish Task"
        : "Approve Step";
    btnApprove.addEventListener("click", () => onApprove?.());

    controls.appendChild(btnApprove);

    if (step.action !== "done") {
      const btnSkip = document.createElement("button");
      btnSkip.type = "button";
      btnSkip.className = "btn btn-skip";
      btnSkip.disabled = isBusy;
      btnSkip.textContent = busyAction === "skip" ? "Skipping…" : "Skip Step";
      btnSkip.addEventListener("click", () => onSkip?.());
      controls.appendChild(btnSkip);
    }

    const btnStop = document.createElement("button");
    btnStop.type = "button";
    btnStop.className = "btn btn-stop";
    btnStop.disabled = busyAction === "stop";
    btnStop.textContent = busyAction === "stop" ? "Stopping…" : "Stop Task";
    btnStop.addEventListener("click", () => onStop?.());
    controls.appendChild(btnStop);

    container.appendChild(controls);
  } else if (state.status === "planning" || state.status === "executing") {
    const busyBox = document.createElement("div");
    busyBox.className = "action-card-busy-msg";
    busyBox.textContent =
      state.status === "executing"
        ? "Executing approved action on page…"
        : "Scanning page and planning next step (no actions will run without approval)…";
    container.appendChild(busyBox);

    const controls = document.createElement("div");
    controls.className = "action-card-controls";
    const btnStop = document.createElement("button");
    btnStop.type = "button";
    btnStop.className = "btn btn-stop";
    btnStop.textContent = "Stop Task";
    btnStop.addEventListener("click", () => onStop?.());
    controls.appendChild(btnStop);
    container.appendChild(controls);
  } else if (state.status === "error") {
    const errBox = document.createElement("div");
    errBox.className = "action-card-error";
    errBox.textContent = state.lastError || "Agent encountered an error.";
    container.appendChild(errBox);
  } else if (state.status === "completed") {
    const doneBox = document.createElement("div");
    doneBox.className = "action-card-done-msg";
    doneBox.textContent = `Task completed in ${state.history?.length || 0} step${
      state.history?.length === 1 ? "" : "s"
    }.`;
    container.appendChild(doneBox);
  } else if (state.status === "stopped") {
    const stopBox = document.createElement("div");
    stopBox.className = "action-card-stopped-msg";
    stopBox.textContent = "Task stopped by user. All badges and tags were cleared.";
    container.appendChild(stopBox);
  }

  // Step History Trail
  if (Array.isArray(state.history) && state.history.length > 0) {
    const historyWrap = document.createElement("div");
    historyWrap.className = "action-card-history";

    const historyTitle = document.createElement("div");
    historyTitle.className = "action-card-history-title";
    historyTitle.textContent = `Step History (${state.history.length})`;
    historyWrap.appendChild(historyTitle);

    const list = document.createElement("div");
    list.className = "action-card-history-list";

    for (const item of state.history.slice(-6)) {
      const row = document.createElement("div");
      row.className = `action-card-history-row action-card-history-${item.outcome || "approved"}`;
      row.textContent = `#${item.stepNumber} [${item.outcome}] ${item.detail || item.action}`;
      list.appendChild(row);
    }

    historyWrap.appendChild(list);
    container.appendChild(historyWrap);
  }
}
