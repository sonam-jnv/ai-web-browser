// background/agent_orchestrator.js — Step-by-Step Agent Loop Orchestrator (Phase 3 / Tasks 3.5 & 3.8)
// Manages multi-step browser tasks with strict human-in-the-loop approval and
// chrome.storage.session persistence so service worker termination never loses task state.

import { buildActionMapPayload } from "../services/action_map_serializer.js";
import { generateWithResilience, parseJsonSafe } from "../services/ai_gateway.js";
import {
  clearBadgesInTab,
  clearElementIdsInTab,
  executeActionInTab,
  highlightBadgeInTab,
  renderBadgesInTab,
  scanElementsInTab
} from "../services/element_scanner_client.js";
import { DEFAULT_GEMINI_MODEL, resolveGeminiModel } from "../services/gemini_client.js";
import { DEFAULT_GROQ_MODEL } from "../services/groq_client.js";
import {
  AGENT_STEP_RESPONSE_SCHEMA,
  buildAgentStepPrompt,
  buildAgentStepSystemPrompt
} from "../services/prompt_templates.js";
import { appendAuditEntry } from "../services/audit_storage.js";
import { getProfileForPrompts } from "../services/profile_storage.js";
import { isRestrictedFinancialUrl } from "../services/safety_guard.js";

export const AGENT_STATE_KEY = "sahayakAgentTaskState";

const ALLOWED_ACTIONS = new Set(["click", "type", "select", "scroll", "done"]);

/**
 * Safely broadcast a runtime event to any open side panel without throwing if closed.
 * @param {Object} message
 */
function emitAgentEvent(message) {
  try {
    chrome.runtime.sendMessage(message, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // Ignore when no extension listener is active
  }
}

/**
 * Read active agent task state from chrome.storage.session.
 * @returns {Promise<Object|null>}
 */
export async function getAgentState() {
  const data = await chrome.storage.session.get(AGENT_STATE_KEY);
  return data[AGENT_STATE_KEY] || null;
}

/**
 * Persist agent task state to chrome.storage.session.
 * @param {Object|null} state
 * @returns {Promise<Object|null>}
 */
async function saveAgentState(state) {
  if (!state) {
    await chrome.storage.session.remove(AGENT_STATE_KEY);
    return null;
  }
  const nextState = { ...state, updatedAt: Date.now() };
  await chrome.storage.session.set({ [AGENT_STATE_KEY]: nextState });
  return nextState;
}

/**
 * Load AI configuration from chrome.storage.local.
 * @returns {Promise<{ geminiApiKey: string, groqApiKey: string, model: string, language: string }>}
 */
async function loadAiConfig() {
  const settings = await chrome.storage.local.get([
    "geminiApiKey",
    "groqApiKey",
    "selectedModel",
    "languagePreference"
  ]);
  return {
    geminiApiKey: String(settings.geminiApiKey || "").trim(),
    groqApiKey: String(settings.groqApiKey || "").trim(),
    model: resolveGeminiModel(settings.selectedModel) || DEFAULT_GEMINI_MODEL,
    language: settings.languagePreference || "english"
  };
}

/**
 * Parse LLM JSON response safely (EC-403).
 * @param {string} rawText
 * @returns {Object}
 */
function parseAgentStepJson(rawText) {
  try {
    return parseJsonSafe(rawText);
  } catch {
    const match = String(rawText ?? "").match(/\{[\s\S]*\}/);
    if (match) {
      return JSON.parse(match[0]);
    }
    throw new Error("Agent returned malformed JSON for the next step.");
  }
}

/**
 * Validate and normalize the proposed step against the scanned Action Map.
 * @param {Object} parsed
 * @param {Array<Object>} entries
 * @returns {Object}
 */
function normalizeProposedAction(parsed, entries) {
  const action = String(parsed?.action || "").toLowerCase().trim();
  if (!ALLOWED_ACTIONS.has(action)) {
    throw new Error(`Agent proposed unsupported action "${parsed?.action}".`);
  }

  const elementId = parsed?.element_id != null ? Number(parsed.element_id) : null;
  const targetElement =
    Number.isFinite(elementId)
      ? entries.find((entry) => Number(entry.id) === elementId) || null
      : null;

  if ((action === "click" || action === "type" || action === "select") && !targetElement) {
    throw new Error(
      `Agent proposed ${action} on element #${parsed?.element_id}, which is not in the scanned Action Map.`
    );
  }

  return {
    action,
    element_id: targetElement ? targetElement.id : Number.isFinite(elementId) ? elementId : null,
    value: parsed?.value != null ? String(parsed.value) : null,
    reason:
      typeof parsed?.reason === "string" && parsed.reason.trim()
        ? parsed.reason.trim()
        : `Execute ${action} step.`,
    is_final_step: Boolean(parsed?.is_final_step) || action === "done",
    targetElement
  };
}

async function assertTabSafeForAgent(tabId) {
  if (!tabId) return;
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return;
  }
  const check = isRestrictedFinancialUrl(tab?.url);
  if (check.restricted) {
    throw new Error(check.reason);
  }
}

