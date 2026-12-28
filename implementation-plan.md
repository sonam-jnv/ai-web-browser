# Sahayak: Phase-Wise Implementation Plan
## Chrome Side-Panel AI Agent (Manifest V3)

> **Document Status:** Complete Engineering Roadmap  
> **Target Platform:** Google Chrome (Desktop) — Manifest V3  
> **Source Documents:** [problem_statement.md](file:///c:/Users/sonam/Documents/dosc/problem_statement.md) & [architecture.md](file:///c:/Users/sonam/Documents/dosc/architecture.md)

---

## 1. Plan Overview & Execution Principles

This implementation plan provides a structured, vertical-slice roadmap for building **Sahayak**. Every phase delivers a fully testable, installable extension milestone loaded directly into Chrome via developer mode (`Load unpacked`).

### Core Development Principles
1. **Vertical Slice Development**: Implement complete end-to-end paths (UI $\leftrightarrow$ Service Worker $\leftrightarrow$ Content Script $\leftrightarrow$ LLM) rather than disconnected horizontal layers.
2. **Strict Manifest V3 Compliance**:
   - Zero state in background service worker variables; persistent state stored in `chrome.storage.local` and active session state in `chrome.storage.session`.
   - Side panel opened via explicit `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`.
   - Scripting tabs from the side panel requires `tabs` + `scripting` + host permissions (`<all_urls>`), not `activeTab`.
   - Zero `eval()`, inline scripts, or remote scripts to comply with Extension CSP.
3. **Safety by Default**: Client-side, deterministic blocking of passwords, financial fields, and banking domains before any AI instruction reaches the DOM.
4. **Human-in-the-Loop Sovereign Gate**: The browser never executes an action without explicit user click approval (**Approve** / **Skip** / **Stop**).

---

## 2. Master Progress Tracker

- [x] **Phase 0: Environment Setup, Manifest V3 Foundation & Scaffolding**
- [x] **Phase 1: Week 1 — The Eyes: Read the Web & Perception**
  - [x] 1.1 Settings View & API Key Storage
  - [x] 1.2 Google Gemini Client & Free-Tier Connector
  - [x] 1.3 Mozilla Readability.js Integration & Content Script DOM Extraction
  - [x] 1.4 Structured Article Summarizer (TL;DR, 5 Points, Next Steps)
  - [x] 1.5 Public YouTube Summarizer with Clickable Timestamps
  - [x] 1.6 English / Hinglish Bilingual Toggle
- [x] **Phase 2: Week 2 — The Brain: Grounded Chat & Visual Understanding**
  - [x] 2.1 Grounded Page Chat (Anti-Hallucination Prompting)
  - [x] 2.2 Native Context Menu Actions (*Explain*, *Translate*, *Draft Reply*)
  - [x] 2.3 Screenshot-and-Ask Tab Capture & Multimodal Gemini Flash
  - [x] 2.4 Multi-Tier Resilience Engine (HTTP 429 Exponential Backoff & Groq Free Fallback)
- [x] **Phase 3: Week 3 — The Hands: Interactive Element Scanner & Controlled Execution**
  - [x] 3.1 Interactive DOM Element Scanner & Heuristic Filter
  - [x] 3.2 Numbered Badge Overlay Subsystem (High-Contrast, Z-Index Isolated)
  - [x] 3.3 Compact JSON Action Map Serializer
  - [x] 3.4 "Find It for Me" Natural Language Element Locator
  - [x] 3.5 Step-by-Step Agent Loop Orchestrator (Structured JSON Schema)
  - [x] 3.6 Action Review Card UI (**Approve**, **Skip**, **Stop**)
  - [x] 3.7 Trusted Synthetic DOM Event Dispatcher (React/Vue/Angular Value Setter Bypass)
  - [x] 3.8 Service Worker Lifecycle & State Recovery (`chrome.storage.session`)
- [x] **Phase 4: Week 4 — Memory, Safety Rails, and Shipping**
  - [x] 4.1 Local Profile Memory (`chrome.storage.local`)
  - [x] 4.2 One-Click Saved Skills Library (Built-in + JSON Import/Export)
  - [x] 4.3 Deterministic Safety Rails (Domain Blocker & Sensitive Field Blocker)
  - [x] 4.4 Elevated Risk Confirmation Modal (*Submit*, *Pay*, *Delete*)
  - [x] 4.5 Chronological Audit Trail Logger
  - [x] 4.6 Packaging, GitHub Release ZIP & Landing Documentation
- [ ] **Phase 5: Final End-to-End Verification (Definition of Done Matrix)**

---

## Phase 0: Environment Setup, Manifest V3 Foundation & Scaffolding

### Objective
Establish the directory structure, compile extension manifest configuration, generate valid icons, and verify the side panel mounts cleanly in Chrome developer mode.

```
+-------------------------------------------------------------------------+
|                               PHASE 0                                   |
|   Directory Scaffolding ---> Manifest V3 ---> Real PNG Icons ---> Side Panel Shell  |
+-------------------------------------------------------------------------+
```

### Files Created
- `manifest.json`
- `icons/icon-16.png`, `icons/icon-32.png`, `icons/icon-48.png`, `icons/icon-128.png`
- `background/background.js`
- `sidepanel/sidepanel.html`
- `sidepanel/sidepanel.css`
- `sidepanel/sidepanel.js`
- `.gitignore`

### Implementation Tasks

#### Task 0.1: Project Directory Scaffolding
Create the directory structure according to `architecture.md`:
```
background/
content/
sidepanel/
sidepanel/components/
sidepanel/state/
services/
lib/
icons/
```

#### Task 0.2: Generate Real PNG Icon Assets
> [!IMPORTANT]
> Manifest V3 will fail to load or error on notifications if referenced icon files do not exist at their exact declared pixel dimensions.
- Create 16×16, 32×32, 48×48, and 128×128 pixel icons in `icons/` using a Canvas script or image generator.
- Colors: Deep Indigo `#4F46E5` background with an energetic Cyan/Amber `#F59E0B` lightning/helper emblem.

#### Task 0.3: Configure `manifest.json`
Configure Manifest V3 with exact permission declarations:
- `permissions`: `["sidePanel", "storage", "tabs", "scripting", "contextMenus"]`
- `host_permissions`: `["<all_urls>"]`
- `background`: `{"service_worker": "background/background.js", "type": "module"}`
- `side_panel`: `{"default_path": "sidepanel/sidepanel.html"}`
- `action`: `{ "default_title": "Open Sahayak Side Panel" }`
- `content_security_policy`: `{"extension_pages": "script-src 'self'; object-src 'self';"}`

#### Task 0.4: Background Service Worker Setup (`background/background.js`)
Wire the explicit side-panel open trigger:
```javascript
// background/background.js
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error("Error enabling side panel on action click:", err));
});
```

#### Task 0.5: Side Panel Base Shell (`sidepanel/sidepanel.html`, `css`, `js`)
- Responsive dark/light theme shell.
- Navigation bar with primary views: **Chat**, **Summary**, **Actions**, **Profile & Skills**, **Audit Log**, **Settings**.
- Status indicator showing whether the active tab is connected.

### Phase 0 Verification Checklist
- [x] Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, select the project folder.
- [x] Extension loads with zero warnings or manifest errors.
- [x] Clicking the extension action icon opens the side panel in the browser window.
- [x] DevTools console for both the side panel and background service worker inspect cleanly.

---

## Phase 1: Week 1 — The Eyes: Read the Web & Perception

### Objective
Equip Sahayak with web perception: extract clean body content using Mozilla Readability.js, parse public YouTube videos with timestamped notes, summarize with a 3-part structured format, and allow dynamic switching between English and Hinglish.

```
Active Tab Page  ---> Readability.js ---> Clean Markdown ---> Gemini Flash-Lite ---> 3-Part Summary
YouTube Video    ---> TimedText XML  ---> Timestamp Map ---> Gemini Flash-Lite ---> Clickable Notes
```

### Files Created / Modified
- `lib/readability.js` (Mozilla Readability standalone script)
- `services/gemini_client.js`
- `services/youtube_parser.js`
- `services/prompt_templates.js`
- `content/dom_extractor.js`
- `sidepanel/components/settings_view.js`
- `sidepanel/components/summary_view.js`

### Implementation Tasks

#### Task 1.1: Settings View & API Key Management
- In `sidepanel/components/settings_view.js`:
  - Password-masked input field for user-provided **Google Gemini API Key**.
  - Optional input field for **Groq Cloud API Key** (fallback).
  - Model preference selector: `gemini-1.5-flash-8b` (default), `gemini-1.5-flash`, `gemini-2.0-flash-lite`.
  - Save action writes securely to `chrome.storage.local`.
  - Add a **Test Connection** button that makes a lightweight request (`models/gemini-1.5-flash-8b:generateContent`) with the prompt `"ping"` to validate credentials.

#### Task 1.2: Gemini REST Client Service (`services/gemini_client.js`)
- Construct pure `fetch` client (avoid external npm package bloat inside the extension):
```javascript
export async function generateContent({ apiKey, model, contents, systemInstruction, generationConfig }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const payload = { contents };
  if (systemInstruction) {
    payload.systemInstruction = { parts: [{ text: systemInstruction }] };
  }
  if (generationConfig) {
    payload.generationConfig = generationConfig;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const error = new Error(errorBody.error?.message || `HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }

  const data = await response.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
}
```

#### Task 1.3: DOM Article Extraction (`content/dom_extractor.js`)
- Bundle `lib/readability.js`.
- In `content/dom_extractor.js`, listen for `EXTRACT_ARTICLE` message:
  1. Clone document: `const clone = document.cloneNode(true)`.
  2. Instantiate Readability: `const article = new Readability(clone).parse()`.
  3. Extract metadata: title, byline, excerpt, textContent, character length.
  4. Cap raw text content at 24,000 characters to prevent context overflow.
  5. Send `ARTICLE_DATA_RESPONSE` back to caller.

#### Task 1.4: Structured Article Summarizer (`sidepanel/components/summary_view.js`)
- Provide a primary button: **Summarise Current Page**.
- Query active tab via `chrome.tabs.query({ active: true, currentWindow: true })`.
- Request DOM extraction from content script.
- Execute Gemini summary using prompt template:
  - **TL;DR**: 1-sentence executive summary.
  - **Key Points**: Exactly 5 bullet points with key takeaways.
  - **Action Items / Next Steps**: What the reader should do or take away.

#### Task 1.5: Public YouTube Summarization (`services/youtube_parser.js`)
- Check if active tab URL matches `youtube.com/watch` or `youtu.be/`.
- If YouTube:
  1. Extract `videoId` from URL parameters.
  2. Fetch public caption tracks using YouTube public timed text XML endpoint.
  3. Transform XML into structured chunks: `{ startSeconds: 120, text: "..." }`.
  4. Prompt Gemini to produce chapter notes with timestamp references.
  5. Render clickable links in side panel: `<a href="#" data-time="120">02:00</a>`.
  6. Clicking a timestamp uses `chrome.scripting.executeScript` to set `document.querySelector('video').currentTime = 120`.

#### Task 1.6: Dynamic Bilingual Toggle (English / Hinglish)
- Persistent toggle switch in header: `English | Hinglish`.
- Store preference in `chrome.storage.local`.
- When set to **Hinglish**, prepend system instruction:
  > *"You are Sahayak. Respond in natural, conversational Hinglish (a fluid mix of Hindi grammar and vocabulary written in standard English Latin alphabet). Keep technical terms and entity names in English. Example: 'Yeh article modern web development ke baare mein explain karta hai.' Do not use Devanagari script."*

### Phase 1 Verification Checklist
- [x] Open an article (e.g., Wikipedia or tech blog) and click **Summarise Current Page**.
- [x] Confirm clean extraction without navigational headers or ads.
- [x] Confirm format: 1-line TL;DR, exactly 5 bullet points, and Action Items.
- [x] Open a public YouTube video; confirm transcript extracts and renders clickable timestamp links that seek the video.
- [x] Toggle to **Hinglish**; trigger re-summary and verify fluent Romanized Hinglish output.
- [x] Verify invalid API keys show an actionable error message rather than a silent crash.

---

## Phase 2: Week 2 — The Brain: Grounded Chat & Visual Understanding

### Objective
Transform Sahayak into an in-page companion: chat strictly grounded in page content without hallucination, right-click contextual actions routed to the side panel, visual tab capture with cropped OCR/analysis, and multi-tier rate-limit fallbacks.

```
Selection / Page DOM / Screenshot ---> Anti-Hallucination Prompt ---> Gemini Flash (Multimodal)
                                                                 ---> Fallback: Groq Free Tier
