# Sahayak: Chrome Side-Panel AI Agent — Project Specification & Problem Statement

---

## 1. Project Overview

**Sahayak** is a Chrome side-panel AI agent designed to understand the page currently open in the browser and help the user act on it safely. It combines deep browser context understanding with controlled browser interaction, maintaining a strict human-in-the-loop architecture.

### Key Capabilities
- **Article & Video Summarisation:** Summarise web articles and public YouTube videos in English or Hinglish.
- **Grounded Page Chat:** Chat directly with the active webpage, strictly answering from the page context without hallucination.
- **Quick Selection Actions:** Explain, translate, or draft replies directly from selected page content.
- **Visual Screen Understanding:** Read and answer questions about visible screen content (charts, diagrams, visual errors) via tab screenshots.
- **Interactive Element Detection:** Detect interactive page elements (buttons, links, inputs, dropdowns, checkboxes).
- **Numbered Action Map:** Overlay numbered badges on detected elements and produce a compact, structured representation for AI reasoning.
- **Controlled Browser Execution:** Propose one action at a time and execute only after explicit user approval.
- **Local Profile Memory:** Store user profile data locally to streamline form fills, drafts, and custom one-click skills.
- **Deterministic Safety Rails:** Block actions on banking, payment, and sensitive fields (passwords, OTPs, cards).
- **Free-Tier Architecture:** Built to run locally as a Chrome extension using free-tier tools wherever possible.

**Delivery Timeline:** 4-week structured build resulting in a safe, installable Chrome extension distributed via a public GitHub release.

---

## 2. Problem Statement

Most modern AI assistants excel at explaining concepts and synthesizing information, but remain completely disconnected from the browser context where actual work happens. Users are forced into tedious, repetitive workflows:
1. Manually copying text into external chatbots.
2. Explaining what page they are viewing and what context matters.
3. Identifying specific fields or buttons on complex interfaces.
4. Manually performing every browser step themselves.

Existing browser automation agents attempt to solve this, but suffer from significant drawbacks:
- They are often expensive and locked behind paid tiers.
- They are unavailable or impractical for everyday users.
- They operate with excessive autonomy, creating severe risks when dealing with personal data, credentials, financial details, or consequential browser clicks.

### The Solution: Sahayak
Sahayak bridges understanding and action while keeping the user firmly in charge:
- Understands current page content and layout.
- Reasons about visible and interactive elements through structured action maps.
- Proposes **one step at a time** with a clear explanation.
- Waits for explicit human approval before any action is executed.
- Hard-codes safety and privacy guardrails to block interactions on sensitive domains or protected inputs.

---

## 3. Primary Goal

At the conclusion of the four-week build, a user must be able to open Sahayak in the Chrome side panel on any supported page and execute the following 10 end-to-end workflows:

1. **Summarise Content:** Ask Sahayak to summarise the current article or a public YouTube link.
2. **Language Switching:** Seamlessly toggle output between English and Hinglish.
3. **Ask Follow-Up Questions:** Engage in interactive chat grounded solely in the active page context.
4. **Quick Context Actions:** Use quick actions including *Explain*, *Translate*, and *Draft a reply* from highlighted text.
5. **Visual Q&A:** Inquire about visible non-text content (graphs, UI elements, layouts) using targeted screenshots.
6. **Task Delegation:** Assign browser tasks such as completing a practice application form or finding specific information.
7. **Action Review:** Review each proposed action with options to **Approve**, **Skip**, or **Stop**.
8. **Controlled Execution:** Ensure Sahayak executes only user-approved actions.
9. **Audit Trail:** Review a transparent action log showing proposed actions, rationale, and user decisions.
10. **Memory & Saved Skills:** Leverage locally stored profile information and execute one-click saved skills.

> **Core Philosophy:** Sahayak is not a fully autonomous bot. It is an intelligent agent strictly governed by user consent.

---

## 4. Target Platform and Core Stack

