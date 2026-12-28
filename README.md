# Sahayak — AI Browser Assistant (Chrome Manifest V3)

**Sahayak** is a context-aware, human-in-the-loop Chrome Side Panel AI assistant built on **Manifest V3**. It reads webpages and public YouTube videos, answers grounded questions, analyzes tab screenshots, and assists with step-by-step web form interactions under strict deterministic safety rails and explicit user approval.

---

## Key Capabilities

### 1. The Eyes — Web & Video Perception
- **Structured Article Summarizer**: Extracts clean article text via Mozilla Readability (`lib/readability.js`) and generates a 3-part summary (**TL;DR**, **5 Key Points**, **Action Items / Next Steps**).
- **Public YouTube Summarizer**: Parses public caption tracks (`services/youtube_parser.js`) and renders clickable timestamps that seek the active `<video>` player.
- **English / Hinglish Toggle**: Switch responses dynamically between English and Romanized conversational Hinglish (`EN | HI`).

### 2. The Brain — Grounded Chat & Multimodal Vision
- **Grounded Page Chat**: Strictly anchored to the active page's extracted text so the model refuses ungrounded questions rather than hallucinating.
- **Right-Click Context Menus**: Highlight text on any page and choose **Explain with Sahayak**, **Translate selection (Hinglish/Hindi)**, or **Draft reply from this**.
- **Screenshot & Ask**: Capture the visible tab (`chrome.tabs.captureVisibleTab`) with optional crop selection and ask multimodal questions.
- **Multi-Tier Resilience**: Exponential backoff on HTTP 429 rate limits with automatic fallback to **Groq** (`llama-3.3-70b-versatile`) when configured.

### 3. The Hands — Interactive Element Scanner & Controlled Agent
- **Interactive DOM Scanner & Numbered Badges**: Tags visible interactive elements (`data-sahayak-id`) across the DOM and open Shadow DOM, rendering high-contrast numbered badges.
- **Find It for Me**: Natural language element locator that scrolls the target element into view and pulses its badge red without firing any click.
- **Step-by-Step Agent Loop**: Proposes one structured JSON action at a time (`click`, `type`, `select`, `scroll`, `done`) with a **Human-in-the-Loop** control card (**Approve Step**, **Skip Step**, **Stop Task**).
- **MV3 State Recovery**: Persists active task state in `chrome.storage.session` so ephemeral service worker restarts never lose progress.

### 4. Memory, Safety Rails & Auditability
- **Local Profile Memory**: Store personal details (name, email, college, links, skills) strictly in `chrome.storage.local` for form-filling prompts.
- **One-Click Saved Skills**: Built-in and custom prompt templates with `{page_context}` / `{user_profile}` variables and JSON import/export.
- **Deterministic Code-Level Safety Rails**:
  - **Domain & Path Blocker**: Blocks scanning and agent execution on banking, payment, UPI, and checkout URLs (`content/safety_guard.js`, `services/safety_guard.js`) with a red warning banner in the Side Panel.
  - **Sensitive Field Blocker**: Excludes `<input type="password">`, CSS-masked `-webkit-text-security` fields, sensitive financial/auth fields (`otp`, `cvv`, `cardnumber`, `pin`, etc.), and split multi-box OTP/2FA inputs from badge assignment and the Action Map.
- **Chronological Audit Log**: Records every proposed step, target label, rationale, and user decision (`APPROVED`, `SKIPPED`, `STOPPED`, `FAILED`) in `chrome.storage.local` (`sahayak_audit_log`, 200-entry FIFO buffer, 30-day retention) with **Export Audit CSV** and **Clear Log**.

---

## Architecture Overview

```text
+-------------------------------------------------------------------+
|  Side Panel UI (sidepanel/)                                       |
|  Settings | Summary | Chat | Actions | Profile & Skills | Audit   |
+---------------------------------+---------------------------------+
                                  | chrome.runtime / storage
+---------------------------------v---------------------------------+
|  Background Service Worker (background/)                          |
|  - Agent Loop Orchestrator (chrome.storage.session)               |
|  - Context Menus & Tab Screenshot Capture                         |
+---------------------------------+---------------------------------+
                                  | chrome.tabs / scripting
+---------------------------------v---------------------------------+
|  Content Scripts (content/)                                       |
|  - safety_guard.js (Domain, Password, CSS-Mask & OTP Blocker)     |
|  - dom_extractor.js (Readability.js)                              |
|  - element_scanner.js & badge_overlay.js                          |
|  - action_executor.js (React/Vue/Angular Native Setter Dispatch)  |
+-------------------------------------------------------------------+
```