```

### Files Created / Modified
- `background/context_menus.js`
- `background/tab_capture.js`
- `sidepanel/components/chat_view.js`
- `services/groq_client.js`
- `services/ai_gateway.js`

### Implementation Tasks

#### Task 2.1: Grounded Page Chat (`sidepanel/components/chat_view.js`)
- Implement conversational chat UI with message bubble list and auto-resizing text input.
- Message exchange architecture:
  1. Pull current page body context from content script.
  2. Build conversational history payload with strict anti-hallucination system prompt:
     ```text
     You are Sahayak, grounded exclusively in the provided webpage text.
     Context: """{PAGE_TEXT}"""
     RULES:
     1. Answer strictly using only facts directly stated in the context above.
     2. If the user asks something not present in the context, explicitly state:
        "I cannot find this information on the current page."
     3. Never invent facts, URLs, or external data.
     ```
  3. Render streaming responses in real time using markdown parsing (code blocks, bold text, lists).

#### Task 2.2: Native Right-Click Context Menus (`background/context_menus.js`)
- Register context menus on extension installation:
  - `sahayak_explain`: **"Explain with Sahayak"** (`contexts: ["selection"]`)
  - `sahayak_translate`: **"Translate selection (Hinglish/Hindi)"** (`contexts: ["selection"]`)
  - `sahayak_draft_reply`: **"Draft reply from this"** (`contexts: ["selection"]`)
- On click:
  1. Ensure side panel is opened for the active window.
  2. Send message to side panel containing `actionType` and `selectionText`.
  3. Side panel switches to Chat tab and automatically triggers query.
  4. Show in-page confirmation badge or toast confirming request routed to side panel.

#### Task 2.3: Visual Screenshot-and-Ask (`background/tab_capture.js`)
- Add **Capture & Ask** button to side panel.
- In `background/tab_capture.js`:
  1. Call `chrome.tabs.captureVisibleTab(null, { format: "jpeg", quality: 80 })`.
  2. Convert data URL into base64 payload.
  3. Return image payload to side panel.
- Side panel displays an image thumbnail preview with an optional visual crop box.
- User types prompt (e.g., *"What error is shown in this chart?"*).
- Send multimodal prompt to **Gemini 1.5 Flash**:
  ```json
  {
    "contents": [{
      "parts": [
        { "text": "Analyze this screenshot and answer the user question: {PROMPT}" },
        { "inline_data": { "mime_type": "image/jpeg", "data": "{BASE64_BYTES}" } }
      ]
    }]
  }
  ```

#### Task 2.4: Multi-Tier Free Resilience & Groq Fallback (`services/ai_gateway.js`)
- Wrap all model calls in `ai_gateway.js`:
  1. **Tier 1**: Call Gemini Flash-Lite.
  2. **Rate Limit Intercept**: If HTTP 429 is received:
     - Retry with exponential backoff: 1s, 2s, 4s (max 3 attempts).
  3. **Tier 2 (Fallback)**: If Gemini retries fail and Groq API key is configured:
     - Switch to `api.groq.com/openai/v1/chat/completions` using `llama-3.3-70b-versatile`.
     - Display a brief indicator badge in UI: *"Switched to Groq Fallback"*.
  4. If all fail, display user-friendly card: *"Free tier rate limit reached. Please wait 30 seconds or try again."*

### Phase 2 Verification Checklist
- [ ] Ask a question directly answered by the page; confirm accurate answer.
- [ ] Ask a question NOT on the page (e.g. *"What is the weather in Delhi?"*); confirm model responds with: *"I cannot find this information on the current page."*
- [ ] Highlight text on any page $\rightarrow$ Right-click $\rightarrow$ **Explain with Sahayak**; verify side panel receives text and streams explanation.
- [ ] Capture tab screenshot of a complex graphic/diagram; verify Gemini Flash returns accurate visual interpretation.
- [ ] Test rate-limit resilience: simulate HTTP 429 and verify exponential backoff and Groq fallback trigger gracefully.

---

## Phase 3: Week 3 — The Hands: Interactive Element Scanner & Controlled Execution

### Objective
Empower Sahayak with safe browser navigation and interaction capabilities governed strictly by human approval: interactive element scanner, numbered badge overlays, compact JSON action maps, step-by-step agent loop, and an Approve/Skip/Stop control gate.

```
Page DOM ---> Element Scanner ---> Numbered Badges (1..N) ---> Compact Action Map JSON
                                                                       |