### Browser Architecture
- **Target Browser:** Google Chrome on desktop.
- **Extension Standard:** Manifest V3 (MV3).
- **User Interface:** Chrome Side Panel API (`chrome.sidePanel`).
- **Page Interaction:** Content scripts and `chrome.scripting`.
- **Visual Capture:** `chrome.tabs.captureVisibleTab`.
- **Contextual Shortcuts:** `chrome.contextMenus` for right-click workflows.
- **Storage:** `chrome.storage.local` for local memory, settings, and profile data.

### Development Environment
- **Primary IDE:** Cursor (leveraging AI-assisted development workflows).

### AI and Content Processing
- **Default Model:** Gemini Flash-Lite (low latency, cost-effective for everyday queries).
- **Advanced Model:** Gemini Flash (higher reasoning capacity for complex screenshots and decisions).
- **Fallback Provider:** Groq free tier (fast text-only resilience fallback).
- **Video Input:** Gemini public YouTube URL input for supported public video summarisation.
- **DOM & Article Parsing:** Mozilla Readability.js for clean article extraction.

### Distribution
- **Source Repository:** Public GitHub repository.
- **Releases:** GitHub Releases packaging installable extension ZIPs (`Load unpacked`).
- **Web Presence:** GitHub Pages landing page.

---

## 5. Four-Week Build Plan

### Week 1 — The Eyes: Read the Web

**Objective:** Establish the Chrome extension foundation and equip Sahayak with web reading and summarisation capabilities.

#### Required Features
1. **Chrome Extension Foundation**
   - Manifest V3 configuration with appropriate permissions.
   - Side-panel UI shell.
   - Background service worker.
   - Settings view for user-provided Gemini API key storage.
   - Functional installation via Chrome's `Load unpacked` developer mode.
2. **First AI Interaction**
   - User highlights text on an active page.
   - Sahayak explains the selected text in clear, plain language inside the side panel.
3. **Article Summarisation**
   - Clean DOM extraction using Readability.js (stripping ads, navigation, headers/footers).
   - Structured summary format:
     - **TL;DR:** One-line executive summary.
     - **Key Points:** Exactly 5 bullet points.
     - **Action Items / Next Steps:** What to do next.
4. **Public YouTube Summarisation**
   - Process supported public YouTube URLs.
   - Produce structured summaries with chapter notes and clickable timestamps that jump directly to video timestamps.
   - *Scope boundary:* Excludes private and unsupported video content.
5. **Language Toggle**
   - Instant language switching between **English** and **Hinglish**.

#### Acceptance Criteria
- [ ] Extension loads without warnings in Chrome (`Load unpacked`).
- [ ] Side panel renders properly alongside normal webpages.
- [ ] API keys are configured via user settings without hard-coding.
- [ ] Selected text can be explained on demand.
- [ ] Articles extract cleanly and generate structured summaries (TL;DR, 5 points, next steps).
- [ ] Public YouTube links generate summaries with timestamps.
- [ ] English/Hinglish toggle works dynamically across summaries and explanations.

#### Optional Stretch Goal
- On-device/offline summarisation using Chrome's built-in AI APIs if local hardware and browser version support it.

---

### Week 2 — The Brain: Understand the Page and the Screen

**Objective:** Transform the side panel into an intelligent, context-aware assistant capable of reasoning over DOM content and screen visuals.

#### Required Features
1. **Page Chat**
   - Conversational chat interface using the active page DOM as ground-truth context.
   - Strict hallucination prevention: answers must be grounded in page content.
   - Explicit fallback behavior: state clearly when information is missing from the page.
   - Persistent active session history.
   - Streaming responses in the side panel where supported.
2. **Right-Click AI Actions**
   - Native Chrome context menu integration:
     - **Explain this:** Clarify dense language and technical jargon.
     - **Translate:** Translate selection to Hindi or specified languages.
     - **Draft a reply:** Generate contextual replies for emails, social feeds, and discussion threads.
   - Route all results directly into the active side-panel view.
3. **Screenshot-and-Ask**
   - Capture visible browser tab content via `chrome.tabs.captureVisibleTab`.
   - Provide visual analysis for non-textual content (charts, plots, error dialogues, complex forms).
   - Allow user to crop or focus requests on specific visual areas before sending to the model.
