// sidepanel/components/profile_view.js — Local Profile Memory UI (Phase 4 / Task 4.1)
// Manages personal/academic details stored in chrome.storage.session for form filling.

import {
  clearUserProfile,
  loadUserProfile,
  saveUserProfile
} from "../../services/profile_storage.js";
import { initSkillsView } from "./skills_view.js";

/**
 * Mount the Local Profile Memory & Saved Skills view inside `container`.
 * @param {HTMLElement} container
 * @param {{ initialSubTab?: "profile"|"skills", onRunSkill?: (skill: Object) => Promise<void>|void }} [options]
 * @returns {Promise<() => void>} Teardown callback
 */
export async function initProfileView(container, options = {}) {
  let isDisposed = false;
  let activeSubTab = options.initialSubTab === "skills" ? "skills" : "profile";
  let teardownSkills = null;

  container.innerHTML = `
    <div class="profile-view">
      <div class="subtab-bar" role="tablist" aria-label="Profile and Skills">
        <button type="button" class="subtab-btn active" data-subtab="profile" role="tab" aria-selected="true">
          Local Profile
        </button>
        <button type="button" class="subtab-btn" data-subtab="skills" role="tab" aria-selected="false">
          Saved Skills
        </button>
      </div>

      <div id="profileSubView">
      <div class="card profile-header-card">
        <div class="profile-header-top">
          <div>
            <h2>Local Profile Memory</h2>
            <p class="profile-subtitle">Personal &amp; academic details for one-click form filling.</p>
          </div>
          <span class="profile-phase-pill">Task 4.1</span>
        </div>

        <div class="profile-privacy-badge" role="note">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
          </svg>
          <span>Stored in <code>chrome.storage.session</code> — never synced or sent to analytics servers.</span>
        </div>

        <label class="profile-toggle-row">
          <input type="checkbox" id="chkIncludeProfileInPrompts" checked>
          <span>Include profile data in form-fill prompts</span>
        </label>
      </div>

      <div id="profileStatus" class="profile-status" style="display: none;"></div>

      <form id="profileForm" class="card profile-form" novalidate>
        <div class="profile-field">
          <label for="profFullName">Full Name</label>
          <input type="text" id="profFullName" placeholder="e.g. Aryan Sharma" autocomplete="name">
        </div>

        <div class="profile-grid-2">
          <div class="profile-field">
            <label for="profEmail">Email</label>
            <input type="text" id="profEmail" placeholder="aryan@example.com" autocomplete="email" inputmode="email">
          </div>
          <div class="profile-field">
            <label for="profPhone">Phone</label>
            <input type="tel" id="profPhone" placeholder="+91 98765 43210" autocomplete="tel">
          </div>
        </div>

        <div class="profile-field">
          <label for="profOrganization">College / Organization</label>
          <input type="text" id="profOrganization" placeholder="e.g. IIT Delhi / Acme Corp">
        </div>

        <div class="profile-grid-2">
          <div class="profile-field">
            <label for="profDegree">Degree</label>
            <input type="text" id="profDegree" placeholder="e.g. B.Tech CSE">
          </div>
          <div class="profile-field">
            <label for="profGradYear">Graduation Year</label>
            <input type="text" id="profGradYear" placeholder="e.g. 2027" inputmode="numeric">
          </div>
        </div>

        <div class="profile-field">
          <label for="profSkills">Skills <span class="profile-hint">(comma-separated)</span></label>
          <input type="text" id="profSkills" placeholder="e.g. JavaScript, Python, React, SQL">
        </div>

        <div class="profile-field">
          <label for="profPortfolio">Portfolio URL</label>
          <input type="text" id="profPortfolio" placeholder="https://your-portfolio.dev" inputmode="url">
        </div>

        <div class="profile-grid-2">
          <div class="profile-field">
            <label for="profGithub">GitHub URL</label>
            <input type="text" id="profGithub" placeholder="https://github.com/username" inputmode="url">
          </div>
          <div class="profile-field">
            <label for="profLinkedin">LinkedIn URL</label>
            <input type="text" id="profLinkedin" placeholder="https://linkedin.com/in/username" inputmode="url">
          </div>
        </div>

        <div class="profile-actions">
          <button type="submit" class="btn btn-primary" id="btnSaveProfile">Save Profile</button>
          <button type="button" class="btn btn-secondary" id="btnClearProfile">Clear</button>
        </div>
        <div id="profileSavedMeta" class="profile-saved-meta"></div>
      </form>
      </div>

      <div id="skillsSubView" style="display: none;"></div>
    </div>
  `;

  const profileSubView = container.querySelector("#profileSubView");
  const skillsSubView = container.querySelector("#skillsSubView");
  const subtabBtns = Array.from(container.querySelectorAll(".subtab-btn"));

  const form = container.querySelector("#profileForm");
  const statusEl = container.querySelector("#profileStatus");
  const savedMetaEl = container.querySelector("#profileSavedMeta");
  const chkInclude = container.querySelector("#chkIncludeProfileInPrompts");
  const btnSave = container.querySelector("#btnSaveProfile");
  const btnClear = container.querySelector("#btnClearProfile");

  const inputs = {
    fullName: container.querySelector("#profFullName"),
    email: container.querySelector("#profEmail"),
    phone: container.querySelector("#profPhone"),
    organization: container.querySelector("#profOrganization"),
    degree: container.querySelector("#profDegree"),
    graduationYear: container.querySelector("#profGradYear"),
    skills: container.querySelector("#profSkills"),
    portfolioUrl: container.querySelector("#profPortfolio"),
    githubUrl: container.querySelector("#profGithub"),
    linkedinUrl: container.querySelector("#profLinkedin")
  };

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

  function applyProfileToForm(profile) {
    for (const [key, el] of Object.entries(inputs)) {
      if (el) el.value = profile[key] || "";
    }
    if (chkInclude) {
      chkInclude.checked = Boolean(profile.includeInPrompts);
    }
    if (savedMetaEl) {
      savedMetaEl.textContent = profile.updatedAt
        ? `Last saved locally at ${new Date(profile.updatedAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit"
          })}`
        : "Not saved yet";
    }
  }

  function readFormValues() {
    const payload = {
      includeInPrompts: Boolean(chkInclude?.checked)
    };
    for (const [key, el] of Object.entries(inputs)) {
      payload[key] = el?.value?.trim() || "";
    }
    return payload;
  }

  async function handleSave(event) {
    event?.preventDefault();
    btnSave.disabled = true;
    const prevText = btnSave.textContent;
    btnSave.textContent = "Saving…";

    try {
      const saved = await saveUserProfile(readFormValues());
      if (isDisposed) return;
      applyProfileToForm(saved);
      setStatus("Profile saved in chrome.storage.session (sahayakUserProfile).", "success");
    } catch (err) {
      if (isDisposed) return;
      setStatus(err.message || "Failed to save profile.", "error");
    } finally {
      if (!isDisposed) {
        btnSave.disabled = false;
        btnSave.textContent = prevText || "Save Profile";
      }
    }
  }

  async function handleToggleInclude() {
    try {
      const current = await loadUserProfile();
      const saved = await saveUserProfile({
        ...current,
        ...readFormValues(),
        includeInPrompts: Boolean(chkInclude?.checked)
      });
      if (isDisposed) return;
      applyProfileToForm(saved);
      setStatus(
        saved.includeInPrompts
          ? "Profile data will be included in form-fill prompts."
          : "Profile data excluded from form-fill prompts.",
        "info"
      );
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Could not update preference.", "error");
      }
    }
  }

  async function handleClear() {
    btnClear.disabled = true;
    try {
      const cleared = await clearUserProfile();
      if (isDisposed) return;
      applyProfileToForm(cleared);
      setStatus("Local profile memory cleared.", "info");
    } catch (err) {
      if (!isDisposed) {
        setStatus(err.message || "Failed to clear profile.", "error");
      }
    } finally {
      if (!isDisposed) {
        btnClear.disabled = false;
      }
    }
  }

  form?.addEventListener("submit", handleSave);
  chkInclude?.addEventListener("change", handleToggleInclude);
  btnClear?.addEventListener("click", handleClear);

  async function switchSubTab(nextTab) {
    activeSubTab = nextTab === "skills" ? "skills" : "profile";
    for (const btn of subtabBtns) {
      const isMatch = btn.getAttribute("data-subtab") === activeSubTab;
      btn.classList.toggle("active", isMatch);
      btn.setAttribute("aria-selected", isMatch ? "true" : "false");
    }

    if (activeSubTab === "skills") {
      if (profileSubView) profileSubView.style.display = "none";
      if (skillsSubView) skillsSubView.style.display = "block";
      if (!teardownSkills && skillsSubView) {
        teardownSkills = await initSkillsView(skillsSubView, {
          onRunSkill: options.onRunSkill
        });
      }
    } else {
      if (skillsSubView) skillsSubView.style.display = "none";
      if (profileSubView) profileSubView.style.display = "block";
    }
  }

  const subtabHandlers = subtabBtns.map((btn) => {
    const handler = () => switchSubTab(btn.getAttribute("data-subtab"));
    btn.addEventListener("click", handler);
    return [btn, handler];
  });

  try {
    const initial = await loadUserProfile();
    if (!isDisposed) {
      applyProfileToForm(initial);
      if (activeSubTab === "skills") {
        await switchSubTab("skills");
      }
    }
  } catch (err) {
    if (!isDisposed) {
      setStatus(err.message || "Could not load saved profile.", "error");
    }
  }

  return () => {
    isDisposed = true;
    form?.removeEventListener("submit", handleSave);
    chkInclude?.removeEventListener("change", handleToggleInclude);
    btnClear?.removeEventListener("click", handleClear);
    for (const [btn, handler] of subtabHandlers) {
      btn.removeEventListener("click", handler);
    }
    if (typeof teardownSkills === "function") {
      teardownSkills();
      teardownSkills = null;
    }
  };
}
