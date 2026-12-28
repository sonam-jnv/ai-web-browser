// services/skills_storage.js — One-Click Saved Skills Library Storage (Phase 4 / Task 4.2)
// Manages built-in + custom prompt skills in chrome.storage.local with strict JSON import validation (EC-902).

export const SKILLS_STORAGE_KEY = "sahayakSavedSkills";
const MAX_SKILLS_COUNT = 100;

export const DEFAULT_SKILLS = [
  {
    id: "builtin_exam_notes",
    title: "Exam Revision Notes",
    description: "Formatted bullet points, key formulas, and crisp definitions from the current page.",
    mode: "chat",
    isBuiltIn: true,
    promptTemplate:
      "Create concise exam revision notes from this page. Organize into: (1) Core Definitions, (2) Key Formulas / Rules / Frameworks, and (3) High-Yield Bullet Points for quick review.\n\nPage Context:\n{page_context}"
  },
  {
    id: "builtin_explain_hinglish",
    title: "Explain in Hinglish",
    description: "Conversational summary in natural Hinglish (Latin script) keeping technical terms in English.",
    mode: "chat",
    isBuiltIn: true,
    promptTemplate:
      "Explain the main ideas of this page in natural, conversational Hinglish written strictly in the English Latin alphabet (no Devanagari). Keep technical terms in English.\n\nPage Context:\n{page_context}"
  },
  {
    id: "builtin_reply_email",
    title: "Reply Politely to Email",
    description: "Draft a clear, professional email reply using the page content and your saved profile.",
    mode: "chat",
    isBuiltIn: true,
    promptTemplate:
      "Draft a polite, clear, and professional reply to the email or message shown on this page. Sign off using relevant details from my profile if helpful.\n\nMy Profile:\n{user_profile}\n\nPage Context:\n{page_context}"
  },
  {
    id: "builtin_fill_form",
    title: "Fill Form from Profile",
    description: "Identify empty form inputs on the current page and map your saved local profile values.",
    mode: "agent",
    isBuiltIn: true,
    promptTemplate:
      "Fill out the form fields on this page using my saved profile details where they match. Leave any field blank if my profile does not have a matching value. Do not submit the form unless I approve.\n\nMy Profile:\n{user_profile}"
  }
];

/**
 * Validate and normalize a single skill object (EC-902).
 * @param {any} raw
 * @param {number} [index=0]
 * @returns {Object}
 */
export function validateSkillObject(raw, index = 0) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Skill #${index + 1} must be a JSON object.`);
  }

  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const promptTemplate = typeof raw.promptTemplate === "string" ? raw.promptTemplate.trim() : "";

  if (!title) {
    throw new Error(`Skill #${index + 1} is missing a valid "title" string.`);
  }
  if (!promptTemplate) {
    throw new Error(`Skill "${title}" is missing a valid "promptTemplate" string.`);
  }

  const mode = raw.mode === "agent" ? "agent" : "chat";
  const description =
    typeof raw.description === "string" ? raw.description.trim().slice(0, 240) : "";
  const id =
    typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim().slice(0, 80)
      : `skill_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`;

  return {
    id,
    title: title.slice(0, 80),
    description,
    mode,
    isBuiltIn: Boolean(raw.isBuiltIn),
    promptTemplate: promptTemplate.slice(0, 4000)
  };
}

/**
 * Load saved skills from chrome.storage.local, seeding the 4 defaults on first run.
 * @returns {Promise<Array<Object>>}
 */
export async function loadSavedSkills() {
  const data = await chrome.storage.local.get(SKILLS_STORAGE_KEY);
  const stored = data[SKILLS_STORAGE_KEY];

  if (!Array.isArray(stored)) {
    const seeded = DEFAULT_SKILLS.map((s) => ({ ...s }));
    await chrome.storage.local.set({ [SKILLS_STORAGE_KEY]: seeded });
    return seeded;
  }

  const valid = [];
  for (let i = 0; i < stored.length; i++) {
    try {
      valid.push(validateSkillObject(stored[i], i));
    } catch {
      // Skip corrupted entries gracefully
    }
  }
  return valid;
}