---

## Quickstart (Load Unpacked in Chrome)

1. Download or clone this repository (or extract `sahayak-v1.0.0.zip`).
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the project root folder (containing `manifest.json`).
5. Click the **Sahayak** toolbar icon to open the Side Panel.
6. In **Settings**, paste your **Google Gemini API Key** (and optionally a **Groq API Key** for fallback) and click **Test Connection**.

Release builds are packaged as `sahayak-v1.0.0.zip` (production extension files only: no docs, tests, git metadata, or local secrets). Unzip it and load that folder the same way.

---

## Step-by-Step Tutorial

Open any normal webpage, click the Sahayak toolbar icon, and use the side-panel tabs from left to right.

```text
Settings  ->  Summary / Chat  ->  Actions  ->  Profile  ->  Audit
   |              |                 |            |           |
 API keys     page reading      approve one   local form   CSV of every
 + EN/HI      + questions       step at a     memory       decision
                                time
```

### 1. Connect your key

1. Open **Settings**.
2. Paste a Google Gemini API key. Add a Groq key only if you want the free-tier fallback.
3. Click **Test Connection** and wait for a success state before summarizing or chatting.

The **EN | HI** toggle in the header switches later summaries and chat replies between English and Hinglish.

### 2. Summarize a page or a public YouTube video

1. Open an article or a public YouTube video in the active tab.
2. Open **Summary** and generate the summary.
3. Read the three sections: **TL;DR**, **5 Key Points**, and **Action Items / Next Steps**.
4. On YouTube, click a timestamp in the summary to seek the video.

### 3. Ask a grounded question

1. Stay on the same tab and open **Chat**.
2. Ask something that is answerable from the page text.
3. Questions that are not on the page are refused instead of guessed.

You can also highlight text on the page, right-click, and choose **Explain with Sahayak**, **Translate selection**, or **Draft reply from this**.

### 4. Run a human-approved action

1. Open a normal form page (not a bank, payment, or checkout site).
2. Open **Actions**.
3. Use **Find It for Me** to highlight an element, or start a multi-step task.
4. Review the single proposed step. Click **Approve Step**, **Skip Step**, or **Stop Task**.
5. Nothing is clicked or typed until you approve that step.

### 5. Fill from your local profile

1. Open **Profile** and save your name, email, college, links, and skills.
2. Leave **Include profile data in form-fill prompts** on.
3. Run the built-in **Fill Form from Profile** skill from the skills library on the same tab.
4. Approve each proposed fill in **Actions**.

Custom skills can use `{page_context}` and `{user_profile}`. **Export Skills (JSON)** and **Import Skills (JSON)** round-trip the library.

### 6. Review the audit trail

1. Open **Audit**.
2. Filter by URL, element, value, or reason, or by decision (`APPROVED`, `SKIPPED`, `STOPPED`, `FAILED`).
3. Use **Export Audit CSV** to download the visible set, or **Clear Log** (confirm within 3 seconds) to wipe `sahayak_audit_log`.

Each row stores `timestamp`, `url`, `step`, `action`, `elementLabel`, `value`, `reason`, and `userDecision`. The log keeps the newest 200 events for 30 days.

### What you should see when safety rails fire

| You open or target | What Sahayak does |
|---|---|
| A bank, UPI, PayPal, or checkout URL | Red warning in the side panel. Scanner and agent stay off. |
| A password, CVV, card, PIN, or OTP field | That field gets no badge and is left out of the action map. |
| A button labeled submit, pay, buy, delete, transfer, or order | A second confirmation is required before the click runs. |

Animated GIFs are not bundled in this repository. The flows above match the side-panel labels you will see after loading the unpacked extension.

---

## Security & Privacy Model

- **Zero Developer Backend**: Sahayak runs 100% client-side in your browser. Requests go directly from your browser to the Google Gemini API (or Groq API) using your own API keys.
- **Local-Only Storage**: API keys, user profile, saved skills, and the audit log are stored exclusively in `chrome.storage.local` on your device.
- **Deterministic Guardrails**: Safety checks for banking/payment domains, passwords, and OTP fields are enforced in native JavaScript before any AI prompt or DOM action runs.
- **Human-in-the-Loop**: No click, type, or select action executes without an explicit click on **Approve Step**.