User Review UI <--- Proposed Step: {action, id, reason} <--- Gemini Flash-Lite
       |
[APPROVE] ---> Content Script Event Dispatcher ---> DOM Updated ---> Next Step
```

### Files Created / Modified
- `content/element_scanner.js`
- `content/badge_overlay.js`
- `content/badge_overlay.css`
- `content/action_executor.js`
- `background/agent_orchestrator.js`
- `sidepanel/components/action_card.js`

### Implementation Tasks

#### Task 3.1: Interactive DOM Element Scanner (`content/element_scanner.js`)
- Scan for all interactive elements in document:
  ```javascript
  const SELECTORS = [
    'button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]',
    '[tabindex]:not([tabindex="-1"])'
  ].join(',');
  ```
- Filtering heuristics:
  - Skip non-visible elements (`getComputedStyle` opacity < 0.1, display `none`, visibility `hidden`).
  - Skip zero-dimension elements (`rect.width < 6 || rect.height < 6`).
  - Tag each surviving element with `data-sahayak-id="1"`, `"2"`, etc.
  - Extract text label in order of priority: `aria-label` $\rightarrow$ `innerText` $\rightarrow$ `placeholder` $\rightarrow$ `name` $\rightarrow$ `title`.

#### Task 3.2: Numbered Badge Overlay (`content/badge_overlay.js` & `.css`)
- Render high-contrast badge overlays directly adjacent to each element's top-left corner:
  ```css
  /* content/badge_overlay.css */
  .sahayak-badge-container {
    position: absolute;
    pointer-events: none;
    z-index: 2147483647;
  }
  .sahayak-badge {
    background-color: #4F46E5;
    color: #FFFFFF;
    font-size: 11px;
    font-weight: 700;
    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
    padding: 1px 5px;
    border-radius: 4px;
    border: 1px solid #FFFFFF;
    box-shadow: 0 2px 4px rgba(0,0,0,0.3);
    line-height: 14px;
  }
  .sahayak-badge-highlight {
    background-color: #EF4444 !important;
    transform: scale(1.3);
    animation: sahayak-pulse 1s infinite alternate;
  }
  ```
- Update badge positions on window `scroll` or `resize`.
- Clean teardown function `clearAllBadges()` to remove badges and attributes completely.

#### Task 3.3: Compact JSON Action Map Generator
- Serialize detected elements into a lightweight, token-efficient JSON payload:
  ```json
  [
    {"id": 1, "tag": "input", "kind": "text", "label": "Full Name"},
    {"id": 2, "tag": "input", "kind": "email", "label": "Email Address"},
    {"id": 3, "tag": "select", "label": "Year of Study", "options": ["1st", "2nd", "3rd", "4th"]},
    {"id": 4, "tag": "button", "label": "Submit Application"}
  ]
  ```

#### Task 3.4: "Find It for Me" Natural Language Locator
- User enters: *"Where is the download syllabus link?"*
- LLM maps request against Action Map and returns element ID.
- Content script smoothly scrolls target element into view:
  `element.scrollIntoView({ behavior: 'smooth', block: 'center' })`
- Applies `.sahayak-badge-highlight` class to target badge without firing clicks.

#### Task 3.5: Step-by-Step Agent Loop (`background/agent_orchestrator.js`)
- Manages multi-step tasks (e.g. *"Fill this form with my college details"*):
  1. Scan page and build Action Map.
  2. Send Action Map, Goal, and Step History to Gemini with **Strict JSON Schema**:
     - `action`: `"click" | "type" | "select" | "scroll" | "done"`
     - `element_id`: integer
     - `value`: text to input (if typing/selecting)
     - `reason`: plain-language 1-line justification
     - `is_final_step`: boolean
  3. Emit `PROPOSED_ACTION_READY` to Side Panel.

#### Task 3.6: Action Review Card UI (`sidepanel/components/action_card.js`)
- Render proposed step in side panel with high visibility:
  - **Proposed Action**: e.g., *Type "Aryan Sharma" into Field #1 (Full Name)*
  - **Rationale**: e.g., *"Entering student name from your profile"*
  - **Highlighted Element**: Badge #1 pulses red on the page.
- Three prominent control buttons:
  - **Approve Step** (Green): Executes action and advances loop.
  - **Skip Step** (Yellow): Bypasses this step and requests alternative.
  - **Stop Task** (Red Kill Switch): Aborts entire loop immediately and clears badges.

#### Task 3.7: Trusted Synthetic DOM Dispatcher (`content/action_executor.js`)
- To ensure compatibility with modern reactive frameworks (React, Angular, Vue):
  ```javascript
  export async function executeAction({ action, element_id, value }) {
    const el = document.querySelector(`[data-sahayak-id="${element_id}"]`);
    if (!el) throw new Error(`Element #${element_id} no longer exists on page.`);

    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus();

    if (action === 'type') {
      // React input value setter override
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, 'value'
      )?.set;
      if (nativeSetter) {
        nativeSetter.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (action === 'click') {
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      el.click();
    } else if (action === 'select') {
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  ```

#### Task 3.8: Agent State Resilience (`chrome.storage.session`)
- Save active task state (`taskId`, `stepNumber`, `proposedAction`, `status`) to `chrome.storage.session`.
- If background service worker terminates during user contemplation, it automatically restores state upon user clicking **Approve**.

### Phase 3 Verification Checklist
- [ ] Run **Scan Elements** on a sample form; verify numbered badges align accurately over inputs/buttons.
- [ ] Test **Find It for Me** with a natural language query; verify target element scrolls into view and pulses red.
- [ ] Assign task *"Fill practice form"*; confirm AI returns valid JSON proposing Step 1.
- [ ] Verify **zero clicks or typing occur** prior to clicking **Approve**.
- [ ] Click **Approve**; confirm synthetic typing populates the React/HTML input and triggers validation.
- [ ] Test **Skip**; verify model skips target and advances to next field.
- [ ] Test **Stop**; confirm loop halts instantly and badges are completely removed.

---

## Phase 4: Week 4 — Memory, Safety Rails, and Shipping

### Objective
Incorporate local profile memory for automated form-filling, enable one-click saved skills, implement deterministic code-level safety rails against financial sites and password fields, record an audit trail, and package the extension for public GitHub release.

```
Local Profile Memory ---> Autofill Logic ---> Deterministic Safety Guard ---> Audit Log
                                             (Domain & Password Blocker)
```

### Files Created / Modified
- `sidepanel/components/profile_view.js`
- `sidepanel/components/skills_view.js`
- `sidepanel/components/audit_view.js`
- `content/safety_guard.js`
- `README.md`
- `CHROMEWEBSTORE.md`

### Implementation Tasks

#### Task 4.1: Local Profile Memory (`sidepanel/components/profile_view.js`)
- Create profile configuration form stored strictly in `chrome.storage.local`:
  - Full Name, Email, Phone, College/Organization, Degree, Graduation Year, Skills (comma-separated list), Portfolio URL, GitHub URL, LinkedIn URL.
- Add toggle: *Include profile data in form-fill prompts*.
- Privacy assurance: Confirm via UI badge that profile data is stored locally and never synced to external analytics servers.

#### Task 4.2: One-Click Saved Skills Library (`sidepanel/components/skills_view.js`)
- Pre-populate four default skills:
  1. **Exam Revision Notes**: Formatted bullet points, formulas, and definitions.
  2. **Explain in Hinglish**: Conversational summary in Latin script.
  3. **Reply Politely to Email**: Professional email response draft based on selected thread.
  4. **Fill Form from Profile**: Identifies empty form inputs and maps saved profile values.
- Skill Management:
  - Allow users to add custom prompt templates with `{page_context}` and `{user_profile}` variables.
  - Implement **Export Skills (JSON)** and **Import Skills (JSON)** buttons.

#### Task 4.3: Deterministic Code-Level Safety Rails (`content/safety_guard.js`)
- Build deterministic guardrails in native JavaScript:
  ```javascript
  // content/safety_guard.js
  export const RESTRICTED_DOMAINS = [
    /bank/i, /payment/i, /paytm/i, /razorpay/i, /paypal/i, /onlinesbi/i,
    /hdfcbank/i, /icicibank/i, /axisbank/i, /checkout/i
  ];

  export function isPageRestricted(url) {
    return RESTRICTED_DOMAINS.some(regex => regex.test(url));
  }

  export function isElementSensitive(element) {
    if (element.type === 'password') return true;
    const identifier = `${element.name} ${element.id} ${element.getAttribute('aria-label') || ''}`.toLowerCase();
    const SENSITIVE_REGEX = /otp|cvv|cvc|cardnumber|creditcard|pin|passwd|secret|ssn/i;
    return SENSITIVE_REGEX.test(identifier);
  }
  ```
- If page matches restricted domains:
  - Display full-screen red warning banner in side panel.
  - Completely disable Element Scanner and Agent Execution Loop.
- If individual element is sensitive:
  - Do NOT assign action badge.
  - Omit element from the Action Map sent to the LLM.

#### Task 4.4: Elevated Confirmation Modal for High-Risk Actions
- Before executing any click on buttons whose label matches `/submit|pay|buy|delete|transfer|order/i`:
  - Show secondary modal dialog with red warning border:
    > *"WARNING: This is a consequential action (Submit/Pay/Delete). Are you completely sure you want to proceed?"*
  - Requires explicit secondary button click to authorize.

#### Task 4.5: Chronological Audit Trail (`sidepanel/components/audit_view.js`)
- Log every agent action into `chrome.storage.local` under `sahayak_audit_log`:
  ```json
  {
    "timestamp": 1729000000000,
    "url": "https://internship-portal.example/apply",
    "step": 2,
    "action": "type",
    "elementLabel": "Full Name",
    "value": "Aryan Sharma",
    "reason": "Populated from user profile",
    "userDecision": "APPROVED"
  }
  ```
- Render filterable log table in the **Audit Log** tab.
- Provide **Clear Log** and **Export Audit CSV** options.

#### Task 4.6: Documentation & Release Packaging
- Write comprehensive `README.md`:
  - Project summary & architecture diagram.
  - Quickstart: How to load via `chrome://extensions`.
  - Step-by-step tutorial with GIFs/screenshots.
  - Security model & privacy disclosures.
- Package `sahayak-v1.0.0.zip` containing all production code (excluding tests, docs, and git files).
- Write `CHROMEWEBSTORE.md` containing complete store listing metadata, permissions justification, and privacy disclosures.

### Phase 4 Verification Checklist
- [ ] Save profile details; run *Fill Form from Profile*; verify inputs receive correct personal details.
- [ ] Export saved skills to JSON, delete a skill, re-import from JSON; verify restoration.
- [ ] Navigate to a mock payment gateway or netbanking portal; confirm Sahayak displays security block and disallows scanning.
- [ ] Attempt interaction on a page with a password input; verify password field is excluded from action mapping.
- [ ] Trigger an action on a "Submit" button; confirm secondary elevated confirmation modal appears.
- [ ] Check Audit Log; verify all completed steps and user decisions are recorded chronologically.

---

## Phase 5: Final End-to-End Verification (Definition of Done)

Execute the 12 acceptance criteria defined in the project problem statement on clean Chrome browser instances:

| DoD Item | Verification Test Case | Status |
|---|---|:---:|
| **DoD 1** | Generate structured summary of standard article (TL;DR, 5 bullet points, next steps). | [x] |
| **DoD 2** | Generate structured summary of public YouTube video with clickable timestamps. | [x] |
| **DoD 3** | Toggle summaries and chat between English and Hinglish seamlessly. | [x] |
| **DoD 4** | Chat with active page; answers are strictly grounded and refuse ungrounded questions. | [ ] |
| **DoD 5** | Execute *Explain*, *Translate*, and *Draft Reply* from highlighted page text. | [ ] |
| **DoD 6** | Ask visual question about an on-screen chart or error using tab screenshot capture. | [ ] |
| **DoD 7** | Ask Sahayak to locate an interactive element and verify badge pulse/highlighting. | [ ] |
| **DoD 8** | Assign multi-step task and review proposed actions one step at a time. | [ ] |
| **DoD 9** | Approve, skip, or halt steps with real-time UI feedback. | [ ] |
| **DoD 10** | Inspect complete audit trail in the action log. | [ ] |
| **DoD 11** | Successfully populate a form using local profile memory and execute a saved skill. | [ ] |
| **DoD 12** | Verify restricted pages (banking, passwords, payment fields) are deterministically blocked. | [ ] |

---

## 3. Chrome Manifest V3 Gotchas & Pitfalls Reference

Keep this reference active during development to prevent the most common MV3 failure modes:

| Issue | Root Cause | Sahayak Solution |
|---|---|---|
| **`activeTab` fails from side panel** | `activeTab` only grants permission on direct extension icon or context menu clicks, NOT on side-panel button clicks. | Declare `"host_permissions": ["<all_urls>"]` and `"permissions": ["tabs", "scripting"]` in `manifest.json`. |
| **State lost when background terminates** | MV3 service workers terminate after ~30s of idle time. Variables in global memory vanish. | Persist task loop state in `chrome.storage.session` and restore state on incoming messages. |
| **React forms don't register typed text** | Modern frameworks override standard DOM input property setters; setting `el.value = 'x'` doesn't trigger state updates. | Call native prototype setter: `Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, val)`. |
| **Side panel fails to open on icon click** | Declaring `side_panel` in manifest does not auto-bind action clicks. | In service worker, call `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`. |
| **CSP blocks `eval()` or templating** | Extension pages forbid `eval()`, `new Function()`, and inline scripts. | Write modular vanilla JS with `addEventListener` and standard DOM manipulation. |
| **Missing icon images crash notifications** | Calling `chrome.notifications` or setting icons with missing files causes immediate failure. | Ensure `icon-16.png`, `icon-32.png`, `icon-48.png`, and `icon-128.png` physically exist in `icons/`. |