async function recordStepAudit(state, step, userDecision, reasonOverride = null) {
  if (!state || !step) return;
  let url = state.lastScanSummary?.url || "";
  if (!url && state.tabId) {
    try {
      const tab = await chrome.tabs.get(state.tabId);
      url = tab?.url || "";
    } catch {
      url = "";
    }
  }

  const elementLabel =
    step.targetElement?.label ||
    (step.element_id != null ? `Element #${step.element_id}` : "Page");

  try {
    await appendAuditEntry({
      timestamp: Date.now(),
      url,
      step: state.stepNumber,
      action: step.action,
      elementLabel,
      value: step.value ?? null,
      reason: reasonOverride || step.reason || "",
      userDecision
    });
  } catch (err) {
    console.warn("[Sahayak] Failed to write audit log entry:", err);
  }
}

/**
 * Scan the tab, build the compact Action Map, query Gemini/Groq for the single next step,
 * highlight the target badge (zero clicks), and persist state to chrome.storage.session.
 * @param {Object} state
 * @returns {Promise<Object>}
 */
async function planNextStep(state) {
  await assertTabSafeForAgent(state.tabId);
  const aiConfig = await loadAiConfig();
  if (!aiConfig.geminiApiKey) {
    throw new Error("Gemini API key is missing. Please configure it in Settings.");
  }

  const scanPayload = await scanElementsInTab(state.tabId, {
    includeOverlays: Boolean(state.includeOverlays)
  });

  if (scanPayload.count > 0) {
    await renderBadgesInTab(state.tabId);
  }

  const actionMap = buildActionMapPayload(scanPayload);
  if (!actionMap.entries.length) {
    const doneProposal = {
      action: "done",
      element_id: null,
      value: null,
      reason: "No interactive elements were found on this page.",
      is_final_step: true,
      targetElement: null
    };
    const next = await saveAgentState({
      ...state,
      status: "awaiting_approval",
      proposedAction: doneProposal,
      lastScanSummary: {
        count: scanPayload.count,
        title: scanPayload.title,
        url: scanPayload.url
      },
      lastError: null
    });
    emitAgentEvent({ type: "PROPOSED_ACTION_READY", state: next });
    return next;
  }

  const userProfile = await getProfileForPrompts();
  const systemInstruction = buildAgentStepSystemPrompt(aiConfig.language);
  const prompt = buildAgentStepPrompt({
    goal: state.goal,
    actionMapJson: actionMap.json,
    stepHistory: state.history,
    skippedSteps: state.skippedSteps,
    userProfile,
    pageTitle: scanPayload.title || "",
    pageUrl: scanPayload.url || ""
  });

  const aiResult = await generateWithResilience({
    geminiApiKey: aiConfig.geminiApiKey,
    groqApiKey: aiConfig.groqApiKey,
    model: aiConfig.model,
    groqModel: DEFAULT_GROQ_MODEL,
    contents: prompt,
    systemInstruction,
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 320,
      responseMimeType: "application/json",
      responseSchema: AGENT_STEP_RESPONSE_SCHEMA
    }
  });

  const parsed = parseAgentStepJson(aiResult.text);
  const proposedAction = normalizeProposedAction(parsed, actionMap.entries);
  proposedAction.provider = aiResult.provider;
  proposedAction.fallbackUsed = aiResult.fallbackUsed;

  // Highlight the proposed element on the page WITHOUT firing any click
  if (proposedAction.element_id != null && proposedAction.action !== "done") {
    await highlightBadgeInTab(state.tabId, proposedAction.element_id);
  }

  const next = await saveAgentState({
    ...state,
    status: "awaiting_approval",
    proposedAction,
    lastScanSummary: {
      count: scanPayload.count,
      title: scanPayload.title,
      url: scanPayload.url
    },
    lastError: null
  });

  emitAgentEvent({ type: "PROPOSED_ACTION_READY", state: next });
  return next;
}

/**
 * Start a new step-by-step agent task for `goal` on `tabId`.
 * Proposes Step 1 and pauses at the human approval gate (zero DOM mutations).
 * @param {{ tabId: number, goal: string, includeOverlays?: boolean }} params
 * @returns {Promise<Object>}
 */
