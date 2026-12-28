// services/profile_storage.js — Profile Memory Storage (Phase 4 / Task 4.1)
// Stores user profile in chrome.storage.session (never synced or sent to analytics).

export const PROFILE_STORAGE_KEY = "sahayakUserProfile";

export const DEFAULT_PROFILE = {
  fullName: "",
  email: "",
  phone: "",
  organization: "",
  degree: "",
  graduationYear: "",
  skills: "",
  portfolioUrl: "",
  githubUrl: "",
  linkedinUrl: "",
  includeInPrompts: true,
  updatedAt: null
};

const PROFILE_FIELD_LABELS = [
  ["fullName", "Full Name"],
  ["email", "Email"],
  ["phone", "Phone"],
  ["organization", "College / Organization"],
  ["degree", "Degree"],
  ["graduationYear", "Graduation Year"],
  ["skills", "Skills"],
  ["portfolioUrl", "Portfolio URL"],
  ["githubUrl", "GitHub URL"],
  ["linkedinUrl", "LinkedIn URL"]
];

/**
 * Normalize raw profile input into a clean object.
 * @param {Object} raw
 * @returns {Object}
 */
export function normalizeProfile(raw = {}) {
  const normalized = { ...DEFAULT_PROFILE };
  for (const [key] of PROFILE_FIELD_LABELS) {
    normalized[key] = typeof raw[key] === "string" ? raw[key].trim() : "";
  }
  normalized.includeInPrompts =
    typeof raw.includeInPrompts === "boolean" ? raw.includeInPrompts : true;
  normalized.updatedAt = raw.updatedAt || null;
  return normalized;
}

/**
 * Load the session-stored user profile from chrome.storage.session.
 * @returns {Promise<Object>}
 */
export async function loadUserProfile() {
  const data = await chrome.storage.session.get(PROFILE_STORAGE_KEY);
  return normalizeProfile(data[PROFILE_STORAGE_KEY] || {});
}

/**
 * Save user profile in chrome.storage.session.
 * @param {Object} profileInput
 * @returns {Promise<Object>}
 */
export async function saveUserProfile(profileInput) {
  const normalized = normalizeProfile({
    ...profileInput,
    updatedAt: Date.now()
  });
  await chrome.storage.session.set({ [PROFILE_STORAGE_KEY]: normalized });
  const data = await chrome.storage.session.get(PROFILE_STORAGE_KEY);
  const stored = data?.[PROFILE_STORAGE_KEY];
  if (!stored || stored.updatedAt !== normalized.updatedAt) {
    throw new Error("Profile was not written to chrome.storage.session.");
  }
  return normalizeProfile(stored);
}

/**
 * Clear stored profile fields while preserving default structure.
 * @returns {Promise<Object>}
 */
export async function clearUserProfile() {
  const cleared = { ...DEFAULT_PROFILE, updatedAt: null };
  await chrome.storage.session.set({ [PROFILE_STORAGE_KEY]: cleared });
  return cleared;
}

/**
 * Format non-empty profile fields for LLM form-fill prompts when enabled.
 * Returns null if disabled or if no fields are populated (EC-906).
 * @param {Object} [profile]
 * @returns {Promise<string|null>}
 */
export async function getProfileForPrompts(profile = null) {
  const effective = profile ? normalizeProfile(profile) : await loadUserProfile();
  if (!effective.includeInPrompts) return null;

  const lines = [];
  for (const [key, label] of PROFILE_FIELD_LABELS) {
    if (effective[key]) {
      lines.push(`${label}: ${effective[key]}`);
    }
  }

  return lines.length > 0 ? lines.join("\n") : null;
}
