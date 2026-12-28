// sidepanel/components/settings_view.js - Settings & API Credentials Component
import {
  GEMINI_MODELS,
  resolveGeminiModel,
  testGeminiConnection
} from "../../services/gemini_client.js";
import { testGroqConnection } from "../../services/groq_client.js";

/**
 * Initializes and renders the Settings View
 * @param {HTMLElement} container
 * @param {Object} options
 * @param {Function} [options.onSettingsSaved] Callback when settings are saved
 */
export async function initSettingsView(container, options = {}) {
  // Load current settings from chrome.storage.local
  const settings = await chrome.storage.local.get([
    "geminiApiKey",
    "groqApiKey",
    "selectedModel",
    "languagePreference",
    "dryRunMode",
    "maxSteps"
  ]);

  const geminiApiKey = settings.geminiApiKey || "";
  const groqApiKey = settings.groqApiKey || "";
  const selectedModel = resolveGeminiModel(settings.selectedModel);
  if (settings.selectedModel !== selectedModel) {
    await chrome.storage.local.set({ selectedModel });
  }
  const modelOptionsHtml = GEMINI_MODELS.map(
    (m) =>
      `<option value="${escapeHtml(m.id)}" ${selectedModel === m.id ? "selected" : ""}>${escapeHtml(m.label)}</option>`
  ).join("\n            ");
  const languagePreference = settings.languagePreference || "english";
  const dryRunMode = !!settings.dryRunMode;
  const maxSteps = settings.maxSteps || 12;

  container.innerHTML = `
    <div class="settings-container">
      <div class="settings-header">
        <h2 class="settings-title">Extension Settings</h2>
        <p class="settings-subtitle">Manage your local API credentials, models, and safety preferences.</p>
      </div>

      <!-- Security Notice -->
      <div class="info-card info-card-blue">
        <div class="info-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
          </svg>
        </div>
        <div class="info-text">
          <strong>Local Storage Privacy:</strong> Your API keys are stored exclusively inside your local Chrome browser (<code>chrome.storage.local</code>). They are never sent to any third-party server or external tracker.
        </div>
      </div>

      <!-- Google Gemini Configuration -->
      <section class="settings-section">
        <div class="section-heading">
          <span class="badge badge-primary">Primary Provider</span>
          <h3>Google Gemini API</h3>
        </div>

        <div class="form-group">
          <div class="label-row">
            <label for="geminiApiKey">Gemini API Key <span class="required">*</span></label>
            <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" class="link-external">
              Get free key &rarr;
            </a>
          </div>
          <div class="input-password-wrapper">
            <input 
              type="password" 
              id="geminiApiKey" 
              class="form-control" 
              placeholder="AIzaSy..." 
              value="${escapeHtml(geminiApiKey)}"
              autocomplete="off"
              spellcheck="false"
            />
            <button type="button" class="btn-toggle-visibility" data-target="geminiApiKey" title="Show/Hide Key">
              <svg class="eye-open" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
            </button>
          </div>
          <small class="form-hint">Used for article summaries, grounded chat, screenshots, and action planning.</small>
        </div>

        <div class="form-group">
          <label for="selectedModel">Default Gemini Model</label>
          <select id="selectedModel" class="form-control">
            ${modelOptionsHtml}
          </select>
        </div>

        <div class="action-row">
          <button type="button" id="btnTestGemini" class="btn btn-secondary">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
              <polyline points="22 4 12 14.01 9 11.01"></polyline>
            </svg>
            <span>Test Gemini Connection</span>
          </button>
          <div id="geminiTestStatus" class="test-status"></div>
        </div>
      </section>

      <!-- Groq Fallback Configuration -->
      <section class="settings-section">
        <div class="section-heading">
          <span class="badge badge-secondary">Optional Fallback</span>
          <h3>Groq Cloud API</h3>
        </div>

        <div class="form-group">
          <div class="label-row">
            <label for="groqApiKey">Groq API Key (Optional)</label>
            <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer" class="link-external">
              Get free key &rarr;
            </a>
          </div>
          <div class="input-password-wrapper">
            <input 
              type="password" 
              id="groqApiKey" 
              class="form-control" 
              placeholder="gsk_..." 
              value="${escapeHtml(groqApiKey)}"
              autocomplete="off"
              spellcheck="false"
            />
            <button type="button" class="btn-toggle-visibility" data-target="groqApiKey" title="Show/Hide Key">
              <svg class="eye-open" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
            </button>
          </div>
          <small class="form-hint">Provides fast text-only failover (Llama 3.3 70B) if Gemini reaches HTTP 429 rate limits.</small>
        </div>

        <div class="action-row">
          <button type="button" id="btnTestGroq" class="btn btn-secondary">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
              <polyline points="22 4 12 14.01 9 11.01"></polyline>
            </svg>
            <span>Test Groq Connection</span>
          </button>
          <div id="groqTestStatus" class="test-status"></div>
        </div>
      </section>

      <!-- Language & Agent Preferences -->
      <section class="settings-section">
        <div class="section-heading">
          <h3>Interaction Preferences</h3>
        </div>

        <div class="form-group">
          <label for="languagePreference">Default Assistant Language</label>
          <select id="languagePreference" class="form-control">
            <option value="english" ${languagePreference === "english" ? "selected" : ""}>English (Default)</option>
            <option value="hinglish" ${languagePreference === "hinglish" ? "selected" : ""}>Hinglish (Natural conversational Hindi in Latin script)</option>
          </select>
          <small class="form-hint">You can also switch languages on the fly using the header toggle switch.</small>
        </div>

        <div class="form-group">
          <label for="maxSteps">Maximum Agent Steps per Task</label>
          <input 
            type="number" 
            id="maxSteps" 
            class="form-control" 
            min="3" 
            max="25" 
            value="${maxSteps}" 
          />
          <small class="form-hint">Safety cap to prevent accidental runaway loops (default: 12 steps).</small>
        </div>

        <div class="form-check-group">
          <label class="toggle-switch">
            <input type="checkbox" id="dryRunMode" ${dryRunMode ? "checked" : ""}>
            <span class="toggle-slider"></span>
          </label>
          <div class="toggle-label-group">
            <span class="toggle-title">Dry-Run Simulation Mode</span>
            <span class="toggle-desc">Highlights target elements and simulates reasoning without firing real clicks or typing events.</span>
          </div>
        </div>
      </section>

      <!-- Save Button & Global Status Banner -->
      <div class="settings-footer">
        <button type="button" id="btnSaveSettings" class="btn btn-primary btn-lg">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
            <polyline points="17 21 17 13 7 13 7 21"></polyline>
            <polyline points="7 3 7 8 15 8"></polyline>
          </svg>
          <span>Save Preferences</span>
        </button>
        <div id="saveFeedback" class="save-feedback"></div>
      </div>
    </div>
  `;

  // Attach Password Visibility Toggles
  container.querySelectorAll(".btn-toggle-visibility").forEach(btn => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-target");
      const input = container.querySelector(`#${targetId}`);
      if (!input) return;
      if (input.type === "password") {
        input.type = "text";
        btn.classList.add("active");
      } else {
        input.type = "password";
        btn.classList.remove("active");
      }
    });
  });

  // Attach Test Gemini Connection
  const btnTestGemini = container.querySelector("#btnTestGemini");
  const geminiTestStatus = container.querySelector("#geminiTestStatus");
  btnTestGemini.addEventListener("click", async () => {
    const key = container.querySelector("#geminiApiKey").value.trim();
    const model = container.querySelector("#selectedModel").value;

    if (!key) {
      showStatus(geminiTestStatus, "error", "Please enter a Gemini API key first.");
      return;
    }

    showStatus(geminiTestStatus, "loading", "Testing connection...");
    btnTestGemini.disabled = true;

    try {
      const result = await testGeminiConnection(key, model);
      if (result.success) {
        showStatus(geminiTestStatus, "success", `Connected successfully! (${model})`);
      } else {
        showStatus(geminiTestStatus, "error", result.message);
      }
    } catch (err) {
      showStatus(geminiTestStatus, "error", err.message);
    } finally {
      btnTestGemini.disabled = false;
    }
  });

  // Attach Test Groq Connection
  const btnTestGroq = container.querySelector("#btnTestGroq");
  const groqTestStatus = container.querySelector("#groqTestStatus");
  btnTestGroq.addEventListener("click", async () => {
    const key = container.querySelector("#groqApiKey").value.trim();

    if (!key) {
      showStatus(groqTestStatus, "error", "Please enter a Groq API key first.");
      return;
    }

    showStatus(groqTestStatus, "loading", "Testing connection...");
    btnTestGroq.disabled = true;

    try {
      const result = await testGroqConnection(key);
      if (result.success) {
        showStatus(groqTestStatus, "success", result.message);
      } else {
        showStatus(groqTestStatus, "error", result.message);
      }
    } catch (err) {
      showStatus(groqTestStatus, "error", err.message);
    } finally {
      btnTestGroq.disabled = false;
    }
  });

  // Attach Save Settings
  const btnSaveSettings = container.querySelector("#btnSaveSettings");
  const saveFeedback = container.querySelector("#saveFeedback");
  btnSaveSettings.addEventListener("click", async () => {
    const newGeminiKey = container.querySelector("#geminiApiKey").value.trim();
    const newGroqKey = container.querySelector("#groqApiKey").value.trim();
    const newModel = container.querySelector("#selectedModel").value;
    const newLang = container.querySelector("#languagePreference").value;
    const newDryRun = container.querySelector("#dryRunMode").checked;
    const newMaxSteps = parseInt(container.querySelector("#maxSteps").value, 10) || 12;

    const dataToSave = {
      geminiApiKey: newGeminiKey,
      groqApiKey: newGroqKey,
      selectedModel: newModel,
      languagePreference: newLang,
      dryRunMode: newDryRun,
      maxSteps: newMaxSteps
    };

    btnSaveSettings.disabled = true;

    try {
      await chrome.storage.local.set(dataToSave);
      showStatus(saveFeedback, "success", "All settings saved successfully!");
      if (typeof options.onSettingsSaved === "function") {
        options.onSettingsSaved(dataToSave);
      }
    } catch (err) {
      showStatus(saveFeedback, "error", `Failed to save: ${err.message}`);
    } finally {
      btnSaveSettings.disabled = false;
      setTimeout(() => {
        if (saveFeedback.innerHTML.includes("success")) {
          saveFeedback.innerHTML = "";
        }
      }, 3500);
    }
  });
}

function showStatus(element, type, message) {
  if (!element) return;
  element.className = `test-status test-status-${type}`;
  if (type === "loading") {
    element.innerHTML = `<span class="spinner"></span> <span>${escapeHtml(message)}</span>`;
  } else if (type === "success") {
    element.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg> <span>${escapeHtml(message)}</span>`;
  } else {
    element.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg> <span>${escapeHtml(message)}</span>`;
  }
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