4. **Free-Tier Resilience**
   - Robust rate-limiting detection (e.g., HTTP 429).
   - Exponential backoff and retry strategy.
   - Dynamic model tiering (Gemini Flash-Lite as default; Gemini Flash for complex tasks).
   - Text fallback to Groq free tier when Gemini limits are reached.
   - User-friendly error messaging preventing extension crashes.

#### Acceptance Criteria
- [ ] Users can chat fluidly with page content.
- [ ] Chat answers remain strictly grounded in current page data.
- [ ] Context menu actions (*Explain*, *Translate*, *Draft*) trigger properly and display in the side panel.
- [ ] Users can capture screenshots and receive accurate multimodal visual answers.
- [ ] API errors and 429 rate limits fail gracefully with clear recovery options.

---

### Week 3 — The Hands: Act With User Approval

**Objective:** Empower Sahayak with safe browser navigation and interaction capabilities governed by human approval.

#### Required Features
1. **Interactive Element Scanner**
   - Content script scanning for actionable elements:
     - Buttons (`<button>`, `[role="button"]`, submit inputs).
     - Links (`<a>`).
     - Text inputs (`<input type="text|email|search|tel|url">`).
     - Textareas (`<textarea>`).
     - Dropdowns (`<select>`).
     - Checkboxes & Radio buttons (`<input type="checkbox|radio">`).
   - Assign stable numerical identifiers to each detected element during the active page state.
2. **Numbered Action Map**
   - Render visible numbered badge overlays on detected elements.
   - Compile a lightweight, token-efficient JSON action map representing elements, types, text labels, and locations.
3. **Find It for Me**
   - Natural language element search (e.g., *"Where do I upload my resume?"*).
   - Highlight the identified element badge without clicking.
   - Structured JSON output format for element matches.
4. **Controlled Agent Loop**
   - Step-by-step loop execution:
     1. Ingest page state.
     2. Compile/refresh numbered action map.
     3. Request the single next action from AI.
     4. Receive response in strict structured JSON.
     5. Present proposed action, element number, and one-line rationale to the user.
     6. Await human decision: **Approve**, **Skip**, or **Stop**.
     7. Execute only approved actions via content script.
     8. Capture updated page state and repeat until complete or halted.
   - Supported actions: `click`, `type`, `select`, `scroll`, `done`.
   - Action payload requirements:
     - `action`: Type of action.
     - `element_id`: Target element number (when applicable).
     - `value`: Input text/selection value (when applicable).
     - `reason`: One-line justification.
5. **Agent Controls & Resilience**
   - Configurable maximum step threshold (e.g., 10–15 steps).
   - Prominent immediate Stop button / kill switch.
   - Skip option to bypass unwanted steps.
   - Dry-run mode: highlight target elements without firing browser events.
   - State persistence in `chrome.storage.local` to survive service worker lifecycle terminations.
   - Full audit trail logging proposed steps, reasons, and user actions.
6. **Practice Tasks**
   - Multi-step internship application form-filling from instructions.
   - E-commerce search, filtering, and item selection.
   - Multi-page data extraction and structured compilation.

#### Acceptance Criteria
- [ ] Interactive elements detected and badged reliably across diverse DOM structures.
- [ ] Natural language search highlights correct elements accurately.
- [ ] Model decisions conform strictly to validated JSON schemas.
- [ ] Zero browser actions occur without user approval.
- [ ] Approve, Skip, Stop, step limits, and dry-run modes function correctly.
- [ ] Workflow state survives service-worker sleep and wake cycles.
- [ ] Complete chronological action logs are retained.
- [ ] Successfully completes at least two practice errands under step-by-step human approval.

---

### Week 4 — Memory, Safety, and Shipping

**Objective:** Add local personalization, rigid safety restrictions, and package Sahayak for public release.

#### Required Features
1. **Local Profile Memory**
   - Secure local storage (`chrome.storage.local`) never synced to external servers.
   - Configurable fields:
     - Full Name
     - College / Organization
     - Skills & Qualifications
     - Social / Portfolio URLs
     - Preferred Language (English / Hinglish)
     - Preferred Tone (Formal, Casual, Concise)
   - Auto-populate forms, drafts, and personalized prompts using saved profile attributes.