export async function startAgentTask({ tabId, goal, includeOverlays = false }) {
  const trimmedGoal = String(goal ?? "").trim();
  if (!trimmedGoal) {
    throw new Error("Please enter a task goal for Sahayak.");
  }
  if (!tabId) {
    throw new Error("No active browser tab found.");
  }
  await assertTabSafeForAgent(tabId);

  const initialState = await saveAgentState({
    taskId: `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    tabId,
    goal: trimmedGoal,
    includeOverlays: Boolean(includeOverlays),
    stepNumber: 1,
    status: "planning",
    proposedAction: null,
    history: [],
    skippedSteps: [],
    lastError: null
  });

  try {
    return await planNextStep(initialState);
  } catch (err) {
    const errored = await saveAgentState({
      ...initialState,
      status: "error",
      lastError: err.message || "Failed to plan Step 1."
    });
    emitAgentEvent({ type: "AGENT_STATE_UPDATED", state: errored });
    throw err;
  }
}

/**
 * Approve and execute the currently proposed step, then plan the next step (or complete).
 * Automatically restores task state from chrome.storage.session if SW restarted.
 * @returns {Promise<Object>}
 */
export async function approveAgentStep() {
  const state = await getAgentState();
  if (!state || state.status !== "awaiting_approval" || !state.proposedAction) {
    throw new Error("No pending agent step is awaiting approval.");
  }
  await assertTabSafeForAgent(state.tabId);

  const step = state.proposedAction;

  if (step.action === "done") {
    await clearBadgesInTab(state.tabId, { clearIds: true });
    await recordStepAudit(state, step, "APPROVED");
    const completed = await saveAgentState({
      ...state,
      status: "completed",
      proposedAction: null,
      history: [
        ...state.history,
        {
          stepNumber: state.stepNumber,
          action: "done",
          element_id: null,
          value: null,
          reason: step.reason,
          outcome: "completed",
          detail: step.reason
        }
      ]
    });
    emitAgentEvent({ type: "AGENT_STATE_UPDATED", state: completed });
    return completed;
  }

  await saveAgentState({ ...state, status: "executing", lastError: null });

  let execResult;
  try {
    execResult = await executeActionInTab(state.tabId, step);
  } catch (err) {
    await recordStepAudit(state, step, "FAILED", err.message || "Action execution failed.");
    const errored = await saveAgentState({
      ...state,
      status: "awaiting_approval",
      lastError: err.message || "Action execution failed."
    });
    emitAgentEvent({ type: "AGENT_STATE_UPDATED", state: errored });
    throw err;
  }

  await recordStepAudit(state, step, "APPROVED");

  const updatedHistory = [
    ...state.history,
    {
      stepNumber: state.stepNumber,
      action: step.action,
      element_id: step.element_id,
      value: step.value,
      reason: step.reason,
      outcome: "approved",
      detail: execResult.detail || "Executed"
    }
  ];

  if (step.is_final_step) {
    await clearBadgesInTab(state.tabId, { clearIds: true });
    const completed = await saveAgentState({
      ...state,
      status: "completed",
      proposedAction: null,
      history: updatedHistory,
      lastError: null
    });
    emitAgentEvent({ type: "AGENT_STATE_UPDATED", state: completed });
    return completed;
  }

  // Brief settle delay so reactive frameworks / navigation / DOM updates finish before rescanning
  await new Promise((resolve) => setTimeout(resolve, 250));

  const nextPlanningState = await saveAgentState({
    ...state,
    stepNumber: state.stepNumber + 1,
    status: "planning",
    proposedAction: null,
    history: updatedHistory,
    lastError: null
  });

  try {
    return await planNextStep(nextPlanningState);
  } catch (err) {
    const errored = await saveAgentState({
      ...nextPlanningState,
      status: "error",
      lastError: err.message || "Failed to plan next step."
    });
    emitAgentEvent({ type: "AGENT_STATE_UPDATED", state: errored });
    throw err;
  }
}

/**
 * Skip the currently proposed step and ask the agent for an alternative next step.
 * @returns {Promise<Object>}
 */
export async function skipAgentStep() {
  const state = await getAgentState();
  if (!state || state.status !== "awaiting_approval" || !state.proposedAction) {
    throw new Error("No pending agent step to skip.");
  }
  await assertTabSafeForAgent(state.tabId);

  const skipped = {
    stepNumber: state.stepNumber,
    action: state.proposedAction.action,
    element_id: state.proposedAction.element_id,
    value: state.proposedAction.value,
    reason: state.proposedAction.reason
  };

  await recordStepAudit(state, state.proposedAction, "SKIPPED");

  const nextPlanningState = await saveAgentState({
    ...state,
    stepNumber: state.stepNumber + 1,
    status: "planning",
    proposedAction: null,
    skippedSteps: [...state.skippedSteps, skipped],
    history: [
      ...state.history,
      {
        ...skipped,
        outcome: "skipped",
        detail: "Skipped by user"
      }
    ],
    lastError: null
  });

  try {
    return await planNextStep(nextPlanningState);
  } catch (err) {
    const errored = await saveAgentState({
      ...nextPlanningState,
      status: "error",
      lastError: err.message || "Failed to propose alternative step."
    });
    emitAgentEvent({ type: "AGENT_STATE_UPDATED", state: errored });
    throw err;
  }
}

/**
 * Immediately stop the active agent task and clear all badges & element IDs from the tab.
 * @returns {Promise<Object|null>}
 */
export async function stopAgentTask() {
  const state = await getAgentState();
  if (state?.tabId) {
    await clearBadgesInTab(state.tabId, { clearIds: true });
    await clearElementIdsInTab(state.tabId);
  }

  if (!state) {
    return null;
  }

  if (state.proposedAction) {
    await recordStepAudit(state, state.proposedAction, "STOPPED");
  }

  const stopped = await saveAgentState({
    ...state,
    status: "stopped",
    proposedAction: null,
    lastError: null
  });
  emitAgentEvent({ type: "AGENT_TASK_STOPPED", state: stopped });
  return stopped;
}