/**
 * Persist the full skills array to chrome.storage.local.
 * @param {Array<Object>} skills
 * @returns {Promise<Array<Object>>}
 */
async function saveSkillsList(skills) {
  const capped = skills.slice(0, MAX_SKILLS_COUNT);
  await chrome.storage.local.set({ [SKILLS_STORAGE_KEY]: capped });
  return capped;
}

/**
 * Add a new custom skill.
 * @param {{ title: string, description?: string, mode?: "chat"|"agent", promptTemplate: string }} input
 * @returns {Promise<Array<Object>>}
 */
export async function addCustomSkill(input) {
  const current = await loadSavedSkills();
  const nextSkill = validateSkillObject(
    {
      ...input,
      id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      isBuiltIn: false
    },
    current.length
  );
  return saveSkillsList([...current, nextSkill]);
}

/**
 * Delete a skill by ID.
 * @param {string} skillId
 * @returns {Promise<Array<Object>>}
 */
export async function deleteSavedSkill(skillId) {
  const current = await loadSavedSkills();
  const filtered = current.filter((s) => s.id !== skillId);
  return saveSkillsList(filtered);
}

/**
 * Restore the 4 built-in default skills (preserving custom skills).
 * @returns {Promise<Array<Object>>}
 */
export async function resetDefaultSkills() {
  const current = await loadSavedSkills();
  const builtInIds = new Set(DEFAULT_SKILLS.map((s) => s.id));
  const customOnly = current.filter((s) => !builtInIds.has(s.id) && !s.isBuiltIn);
  return saveSkillsList([...DEFAULT_SKILLS.map((s) => ({ ...s })), ...customOnly]);
}

/**
 * Serialize saved skills to a pretty JSON string for export.
 * @returns {Promise<string>}
 */
export async function exportSkillsToJson() {
  const skills = await loadSavedSkills();
  return JSON.stringify(
    {
      schema: "sahayak-skills-v1",
      exportedAt: new Date().toISOString(),
      skills
    },
    null,
    2
  );
}

/**
 * Parse, strictly validate, and merge/import skills from a JSON string (EC-902).
 * @param {string} rawJsonText
 * @returns {Promise<{ skills: Array<Object>, importedCount: number }>}
 */
export async function importSkillsFromJson(rawJsonText) {
  let parsed;
  try {
    parsed = JSON.parse(String(rawJsonText ?? ""));
  } catch {
    throw new Error("Invalid JSON file. Please select a valid Sahayak skills JSON export.");
  }

  const candidateList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.skills)
    ? parsed.skills
    : null;

  if (!candidateList) {
    throw new Error('JSON must be an array of skills or an object with a "skills" array.');
  }

  if (candidateList.length === 0) {
    throw new Error("The imported JSON file contains no skills.");
  }

  const validated = candidateList
    .slice(0, MAX_SKILLS_COUNT)
    .map((item, idx) => validateSkillObject(item, idx));

  const current = await loadSavedSkills();
  const byId = new Map(current.map((s) => [s.id, s]));
  for (const item of validated) {
    byId.set(item.id, item);
  }

  const merged = await saveSkillsList(Array.from(byId.values()));
  return { skills: merged, importedCount: validated.length };
}

/**
 * Interpolate `{page_context}` and `{user_profile}` variables in a skill template.
 * @param {string} template
 * @param {{ pageContext?: string, userProfile?: string }} [vars]
 * @returns {string}
 */
export function interpolateSkillTemplate(template, { pageContext = "", userProfile = "" } = {}) {
  return String(template || "")
    .replace(/\{page_context\}/gi, pageContext || "(No page context available)")
    .replace(/\{user_profile\}/gi, userProfile || "(No saved profile details)");
}