2. **One-Click Saved Skills**
   - Reusable prompt templates:
     - *Exam Notes*
     - *Explain in Hinglish*
     - *Reply Politely to Email*
     - *Fill Form from Profile*
   - Import and export capabilities via JSON files.
3. **Safety Rails & Restrictions**
   - **Deterministic Domain Blocking:** Reject all agent interactions on banking, payment, and UPI portals.
   - **Sensitive Field Protection:** Hardcoded blocking of `type="password"`, OTP inputs, and credit card number/CVV fields.
   - **Elevated Confirmation:** Explicit secondary warning prompts prior to clicking irreversible buttons (*Submit*, *Pay*, *Send*, *Delete*).
   - **Kill Switch:** Immediate halt mechanism accessible at all times.
   - **Credential Hygiene:** Strict `.gitignore` enforcement keeping API keys out of repositories.
   - **Privacy Guard:** Prohibit transmitting sensitive intranet/document pages to third-party endpoints.
   - **Scope Boundaries:** Disallow automation of authentications, CAPTCHAs, payments, and OTP handoffs.
4. **Public Packaging & Distribution**
   - Public GitHub repository with clean history.
   - Comprehensive `README.md` with visual architecture diagrams and installation guide.
   - High-quality screenshots demonstrating key extension workflows.
   - Packaged release ZIP under GitHub Releases for one-click download and `Load unpacked` setup.
   - Single-page project website on GitHub Pages.

#### Acceptance Criteria
- [ ] Local user profile operates without external network leaks.
- [ ] Reusable skills can be executed, imported, and exported.
- [ ] Deterministic safety checks prevent actions on restricted fields and financial sites.
- [ ] Irreversible actions trigger secondary confirmation modals.
- [ ] Repository is clean, thoroughly documented, and free of sensitive credentials.
- [ ] Release ZIP installs cleanly and runs on fresh Chrome installations.
- [ ] Live GitHub Pages site showcases the project.

---

## 6. Functional Requirements

| ID | Requirement | Description |
|---|---|---|
| **FR-1** | **Side Panel Interface** | Sahayak runs primarily inside Chrome's Side Panel, staying accessible alongside active web navigation. |
| **FR-2** | **Settings & Credentials** | Provides an intuitive configuration panel for API keys, model preferences, and defaults. |
| **FR-3** | **Content Extraction** | Utilizes Mozilla Readability.js to isolate useful body text from boilerplate headers, footers, and advertisements. |
| **FR-4** | **Summarisation Engine** | Generates structured summaries (TL;DR, 5 bullet points, next steps) with English/Hinglish language options. |
| **FR-5** | **Grounded Page Chat** | Answers queries strictly using active page content; rejects ungrounded hallucinations and indicates missing data. |
| **FR-6** | **Visual Understanding** | Captures tab screenshots to reason about charts, diagrams, visual formatting, and error messages. |
| **FR-7** | **Structured Decision Making** | Agent decisions are emitted in strict, schema-validated JSON format for deterministic execution. |
| **FR-8** | **Human-in-the-Loop Approval**| Every single browser action mandates explicit human consent (**Approve** / **Skip** / **Stop**) before triggering. |
| **FR-9** | **Local Profile Memory** | Stores user identity, background details, and preferences locally using `chrome.storage.local`. |
| **FR-10**| **Code-Level Safety Rails** | Safety constraints are enforced in native extension code (not solely relying on LLM system prompts). |

---

## 7. Non-Functional Requirements

### Reliability
- Gracefully handle API rate limits (HTTP 429) and network dropouts without crash loops.
- Restore agent workflow state across service worker idle deactivations.
- Strictly validate and sanitize LLM output before passing instructions to content scripts.

### Privacy
- Never commit API keys or private tokens to source control.
- Retain all personal profile data and browsing history solely within local browser storage.
- Never transmit sensitive, authenticated, or financial page data to remote AI endpoints.

### Safety
- Deterministic, client-side guards block interactions with passwords, payment forms, and OTPs.
- Provide a persistent, visible, zero-latency Stop kill switch during all agent operations.

