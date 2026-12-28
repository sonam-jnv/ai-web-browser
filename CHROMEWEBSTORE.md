# Chrome Web Store Listing & Privacy Disclosures — Sahayak

## Store Listing Metadata

- **Name**: Sahayak - AI Browser Assistant
- **Version**: 1.0.0
- **Category**: Productivity
- **Language**: English (with built-in English / Hinglish output toggle)
- **Short Description (<= 132 chars)**:
  Context-aware AI side-panel assistant for webpage summaries, YouTube notes, grounded chat, and human-approved form assistance.

### Detailed Description

Sahayak is a privacy-first, Bring-Your-Own-Key (BYOK) AI assistant built for the Chrome Side Panel (Manifest V3).

**Key Features:**
- **Instant Webpage & YouTube Summaries**: Extract clean article content with Mozilla Readability or parse public YouTube captions into clickable timestamped notes.
- **Grounded Page Chat**: Ask questions strictly grounded in the active webpage, or right-click any highlighted text to Explain, Translate, or Draft a Reply.
- **Screenshot & Ask**: Capture the visible tab (with optional crop) and ask multimodal questions.
- **Human-in-the-Loop Element Scanner & Agent**: Visually tag interactive elements with numbered badges, locate elements by description, and review every proposed form action one step at a time (**Approve**, **Skip**, or **Stop**).
- **Deterministic Safety Rails**: Automatically blocks banking, payment, and checkout domains as well as password, card, and OTP/2FA fields from AI scanning or automation.
- **Local Profile, Skills & Audit Log**: Save reusable prompt templates and review a chronological audit log of every agent step and user decision, with CSV export.

---

## Permissions Justification

| Permission / Host | Justification |
|---|---|
| `sidePanel` | Hosts the Sahayak assistant UI inside Chrome's native side panel (`sidepanel/sidepanel.html`). |
| `storage` | Stores user-provided API keys, language preference, local profile, saved skills, and the audit log in `chrome.storage.local`, and transient agent task state in `chrome.storage.session`. |
| `tabs` | Queries the active tab URL/title to route summarization, chat grounding, screenshot capture (`captureVisibleTab`), and restricted-domain safety checks. |
| `scripting` | Dynamically injects content scripts (`dom_extractor.js`, `safety_guard.js`, `element_scanner.js`, `badge_overlay.js`, `action_executor.js`) when the user triggers a scan, summary, or approved action from the side panel. |
| `contextMenus` | Registers right-click selection actions (*Explain with Sahayak*, *Translate selection*, *Draft reply from this*). |
| `<all_urls>` | Allows the user to summarize, chat with, or scan elements on any public webpage they visit (excluding internal `chrome://` pages, Chrome Web Store, and restricted financial/checkout domains). |

---

## Privacy & Data Handling Disclosures

1. **No Developer Servers or Analytics**: Sahayak does not operate any backend server, telemetry, or third-party analytics.
2. **Bring Your Own Key (BYOK)**: Users supply their own Google Gemini API key (and optional Groq API key). Prompts and page excerpts/screenshots are sent directly from the user's browser over HTTPS to the user's chosen AI provider only when the user triggers an action.
3. **Local-Only Persistence**: Profile fields, saved skills, settings, and the audit log remain strictly on the user's device in `chrome.storage.local`.
4. **Sensitive Data Protection**: Password inputs, CSS-masked password fields, payment card/CVV fields, OTP/2FA boxes, and banking/payment/checkout domains are deterministically excluded in code before any data is sent to an AI model.
5. **Human Approval**: Clicks, typing, and selects run only after the user presses **Approve Step**. High-risk labels (submit, pay, buy, delete, transfer, order) require a second confirmation.

---

## Single Purpose

Sahayak is a side-panel assistant that reads the active tab and, only after the user approves each step, helps fill ordinary web forms. It is not a general automation or password manager.

## Chrome Web Store Privacy Form

| Question | Answer |
|---|---|
| Do you collect user data? | No data is sent to the developer. Optional page text, profile fields included in a prompt, and screenshots are sent only to the AI provider the user configured, and only when the user runs an action. |
| Authentication | None. The user pastes their own Gemini (and optional Groq) API key. |
| Data stored on device | API keys, language preference, profile, skills, and audit log in `chrome.storage.local`. Active agent task state in `chrome.storage.session`. |
| Data sold or used for advertising | No. |
| Remote code | No. All extension code is packaged locally. CSP is `script-src 'self'`. |

## Distribution Package

Ship `sahayak-v1.0.0.zip` as the store upload. It contains `manifest.json`, `background/`, `content/`, `icons/`, `lib/`, `services/` (excluding local `dev_secrets.js`), and `sidepanel/`. It excludes markdown docs, tests, `.git`, `.env`, and the Chrome dev profile.
