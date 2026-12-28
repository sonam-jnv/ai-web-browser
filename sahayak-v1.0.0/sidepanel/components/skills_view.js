// sidepanel/components/skills_view.js — One-Click Saved Skills Library UI (Phase 4 / Task 4.2)
// Uses pure textContent DOM insertion for all user/imported skill content (EC-902 XSS-safe).

import {
  addCustomSkill,
  deleteSavedSkill,
  exportSkillsToJson,
  importSkillsFromJson,
  loadSavedSkills,
  resetDefaultSkills
} from "../../services/skills_storage.js";

/**
 * Mount the Saved Skills Library view inside `container`.
 * @param {HTMLElement} container
 * @param {{
 *   onRunSkill?: (skill: Object) => Promise<void>|void
 * }} [options]
 * @returns {Promise<() => void>} Teardown callback
 */
export async function initSkillsView(container, options = {}) {
  let isDisposed = false;
  let skills = [];
  let isAddFormOpen = false;
  const { onRunSkill } = options;

  container.innerHTML = `
    <div class="skills-view">
      <div class="card skills-header-card">
        <div class="skills-header-top">
          <div>
            <h2>Saved Skills Library</h2>
            <p class="skills-subtitle">One-click prompt &amp; form-fill workflows.</p>
          </div>
          <span class="profile-phase-pill">Task 4.2</span>
        </div>

        <div class="skills-toolbar">
          <button type="button" class="btn btn-primary btn-sm" id="btnToggleAddSkill">+ New Skill</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btnExportSkills">Export JSON</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btnImportSkills">Import JSON</button>
          <input type="file" id="skillsImportFile" accept=".json,application/json" style="display: none;">
        </div>
      </div>

      <div id="skillsStatus" class="profile-status" style="display: none;"></div>

      <form id="skillsAddForm" class="card skills-add-form" style="display: none;">
        <div class="skills-add-header">
          <span>Create Custom Skill</span>
          <button type="button" class="btn btn-secondary btn-sm" id="btnCancelAddSkill">Cancel</button>
        </div>

        <div class="profile-grid-2">
          <div class="profile-field">
            <label for="skillTitleInput">Title</label>
            <input type="text" id="skillTitleInput" placeholder="e.g. Summarize for LinkedIn" maxlength="80" required>
          </div>
          <div class="profile-field">
            <label for="skillModeSelect">Run Mode</label>
            <select id="skillModeSelect" class="skills-select">
              <option value="chat">Page Chat (Text / Summary)</option>
              <option value="agent">Step-by-Step Agent (Forms / DOM)</option>
            </select>
          </div>
        </div>

        <div class="profile-field">
          <label for="skillDescInput">Description <span class="profile-hint">(optional)</span></label>
          <input type="text" id="skillDescInput" placeholder="Short summary of what this skill does" maxlength="240">
        </div>

        <div class="profile-field">
          <div class="skills-template-label-row">
            <label for="skillTemplateInput">Prompt Template</label>
            <div class="skills-var-chips">
              <button type="button" class="skills-var-chip" data-var="{page_context}">+{page_context}</button>
              <button type="button" class="skills-var-chip" data-var="{user_profile}">+{user_profile}</button>
            </div>
          </div>
          <textarea
            id="skillTemplateInput"
            class="skills-textarea"
            rows="4"
            placeholder="Write instructions using {page_context} and/or {user_profile}..."
            required
          ></textarea>
        </div>

        <button type="submit" class="btn btn-primary btn-sm" id="btnSaveCustomSkill">Save Skill</button>
      </form>

      <div id="skillsList" class="skills-list"></div>

      <div class="skills-footer-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="btnResetDefaultSkills">
          Restore 4 Built-in Skills
        </button>
      </div>
    </div>
  `;

  const statusEl = container.querySelector("#skillsStatus");
  const listEl = container.querySelector("#skillsList");
  const btnToggleAdd = container.querySelector("#btnToggleAddSkill");
  const btnCancelAdd = container.querySelector("#btnCancelAddSkill");
  const addForm = container.querySelector("#skillsAddForm");
  const titleInput = container.querySelector("#skillTitleInput");
  const modeSelect = container.querySelector("#skillModeSelect");
  const descInput = container.querySelector("#skillDescInput");
  const templateInput = container.querySelector("#skillTemplateInput");
  const btnSaveCustom = container.querySelector("#btnSaveCustomSkill");
  const btnExport = container.querySelector("#btnExportSkills");
  const btnImport = container.querySelector("#btnImportSkills");
  const fileInput = container.querySelector("#skillsImportFile");
  const btnResetDefaults = container.querySelector("#btnResetDefaultSkills");
  const varChips = Array.from(container.querySelectorAll(".skills-var-chip"));

  function setStatus(message, kind = "info") {
    if (!statusEl) return;
    if (!message) {
      statusEl.style.display = "none";
      statusEl.textContent = "";
      statusEl.className = "profile-status";
      return;
    }
    statusEl.style.display = "block";
    statusEl.className = `profile-status profile-status-${kind}`;
    statusEl.textContent = message;
  }

  function toggleAddForm(open) {
    isAddFormOpen = typeof open === "boolean" ? open : !isAddFormOpen;
    if (addForm) {
      addForm.style.display = isAddFormOpen ? "flex" : "none";
    }
    if (isAddFormOpen) {
      titleInput?.focus();
    }
  }

  function insertVariableAtCursor(varText) {
    if (!templateInput) return;
    const start = templateInput.selectionStart ?? templateInput.value.length;
    const end = templateInput.selectionEnd ?? templateInput.value.length;
    const before = templateInput.value.slice(0, start);
    const after = templateInput.value.slice(end);
    templateInput.value = `${before}${varText}${after}`;
    const nextPos = start + varText.length;
    templateInput.focus();
    templateInput.setSelectionRange(nextPos, nextPos);
  }

  function renderSkillsList() {
    if (!listEl) return;
    listEl.innerHTML = "";

    if (!skills.length) {
      const empty = document.createElement("div");
      empty.className = "card skills-empty";
      empty.textContent = 'No saved skills yet. Click "+ New Skill" or "Restore 4 Built-in Skills".';
      listEl.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const skill of skills) {
      const card = document.createElement("div");
      card.className = "card skill-card";

      const topRow = document.createElement("div");
      topRow.className = "skill-card-top";

      const titleGroup = document.createElement("div");
      titleGroup.className = "skill-card-title-group";

      const titleEl = document.createElement("div");
      titleEl.className = "skill-card-title";
      titleEl.textContent = skill.title; // EC-902: pure textContent

      const badgesRow = document.createElement("div");
      badgesRow.className = "skill-card-badges";

      const modePill = document.createElement("span");
      modePill.className = `skill-mode-pill ${
        skill.mode === "agent" ? "skill-mode-agent" : "skill-mode-chat"
      }`;
      modePill.textContent = skill.mode === "agent" ? "Agent" : "Chat";
      badgesRow.appendChild(modePill);

      if (skill.isBuiltIn) {
        const builtInPill = document.createElement("span");
        builtInPill.className = "skill-builtin-pill";
        builtInPill.textContent = "Built-in";
        badgesRow.appendChild(builtInPill);
      }

      titleGroup.appendChild(titleEl);
      titleGroup.appendChild(badgesRow);
      topRow.appendChild(titleGroup);

      card.appendChild(topRow);

      if (skill.description) {
        const descEl = document.createElement("div");
        descEl.className = "skill-card-desc";
        descEl.textContent = skill.description; // EC-902: pure textContent
        card.appendChild(descEl);
      }

      const previewEl = document.createElement("div");
      previewEl.className = "skill-card-template-preview";
      previewEl.textContent = skill.promptTemplate; // EC-902: pure textContent
      card.appendChild(previewEl);

      const actionsRow = document.createElement("div");
      actionsRow.className = "skill-card-actions";

      const runBtn = document.createElement("button");
      runBtn.type = "button";
      runBtn.className = "btn btn-primary btn-sm";
      runBtn.textContent = "Run Skill";
      runBtn.addEventListener("click", () => handleRunSkill(skill, runBtn));

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn btn-secondary btn-sm";
      deleteBtn.textContent = "Delete";
      deleteBtn.addEventListener("click", () => handleDeleteSkill(skill));

      actionsRow.appendChild(runBtn);
      actionsRow.appendChild(deleteBtn);
      card.appendChild(actionsRow);

      fragment.appendChild(card);
    }

    listEl.appendChild(fragment);
  }

  async function handleRunSkill(skill, runBtn) {
    if (typeof onRunSkill !== "function") {
      setStatus(`Skill "${skill.title}" is ready, but no runner is attached.`, "info");
      return;
    }

    const prevText = runBtn.textContent;
    runBtn.disabled = true;
    runBtn.textContent = "Running…";
    try {
      await onRunSkill(skill);
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || `Failed to run "${skill.title}".`, "error");
      }
    } finally {
      if (!isDisposed) {
        runBtn.disabled = false;
        runBtn.textContent = prevText || "Run Skill";
      }
    }
  }

  async function handleDeleteSkill(skill) {
    try {
      skills = await deleteSavedSkill(skill.id);
      if (isDisposed) return;
      renderSkillsList();
      setStatus(`Deleted skill "${skill.title}".`, "info");
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Could not delete skill.", "error");
      }
    }
  }

  async function handleAddSubmit(event) {
    event.preventDefault();
    const title = titleInput?.value?.trim() || "";
    const promptTemplate = templateInput?.value?.trim() || "";
    if (!title || !promptTemplate) {
      setStatus("Title and prompt template are required.", "error");
      return;
    }

    btnSaveCustom.disabled = true;
    try {
      skills = await addCustomSkill({
        title,
        description: descInput?.value?.trim() || "",
        mode: modeSelect?.value === "agent" ? "agent" : "chat",
        promptTemplate
      });
      if (isDisposed) return;

      addForm?.reset();
      toggleAddForm(false);
      renderSkillsList();
      setStatus(`Saved custom skill "${title}".`, "success");
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Failed to save custom skill.", "error");
      }
    } finally {
      if (!isDisposed) {
        btnSaveCustom.disabled = false;
      }
    }
  }

  async function handleExport() {
    try {
      const jsonText = await exportSkillsToJson();
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sahayak-skills-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatus(`Exported ${skills.length} skill${skills.length === 1 ? "" : "s"} to JSON.`, "success");
    } catch (err) {
      setStatus(err.message || "Failed to export skills.", "error");
    }
  }

  function handleImportClick() {
    fileInput?.click();
  }

  async function handleImportFile(event) {
    const file = event.target?.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const result = await importSkillsFromJson(text);
      if (isDisposed) return;
      skills = result.skills;
      renderSkillsList();
      setStatus(
        `Imported ${result.importedCount} skill${result.importedCount === 1 ? "" : "s"} from JSON.`,
        "success"
      );
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Failed to import skills JSON.", "error");
      }
    } finally {
      if (fileInput) fileInput.value = "";
    }
  }

  async function handleResetDefaults() {
    try {
      skills = await resetDefaultSkills();
      if (isDisposed) return;
      renderSkillsList();
      setStatus("Restored the 4 built-in default skills.", "success");
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Could not restore default skills.", "error");
      }
    }
  }

  const chipHandlers = varChips.map((chip) => {
    const handler = () => insertVariableAtCursor(chip.getAttribute("data-var") || "");
    chip.addEventListener("click", handler);
    return [chip, handler];
  });

  btnToggleAdd?.addEventListener("click", () => toggleAddForm());
  btnCancelAdd?.addEventListener("click", () => toggleAddForm(false));
  addForm?.addEventListener("submit", handleAddSubmit);
  btnExport?.addEventListener("click", handleExport);
  btnImport?.addEventListener("click", handleImportClick);
  fileInput?.addEventListener("change", handleImportFile);
  btnResetDefaults?.addEventListener("click", handleResetDefaults);

  try {
    skills = await loadSavedSkills();
    if (!isDisposed) {
      renderSkillsList();
    }
  } catch (err) {
    if (!isDisposed) {
      setStatus(err.message || "Could not load saved skills.", "error");
    }
  }

  return () => {
    isDisposed = true;
    for (const [chip, handler] of chipHandlers) {
      chip.removeEventListener("click", handler);
    }
    addForm?.removeEventListener("submit", handleAddSubmit);
    btnExport?.removeEventListener("click", handleExport);
    btnImport?.removeEventListener("click", handleImportClick);
    fileInput?.removeEventListener("change", handleImportFile);
    btnResetDefaults?.removeEventListener("click", handleResetDefaults);
  };
}