### Cost Efficiency
- Built entirely to leverage free-tier models (Gemini 1.5 Flash-Lite / Flash, Groq free tier).
- Stronger or paid models remain optional user-configured upgrades.

### Usability
- Centralize all primary features within the side panel layout.
- Present plain-language, actionable error messages to non-technical users.
- Display exact action descriptions, target elements, and rationale clearly prior to action approval.

---

## 8. Out of Scope

The following items are explicitly outside the project scope:
- Mobile browser support (Android, iOS).
- Fully autonomous execution loops operating without user approval.
- Automated banking, UPI, or payment transactions.
- Automated login or credential submissions.
- Interacting with or bypassing OTPs and 2FA challenges.
- Direct entry into password, CVV, or cardholder data fields.
- Transmitting private personal email, confidential intranet, or private banking pages to third-party models.
- Running autonomous automation across arbitrary, unvetted external sites for critical tasks.
- Official Chrome Web Store publishing (GitHub Release via `Load unpacked` is the target deliverable).

---

## 9. Definition of Done

Sahayak is considered complete and production-ready when a new user can install the packaged extension from GitHub Releases via `Load unpacked`, configure their personal Gemini API key, and successfully complete the following checklist on a live webpage:

1. [ ] Generate a structured summary of a standard article.
2. [ ] Generate a structured summary of a public YouTube video with timestamp links.
3. [ ] Toggle summaries between English and Hinglish seamlessly.
4. [ ] Chat with the current webpage with grounded, factual responses.
5. [ ] Execute *Explain*, *Translate*, and *Draft Reply* from highlighted text.
6. [ ] Ask a visual question about an on-screen chart or error using screenshot capture.
7. [ ] Ask Sahayak to locate an interactive element and verify the badge highlighting.
8. [ ] Assign a multi-step task and review proposed actions one step at a time.
9. [ ] Approve, skip, or halt steps with real-time feedback.
10. [ ] Inspect the complete audit trail in the action log.
11. [ ] Successfully populate a form using local profile memory and execute a saved skill.
12. [ ] Verify that restricted pages (banking, passwords, payment fields) are deterministically blocked by safety rails.

---

## 10. Recommended Cursor Execution Order

Build the extension incrementally in thin, vertically integrated slices. Test each slice thoroughly on real webpages before advancing to subsequent stages:

1. **Extension Shell & UI:** Configure Manifest V3, side panel registration, and settings page.
2. **Gemini Text Integration:** Establish basic Gemini API client with API key storage.
3. **Article Extraction & Summary:** Integrate Readability.js and implement the 3-part structured summary template.
4. **Public YouTube Summary:** Add video URL detection, Gemini video processing, and clickable timestamp generation.
5. **Language Toggle:** Implement dynamic English/Hinglish prompt modifiers and UI toggles.
6. **Grounded Page Chat:** Implement DOM text context extraction and conversational chat with strict grounding prompts.
7. **Context Menu Actions:** Register `chrome.contextMenus` for *Explain*, *Translate*, and *Draft Reply*.
8. **Screenshot-and-Ask:** Add tab screen capture (`captureVisibleTab`), visual cropping/focusing, and multimodal Gemini integration.
9. **Resilience & Fallback:** Add retry logic for HTTP 429, tier switching, and Groq text fallback.
10. **Interactive Element Scanner:** Build content script to detect buttons, links, inputs, dropdowns, and checkboxes; inject numbered badges.
11. **Structured Action Mapping:** Transform detected DOM elements into a compact JSON action map.
12. **Approval-Based Agent Loop:** Implement step-by-step agent loop with strict JSON schema outputs and Approve/Skip/Stop controls.
13. **Persistence & Safety Controls:** Store agent state in `chrome.storage.local`, implement step limits, dry-run mode, and action logging.
14. **Local Profile Memory:** Build profile configuration interface and link attributes to form-filling prompts.
15. **One-Click Saved Skills:** Create custom skill builder with JSON import/export functionality.
16. **Deterministic Safety Rails:** Implement hardcoded blockers for sensitive URLs, password inputs, card fields, and OTPs.
17. **Packaging & Documentation:** Write comprehensive `README.md`, package release ZIP, and publish GitHub Pages landing site.
