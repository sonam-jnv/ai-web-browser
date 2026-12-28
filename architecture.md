# Sahayak: System Architecture Specification
## Chrome Side-Panel AI Agent (Manifest V3)

---

## 1. Executive Summary & System Vision

**Sahayak** (सहायक — *Assistant/Companion*) is an intelligent, context-grounded Chrome side-panel AI agent. It is engineered to bridge the gap between AI comprehension and web browser actions without compromising user sovereignty, privacy, or security.

Modern web assistants force users to switch context, manually copy text, and execute repetitive browser workflows. Conversely, autonomous browser automation frameworks introduce unacceptable risks—such as uncontrolled clicks, data leakage, and potential financial catastrophe on authenticated pages. 

Sahayak resolves this dilemma through a strict **Human-in-the-Loop (HITL) architecture**:
1. **Perceives** page context through structured DOM parsing and multimodal screenshot capture.
2. **Abstracts** interactive elements into a compact, token-efficient **Numbered Action Map**.
3. **Reasons** using tiered LLM inference (Gemini Flash-Lite / Flash with Groq fallback).
4. **Proposes** exactly one atomic action at a time with a plain-language rationale.
5. **Executes** actions exclusively after explicit user approval (**Approve**, **Skip**, or **Stop**).
6. **Enforces** deterministic, code-level safety rails that prevent unauthorized interactions with passwords, payment forms, or financial portals.

```
+---------------------------------------------------------------------------------------+
|                                    USER BROWSER                                       |
|                                                                                       |
|   +------------------------------------+   +--------------------------------------+   |
|   |            ACTIVE TAB              |   |          CHROME SIDE PANEL           |   |
|   |  - Webpage DOM & Visual UI         |   |  - Unified Chat & Summaries          |   |
|   |  - Numbered Badge Overlay (1..N)   |   |  - Action Approval Gate (Approve/Stop)|  |
|   |  - Content Scripts (DOM/Scanner)   |   |  - Local Profile & Skill Manager     |   |
|   +-----------------+------------------+   +------------------+-------------------+   |
|                     ^                                         ^                       |
|                     |             Extension Messages          |                       |
|                     +-------------------+---------------------+                       |
|                                         |                                             |
|                                         v                                             |
|                        +--------------------------------+                             |
|                        |   BACKGROUND SERVICE WORKER    |                             |
|                        |   - Orchestrator & State Store |                             |
|                        |   - API Gateway (Gemini/Groq)  |                             |
|                        |   - Deterministic Safety Guard |                             |
|                        +----------------+---------------+                             |
+-----------------------------------------|---------------------------------------------+
                                          | HTTPS
                                          v
                         +--------------------------------+
                         |       EXTERNAL AI CLOUD        |
                         |  - Google Gemini 1.5 APIs      |
                         |  - Groq Free Tier (Fallback)   |
                         +--------------------------------+
```

---

## 2. High-Level Architecture & Context Boundaries

Sahayak conforms to the **Chrome Manifest V3 (MV3)** architecture. The system is decomposed into four discrete execution contexts that interact via asynchronous message passing and isolated shared storage.

```mermaid
graph TB
    subgraph BrowserContext ["Browser Window Context"]
        subgraph ActiveTab ["Active Web Page (Target DOM)"]
            CS_DOM["Content Script: DOM Extractor<br/>(Readability.js)"]
            CS_Scan["Content Script: Element Scanner<br/>(DOM Walker & Filter)"]
            CS_Badge["Content Script: Badge Overlay<br/>(Numbered Badges CSS/DOM)"]
            CS_Exec["Content Script: Action Executor<br/>(Synthetic Events Dispatcher)"]
            CS_Safe["Content Script: In-Page Guard<br/>(Sensitive Field Blocker)"]
        end

        subgraph SidePanelContext ["Side Panel UI (chrome.sidePanel)"]
            SP_View["UI Shell & Router<br/>(Vanilla CSS/JS Components)"]
            SP_Chat["Chat & Streaming Module"]
            SP_Actions["Action Review Card<br/>(Approve / Skip / Stop)"]
            SP_Profile["Profile & Skill Manager"]
            SP_Audit["Audit Log Viewer"]
        end

        subgraph BackgroundContext ["Background Service Worker (Ephemeral)"]
            SW_Router["Message Dispatcher & Router"]
            SW_Agent["Agent Loop Orchestrator"]
            SW_Safety["Deterministic Safety Guard<br/>(Domain & URL Filter)"]
            SW_Gateway["AI Client Gateway<br/>(Gemini / Groq / Fallback)"]
            SW_Capture["Tab Capture Controller<br/>(captureVisibleTab)"]
        end

        subgraph StorageContext ["Browser Storage Subsystem"]
            STOR_Local[("chrome.storage.local<br/>- User Profile<br/>- API Keys<br/>- Saved Skills<br/>- Audit Logs")]
            STOR_Session[("chrome.storage.session<br/>- Active Agent Loop State<br/>- Numbered Action Map<br/>- Last Step Cache")]
        end
    end

    subgraph ExternalServices ["External Cloud Services"]
        API_Gemini["Google Gemini API<br/>(Flash-Lite / Flash Multimodal)"]
        API_Groq["Groq Cloud API<br/>(Fast Text Fallback)"]
        API_YouTube["YouTube Public OEmbed / Data API"]
    end

    %% Interactions
    SP_View <-->|chrome.runtime.sendMessage| SW_Router
    SW_Router <-->|chrome.tabs.sendMessage| ActiveTab
    SW_Capture -->|chrome.tabs.captureVisibleTab| ActiveTab
    
    SW_Gateway -->|HTTPS Fetch| API_Gemini
    SW_Gateway -->|HTTPS Fallback| API_Groq
    SW_Gateway -->|Metadata Fetch| API_YouTube

    SW_Agent <--> STOR_Session
    SW_Router <--> STOR_Local
    SP_Profile <--> STOR_Local
```

### Context Boundary Table

| Execution Context | Thread / Process | API Access Permissions | Security Restrictions |
|---|---|---|---|
| **Side Panel UI** (`sidepanel.html`) | Persistent Renderer process while open | `chrome.runtime`, `chrome.storage`, `chrome.sidePanel`, `chrome.tabs` (read metadata) | No direct access to target webpage DOM. Sandboxed extension CSP (no `eval`, no remote scripts). |
| **Content Scripts** (`content.js` + modules) | Target Webpage Renderer (isolated world) | `chrome.runtime.onMessage`, `chrome.runtime.sendMessage` | Complete access to page DOM; isolated JS execution scope from page scripts. No direct access to privileged `chrome.*` APIs (e.g. `chrome.tabs`, `chrome.windows`). |
| **Service Worker** (`background.js`) | Ephemeral Background Worker | Full `chrome.*` APIs (`tabs`, `scripting`, `sidePanel`, `storage`, `contextMenus`) | **Ephemeral lifecycle**: shuts down after 30 seconds of inactivity. **No DOM or Window access**. State must be stored in `chrome.storage`. |
| **External AI Gateway** | Network Fetch within Service Worker | `fetch()` to authorized endpoints (`generativelanguage.googleapis.com`, `api.groq.com`) | Network access controlled by extension permissions. Strict JSON validation before data is processed. |

---

## 3. Chrome Manifest V3 Implementation Rules

Building reliable Manifest V3 extensions requires strict adherence to browser constraints:

### 3.1 Manifest Configuration (`manifest.json`)

```json
{
  "manifest_version": 3,
  "name": "Sahayak - AI Browser Assistant",
  "version": "1.0.0",
  "description": "Context-aware, safe side-panel AI agent for Chrome with human-in-the-loop controls.",
  "action": {
    "default_title": "Open Sahayak Side Panel"
  },
  "side_panel": {
    "default_path": "sidepanel/sidepanel.html"
  },
  "background": {
    "service_worker": "background/background.js",
    "type": "module"
  },
  "permissions": [
    "sidePanel",
    "storage",
    "tabs",
    "scripting",
    "contextMenus"
  ],
  "host_permissions": [
    "<all_urls>"
  ],
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": [
        "lib/readability.js",
        "content/safety_guard.js",
        "content/dom_extractor.js",
        "content/element_scanner.js",
        "content/badge_overlay.js",
        "content/action_executor.js",
        "content/content_main.js"
      ],
      "css": ["content/badge_overlay.css"],
      "run_at": "document_idle"
    }
  ],
  "content_security_policy": {
    "extension_pages": "script-src 'self'; object-src 'self';"
  }
}
```

> [!IMPORTANT]
> **Permission Justifications:**
> - `tabs`: Required to extract current page URLs, titles, and query active tab instances.
> - `scripting`: Required to inject dynamic extraction routines and maintain fallback script injection.
> - `sidePanel`: Required to render the core side-panel UI and configure action-click triggers.
> - `storage`: Required for local profile data, API key persistence, and session state.
> - `contextMenus`: Required for right-click selections (*Explain*, *Translate*, *Draft Reply*).
> - `host_permissions: ["<all_urls>"]`: Crucial because `activeTab` only activates on direct icon clicks, not from UI buttons clicked inside an open side panel.

### 3.2 Service Worker Lifecycle & State Recovery

Chrome terminates service workers after ~30 seconds of idle time. Sahayak handles this through a zero-global-state pattern:

```mermaid
sequenceDiagram
    autonumber
    participant UI as Side Panel UI
    participant SW as Service Worker (Background)
    participant SS as chrome.storage.session
    participant CS as Content Script

    UI->>SW: Run Task: "Fill internship form"
    Note over SW: Service Worker wakes up
    SW->>SS: Save state: { status: 'RUNNING', step: 1, taskId: 'task_101' }
    SW->>CS: Request: SCAN_PAGE_ELEMENTS
    CS-->>SW: Response: Action Map (32 elements)
    SW->>SW: AI Reasoning (Gemini Flash-Lite)
    SW->>SS: Cache Proposed Action: { action: 'type', id: 4, value: 'John' }
    SW-->>UI: PROPOSED_ACTION_READY
    
    Note over SW: User pauses 60s to read.<br/>Service Worker terminates.
    
    UI->>SW: User clicks [Approve Step]
    Note over SW: Service Worker resurrects via onMessage
    SW->>SS: Read state & cached proposed action
    SS-->>SW: Return cached action { id: 4, value: 'John' }
    SW->>CS: EXECUTE_ACTION { id: 4, value: 'John' }
    CS-->>SW: Action Executed OK
    SW->>SS: Update step counter & task history
    SW-->>UI: STEP_COMPLETED_SUCCESS
```

### 3.3 Side Panel Activation Trigger

Under Manifest V3, declaring `side_panel` in the manifest does not automatically open the panel on action clicks without explicit binding:

```js
// background/background.js
chrome.runtime.onInstalled.addListener(() => {
  // Ensure clicking the toolbar action opens the side panel
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.error("Side panel behavior error:", error));
  
  // Register Context Menus
  setupContextMenus();
});
```

---

## 4. Subsystem Specifications

### Subsystem A: The Eyes (Perception & Extraction)

```mermaid
graph TD
    A[Perception Trigger] --> B{Type of Target?}
    
    B -->|Standard Webpage| C[DOM Extraction]
    B -->|YouTube Video| D[YouTube Processing]
    B -->|Visual / Charts / Error| E[Screen Capture]

    subgraph ArticleExtraction ["Article Extraction Pipeline"]
        C --> C1[Clone DOM in Content Script]
        C1 --> C2[Pass to Mozilla Readability.js]
        C2 --> C3[Strip scripts, iframes, styles, ads]
        C3 --> C4[Generate Clean Document: Title, Excerpt, Markdown Content]
        C4 --> C5[Truncate to Context Window Token Limit]
    end

    subgraph VideoExtraction ["YouTube Video Pipeline"]
        D --> D1[Extract Video ID from URL]
        D1 --> D2[Fetch Public Video Metadata & Timed Text XML]
        D2 --> D3[Parse Subtitle Transcript with Timestamp Offsets]
        D3 --> D4[Compile Formatted Transcript with hh:mm:ss Labels]
    end

    subgraph VisionExtraction ["Visual Understanding Pipeline"]
        E --> E1[chrome.tabs.captureVisibleTab as PNG/JPEG]
        E1 --> E2[Render to Canvas for Optional User Crop]
        E2 --> E3[Encode Base64 JPEG data URL]
        E3 --> E4[Package Multimodal Part for Gemini Flash]
    end

    C5 --> F[Normalized Context Object]
    D4 --> F
    E4 --> F
```

#### 1. Article DOM Extraction (Mozilla Readability.js)
- Clones `document.cloneNode(true)` inside the content script.
- Cleans navigational chrome, tracking tags, and sidebars using Mozilla Readability.
- Outputs structured text (`title`, `byline`, `textContent`, `length`).
- Caps raw body text at 24,000 characters (~6,000 tokens) with a sliding window to fit standard LLM context windows while preserving heading hierarchies.

#### 2. YouTube Public Video Parsing
- Identifies `youtube.com/watch?v=...` or `youtu.be/...`.
- Extracts `videoId` and queries YouTube public caption endpoints (`timedtext`).
- Converts timed text entries into discrete 30-to-60 second chunks tagged with formatted timestamps `[MM:SS]`.
- Prompt instructs Gemini to emit markdown links formatted as `https://youtube.com/watch?v={ID}&t={SECONDS}s` so users can jump directly to key moments.

#### 3. Visual Understanding (`captureVisibleTab`)
- Background service worker triggers `chrome.tabs.captureVisibleTab(null, { format: 'jpeg', quality: 85 })`.
- Converts image to base64 `image/jpeg` chunk.
- Passes image directly to **Gemini Flash** with user query for OCR, chart interpretation, and UI error diagnosis.

#### 4. Dual-Language Engine (English / Hinglish)
- Dynamic prompt injection system modifier:
  - **English Mode**: "Respond in clear, professional, concise English."
  - **Hinglish Mode**: "Respond in natural, conversational Hinglish (a fluid blend of Hindi vocabulary and grammar written phonetically in standard Latin script). Keep technical terms in English."

---

### Subsystem B: The Brain (Reasoning, Grounding & Gateway)

```mermaid
graph LR
    subgraph Client ["Extension Side Panel / SW"]
        REQ[Incoming User / Agent Query]
    end

    subgraph Gateway ["SW AI Gateway & Circuit Breaker"]
        REQ --> ROUTE{Query Type?}
        ROUTE -->|Vision / Complex| G_FLASH[Gemini 1.5 Flash]
        ROUTE -->|Chat / Text / Step| G_LITE[Gemini Flash-Lite]
        
        G_LITE -->|HTTP 429 / Rate Limit| RETRY{Backoff Count < 3?}
        RETRY -->|Yes| DELAY[Exp. Backoff 1s, 2s, 4s] --> G_LITE
        RETRY -->|No / Exhausted| FALLBACK[Groq Free Tier: Llama 3.3]
        
        G_FLASH -->|HTTP 429| RETRY_F{Backoff Count < 3?}
        RETRY_F -->|Yes| DELAY_F[Exp. Backoff] --> G_FLASH
        RETRY_F -->|No| ERR_VISUAL[Friendly Error: Vision Limit Reached]
    end

    subgraph Providers ["Cloud AI Endpoints"]
        G_LITE --> EXT_GEMINI[Google Gemini API Endpoint]
        G_FLASH --> EXT_GEMINI
        FALLBACK --> EXT_GROQ[Groq Cloud API Endpoint]
    end
```

#### Grounded Page Chat & Anti-Hallucination Guardrails
To prevent hallucination, the system prompt strictly anchors answers to the injected page content:

```text
You are Sahayak, an AI assistant grounded strictly in the provided webpage context.
RULES:
1. Answer the user question ONLY using the factual context provided below.
2. If the answer cannot be found or directly inferred from the context, state:
   "I cannot find this information on the current page."
3. Do NOT invent details, do NOT cite external knowledge, and do NOT fabricate links.
4. Keep answers concise, factual, and formatted in clean markdown.
```

#### Rate Limiting & Multi-Tier Resilience Architecture

| Tier | Provider | Model | Latency | Primary Role | Free-Tier Limits |
|---|---|---|---|---|---|
| **Tier 1 (Default)** | Google Gemini | `gemini-1.5-flash-8b` / `gemini-2.0-flash-lite` | ~300ms | Everyday page chat, article summaries, element selection | 15 RPM / 1M TPM |
| **Tier 2 (Advanced)** | Google Gemini | `gemini-1.5-flash` | ~700ms | Visual screenshots, complex forms, difficult multi-step planning | 15 RPM / 1M TPM |
| **Tier 3 (Fallback)** | Groq Cloud | `llama-3.3-70b-versatile` | ~200ms | Failover for text summaries and chat when Gemini hits 429 | 30 RPM / 6K TPM |

---

### Subsystem C: The Hands (Interactive Element Scanner & Action Map)

To enable an LLM to interact with a web page without consuming millions of raw HTML tokens, Sahayak transforms the live DOM into a **Numbered Action Map**.

```mermaid
graph TD
    A[Page Loaded / DOM Updated] --> B[Content Script: Element Scanner]
    
    subgraph Scanner ["DOM Walk & Visibility Heuristic"]
        B --> C[Find all candidate elements:<br/>button, a, input, select, textarea, role='button']
        C --> D{Is Element Visible?}
        D -->|No: display=none, opacity=0, size=0| SKIP[Ignore]
        D -->|Yes| E{Is Element in Viewport?}
        E --> F[Calculate BoundingClientRect]
        F --> G[Extract Label Text:<br/>aria-label, innerText, placeholder, title, name]
        G --> H{Passes Safety Filter?}
        H -->|Sensitive: password, card, OTP| SAFE_TAG[Mark as BLOCKED / Non-interactable]
        H -->|Safe| ASSIGN[Assign Unique Integer ID: 1, 2, 3...]
    end

    subgraph BadgeOverlaySubsystem ["Badge Overlay Rendering"]
        ASSIGN --> J[Create Badge Element div.sahayak-badge]
        J --> K[Position: absolute at element top-left]
        K --> L[Render badge number with high-contrast styling]
        L --> M[Mount in Shadow DOM / Dedicated Container]
    end

    subgraph Serialization ["Compact Action Map Generation"]
        ASSIGN --> N[Serialize to Minimal JSON Array]
        N --> O[JSON Action Map: id, tag, type, label, bounds]
    end
```

#### Element Scanner Algorithm
1. **Selector Matching**:
   ```css
   button, a[href], input:not([type="hidden"]), select, textarea, 
   [role="button"], [role="link"], [role="checkbox"], [role="radio"],
   [tabindex]:not([tabindex="-1"])
   ```
2. **Visibility Check**:
   - `getComputedStyle(el).display !== 'none'`
   - `getComputedStyle(el).visibility !== 'hidden'`
   - `getComputedStyle(el).opacity > '0.1'`
   - `rect.width > 5 && rect.height > 5`
3. **Identifier Assignment**:
   - Elements are indexed `1` to `N` from top-to-bottom, left-to-right based on document scroll position.
   - Elements are tagged with a custom DOM attribute: `data-sahayak-id="4"`.
4. **Action Map Token Optimization**:
   Instead of dumping raw HTML, Sahayak sends a compact JSON string to the LLM:
   ```json
   [
     {"id":1,"type":"link","text":"Home"},
     {"id":2,"type":"input","kind":"text","name":"fullName","placeholder":"Enter full name"},
     {"id":3,"type":"input","kind":"email","name":"email","placeholder":"you@college.edu"},
     {"id":4,"type":"select","name":"gradYear","options":["2024","2025","2026"]},
     {"id":5,"type":"button","text":"Next Step"}
   ]
   ```
   *Efficiency*: This representation reduces token consumption by over 92% compared to raw HTML snippets.

---

### Subsystem D: The Controller (Human-in-the-Loop Execution Loop)

The execution engine governs all automated browser activity under a strict approval gate.

```mermaid
stateDiagram-v2
    [*] --> Idle

    Idle --> IngestingState : User Submits Task
    
    state IngestingState {
        [*] --> ClearOldBadges
        ClearOldBadges --> ScanActiveDOM
        ScanActiveDOM --> MountNumberedBadges
        MountNumberedBadges --> BuildActionMapJSON
    }

    IngestingState --> ModelInference : Send Action Map + Goal to AI
    
    state ModelInference {
        [*] --> ConstructPrompt
        ConstructPrompt --> CallGeminiStructuredJSON
        CallGeminiStructuredJSON --> ValidateActionSchema
    }

    ModelInference --> SafetyGate : Action Parsed

    state SafetyGate {
        [*] --> CheckDomainSafety
        CheckDomainSafety --> CheckFieldSafety
        CheckFieldSafety --> CheckIrreversibleAction
    }

    SafetyGate --> Blocked : Fails Safety Check
    Blocked --> ActionReviewUI : Present Security Warning
    
    SafetyGate --> ActionReviewUI : Passes Safety Check

    state ActionReviewUI {
        [*] --> HighlightTargetBadge
        HighlightTargetBadge --> RenderActionCard
        RenderActionCard --> AwaitUserClick
    }

    ActionReviewUI --> ExecutingAction : User Clicks [APPROVE]
    ActionReviewUI --> SkippingAction : User Clicks [SKIP]
    ActionReviewUI --> Terminated : User Clicks [STOP / KILL]

    state ExecutingAction {
        [*] --> DispatchDOMEvents
        DispatchDOMEvents --> VerifyDOMUpdate
        VerifyDOMUpdate --> WriteAuditLog
    }

    ExecutingAction --> CheckCompletion : Step Executed
    SkippingAction --> CheckCompletion : Step Skipped

    state CheckCompletion {
        [*] --> CheckIfGoalDone
        CheckIfGoalDone --> CheckStepLimit
    }

    CheckCompletion --> IngestingState : Next Step (Step < MaxSteps)
    CheckCompletion --> Completed : Goal Reached or Limit Hit
    
    Completed --> Idle : Unmount Badges & Finalize
    Terminated --> Idle : Unmount Badges & Reset
```

#### Detailed Action Execution Dispatcher
Modern web frameworks (React, Angular, Vue) do not register inputs updated solely via `element.value = 'x'`. Sahayak’s content script uses an event pipeline that mirrors authentic user interactions:

```javascript
// content/action_executor.js
export async function executeStep(step) {
  const element = document.querySelector(`[data-sahayak-id="${step.element_id}"]`);
  if (!element) throw new Error(`Target element #${step.element_id} not found in DOM`);

  switch (step.action) {
    case 'click':
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await sleep(150);
      element.focus();
      element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      element.click();
      break;

    case 'type':
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await sleep(100);
      element.focus();
      
      // React 16+ setter bypass
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, 'value'
      )?.set;
      
      if (nativeInputValueSetter) {
        nativeInputValueSetter.call(element, step.value);
      } else {
        element.value = step.value;
      }
      
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      break;

    case 'select':
      element.value = step.value;
      element.dispatchEvent(new Event('change', { bubbles: true }));
      break;

    case 'scroll':
      window.scrollBy({ top: step.value === 'down' ? 500 : -500, behavior: 'smooth' });
      break;

    case 'done':
      break;
      
    default:
      throw new Error(`Unsupported action type: ${step.action}`);
  }
}
```

---

## 5. Deterministic Safety Rails & Threat Modeling

Sahayak enforces deterministic, code-level safety rails in native JavaScript. Safety checks are never left solely to LLM system prompts.

```mermaid
graph TD
    A[Proposed Action Payload] --> L1{Layer 1: Domain Check}
    
    subgraph Layer1 ["Layer 1: Restricted Domain Filter"]
        L1 -->|Matches Banking / Payment / UPI regex| B1[ABORT: Restricted Financial Domain]
        L1 -->|Safe Public URL| L2{Layer 2: Target Field Inspection}
    end

    subgraph Layer2 ["Layer 2: Sensitive Input Inspection"]
        L2 -->|type='password'| B2[ABORT: Password Field Protected]
        L2 -->|name/id/aria matches /otp|cvv|card|pin/i| B3[ABORT: Sensitive Financial/Auth Field]
        L2 -->|Safe Non-Sensitive Element| L3{Layer 3: Elevated Risk Check}
    end

    subgraph Layer3 ["Layer 3: Elevated Action Confirmation"]
        L3 -->|Button text matches /submit|pay|buy|delete|transfer/i| WARN[Trigger Secondary High-Risk Modal]
        L3 -->|Standard Navigation/Input| L4[Allow Standard Approval]
    end

    WARN --> USER_DECISION{Explicit User Confirmation?}
    USER_DECISION -->|Confirmed| L4
    USER_DECISION -->|Rejected| CANCEL[Abort Action]
```

### Safety Guardrail Specification Matrix

| Risk Category | Threat Vector | Prevention Mechanism | Implementation File |
|---|---|---|---|
| **Financial / Banking** | Autonomous interaction with NetBanking, payment gateways, or UPI portals. | **Deterministic Domain Blocker**: Regex testing target URL against known financial domains (e.g. `*bank*`, `paytm.com`, `razorpay.com`, `onlinesbi.sbi`). Actions automatically refused. | `content/safety_guard.js` |
| **Credential Theft** | Automated extraction or input into authentication secrets. | **Input Type Blocker**: Hard rejection on `input[type="password"]` and elements matching `/password|passwd|secret/i`. | `content/safety_guard.js` |
| **Payment Card / OTP** | Form filling into CVV, credit card, or 2FA challenge inputs. | **Regex Pattern Blocker**: Rejection of fields matching `/otp|cvv|cvc|cardnumber|expir/i` or `autocomplete="cc-number"`. | `content/safety_guard.js` |
| **Irreversible Consequence** | Accidental form submission, deletion, or payment. | **Elevated Confirmation Modal**: Secondary amber/red modal with a 3-second delay required before approving buttons with labels matching `/pay|submit|purchase|confirm|delete/i`. | `sidepanel/action_view.js` |
| **Runaway Loop** | AI caught in cyclical page actions. | **Step Limiter & Kill Switch**: Hard cap at 15 steps per session; always-visible red "Kill Switch" that immediately clears badges and aborts tasks. | `background/agent_orchestrator.js` |
| **Data Exfiltration** | Transmitting intranet or authenticated enterprise data. | **Privacy Boundary Guard**: Content script blocks extraction on `localhost`, RFC 1918 private IPs (`10.*`, `192.168.*`, `172.16.*`), and custom user-blacklisted domains. | `content/dom_extractor.js` |

---

## 6. Data Schemas & API Contracts

### 6.1 Action Map Element Schema

Generated by `element_scanner.js` and transmitted to the LLM orchestrator:

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "ActionMapElement",
  "type": "object",
  "required": ["id", "tag", "label", "selector"],
  "properties": {
    "id": { "type": "integer", "description": "Numbered badge identifier (1-indexed)" },
    "tag": { "type": "string", "enum": ["button", "link", "input", "select", "textarea", "checkbox", "radio"] },
    "kind": { "type": "string", "description": "Specific input type: text, email, tel, etc." },
    "label": { "type": "string", "description": "Accessible label or visible text (truncated to 60 chars)" },
    "selector": { "type": "string", "description": "Unique CSS or XPath locator" },
    "isSensitive": { "type": "boolean", "description": "True if flagged by safety heuristics" }
  }
}
```

### 6.2 Agent Decision Schema (Structured JSON from LLM)

Strict JSON Schema enforced during Gemini structured inference:

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "AgentStepDecision",
  "type": "object",
  "required": ["action", "reason", "is_final_step"],
  "properties": {
    "action": {
      "type": "string",
      "enum": ["click", "type", "select", "scroll", "done", "blocked"]
    },
    "element_id": {
      "type": "integer",
      "description": "Target element ID from the Action Map (null if scroll or done)"
    },
    "value": {
      "type": "string",
      "description": "String text to type or select value (null if click or scroll)"
    },
    "reason": {
      "type": "string",
      "description": "One-line explanation displayed to the user for approval"
    },
    "is_final_step": {
      "type": "boolean",
      "description": "True if the assigned task is fully accomplished"
    }
  }
}
```

### 6.3 Local Profile Memory Schema (`chrome.storage.local`)

Stored under key `sahayak_user_profile`:

```json
{
  "profile": {
    "fullName": "Aryan Sharma",
    "email": "aryan.sharma@example.edu",
    "phone": "+91 98765 43210",
    "college": "Indian Institute of Technology, Bombay",
    "degree": "B.Tech Computer Science",
    "graduationYear": "2026",
    "skills": ["Python", "JavaScript", "React", "Machine Learning", "FastAPI"],
    "portfolioUrl": "https://aryansharma.dev",
    "githubUrl": "https://github.com/aryansharma",
    "linkedinUrl": "https://linkedin.com/in/aryansharma"
  },
  "preferences": {
    "preferredLanguage": "hinglish",
    "preferredTone": "formal",
    "dryRunMode": false,
    "maxSteps": 12
  }
}
```

### 6.4 One-Click Saved Skills Schema

Stored under key `sahayak_saved_skills`:

```json
[
  {
    "id": "skill_exam_notes",
    "title": "Exam Revision Notes",
    "description": "Extracts high-yield bullet points, formulas, and definitions from technical articles.",
    "promptTemplate": "Extract revision notes from this page. Focus on definitions, core principles, and exam questions. Format with clear headings and bullet points.",
    "targetLanguage": "english",
    "builtIn": true
  },
  {
    "id": "skill_hinglish_summary",
    "title": "Explain in Hinglish",
    "description": "Summarises the core message of the page in natural, conversational Hinglish.",
    "promptTemplate": "Explain this page in conversational Hinglish like talking to a friend. Use analogies if complex concepts are present.",
    "targetLanguage": "hinglish",
    "builtIn": true
  },
  {
    "id": "skill_fill_internship",
    "title": "Fill Form from Profile",
    "description": "Automatically populates practice job or internship applications using stored profile data.",
    "promptTemplate": "Locate personal information fields on this page and populate them using my profile attributes. Proceed step-by-step.",
    "targetLanguage": "english",
    "builtIn": true
  }
]
```

### 6.5 Internal Message Passing Protocol

All internal extension messages use a typed envelope:

```typescript
interface ExtensionMessage<T = any> {
  type: 
    | "EXTRACT_ARTICLE"
    | "ARTICLE_DATA_RESPONSE"
    | "SCAN_ELEMENTS"
    | "ACTION_MAP_RESPONSE"
    | "HIGHLIGHT_ELEMENT"
    | "EXECUTE_APPROVED_ACTION"
    | "ACTION_EXECUTION_RESULT"
    | "CLEAR_ALL_BADGES"
    | "CAPTURE_SCREENSHOT"
    | "TRIGGER_CONTEXT_ACTION";
  payload: T;
  sourceContext: "SIDE_PANEL" | "CONTENT_SCRIPT" | "BACKGROUND";
  timestamp: number;
}
```

---

## 7. Complete Project Directory Structure

```
dosc/
├── manifest.json                  # Manifest V3 Extension Manifest
├── problem_statement.md           # Project Requirements and Scope
├── architecture.md                # System Architecture & Technical Design
├── README.md                      # Public GitHub Documentation & Setup Guide
├── CHROMEWEBSTORE.md              # Store Listing & Metadata Specification
│
├── icons/                         # Extension Action & Brand Icons
│   ├── icon-16.png                # 16x16 Toolbar & Favicon
│   ├── icon-32.png                # 32x32 High-DPI Display
│   ├── icon-48.png                # 48x48 Extension Management Page
│   └── icon-128.png               # 128x128 Web Store & Installation
│
├── background/                    # Background Service Worker Subsystem
│   ├── background.js              # Service Worker Entrypoint & Lifecycle
│   ├── message_router.js          # Typed Message Passing Dispatcher
│   ├── agent_orchestrator.js      # Step-by-Step Agent Loop Controller
│   ├── tab_capture.js             # Screenshot Capture & Canvas Manager
│   └── context_menus.js           # Right-click Context Menu Registrations
│
├── content/                       # Content Scripts (In-Page Execution)
│   ├── content_main.js            # Content Script Bootstrapper & Router
│   ├── dom_extractor.js           # Readability Wrapper & Text Parser
│   ├── element_scanner.js         # Interactive DOM Walker & Heuristics
│   ├── badge_overlay.js           # Numbered Badges Creator & Manager
│   ├── badge_overlay.css          # High-contrast Z-Index Isolated Styles
│   ├── action_executor.js         # Trusted Synthetic Event Dispatcher
│   └── safety_guard.js            # In-Page Financial & Sensitive Field Blocker
│
├── sidepanel/                     # Chrome Side Panel UI Application
│   ├── sidepanel.html             # Main View Shell Layout
│   ├── sidepanel.css              # Custom Vanilla CSS Design System
│   ├── sidepanel.js               # UI Controller & Tab Navigation
│   │
│   ├── components/                # Modular UI Views
│   │   ├── chat_view.js           # Grounded Chat & Streaming Output
│   │   ├── summary_view.js        # Article & YouTube Summary View
│   │   ├── action_card.js         # Approve / Skip / Stop Control Card
│   │   ├── profile_view.js        # Local Profile Memory Editor
│   │   ├── skills_view.js         # One-Click Saved Skills Library
│   │   ├── audit_view.js          # Chronological Action Log Viewer
│   │   └── settings_view.js       # API Keys & Provider Configuration
│   │
│   └── state/                     # Client State Management
│       ├── store.js               # Reactive State Container
│       └── storage_sync.js        # Two-Way Sync with chrome.storage
│
├── services/                      # Shared AI & Logic Services
│   ├── ai_gateway.js              # Multi-tier Model Router & Rate Limiter
│   ├── gemini_client.js           # Google Gemini REST Client (Flash/Lite)
│   ├── groq_client.js             # Groq Free-Tier REST Client (Fallback)
│   ├── youtube_parser.js          # YouTube Transcript Fetcher & Chunking
│   └── prompt_templates.js        # Grounding & Language System Prompts
│
└── lib/                           # Vendor Libraries (Bundled Locally)
    └── readability.js             # Mozilla Readability.js Standalone
```

---

## 8. Four-Week Implementation & Delivery Roadmap

```mermaid
gantt
    title Sahayak 4-Week Milestone Execution Plan
    dateFormat  YYYY-MM-DD
    section Week 1: The Eyes
    Manifest V3 Shell & Side Panel Registration :w1_1, 2026-10-16, 2d
    Gemini Flash-Lite API Client & Key Storage  :w1_2, after w1_1, 2d
    Mozilla Readability.js Article Extraction   :w1_3, after w1_2, 2d
    Public YouTube Summarisation & Timestamps   :w1_4, after w1_3, 2d
    English / Hinglish Dynamic Toggle           :w1_5, after w1_4, 1d

    section Week 2: The Brain
    Grounded Page Chat & Anti-Hallucination     :w2_1, 2026-10-23, 2d
    Context Menus (Explain, Translate, Draft)   :w2_2, after w2_1, 2d
    Screenshot-and-Ask Tab Capture & Crop       :w2_3, after w2_2, 2d
    Resilience Engine & Groq Free Fallback      :w2_4, after w2_3, 2d

    section Week 3: The Hands
    Interactive DOM Element Scanner             :w3_1, 2026-10-30, 2d
    Numbered Badge Overlay Subsystem            :w3_2, after w3_1, 2d
    Action Map Compact JSON Generator           :w3_3, after w3_2, 1d
    Human-in-the-Loop Agent Execution Loop      :w3_4, after w3_3, 3d
    Approve/Skip/Stop Gate & Synthetic Events   :w3_5, after w3_4, 2d

    section Week 4: Safety & Shipping
    Local Profile Memory & Storage Sync         :w4_1, 2026-11-06, 2d
    One-Click Saved Skills (Import/Export)      :w4_2, after w4_1, 2d
    Deterministic Safety Rails (Domains/Cards)  :w4_3, after w4_2, 2d
    Audit Trail Logging & State Recovery        :w4_4, after w4_3, 1d
    Public Packaging, ZIP Release & GH Pages    :w4_5, after w4_4, 2d
```

### Detailed Milestone Tasks

#### Week 1: The Eyes (Read the Web)
1. **Manifest V3 Core**: Create `manifest.json`, configure permissions, setup `background.js` and side panel registration.
2. **Side Panel UI Shell**: Design clean, responsive side panel in Vanilla CSS featuring dark/light aesthetic and tabbed navigation.
3. **Settings & Credential Manager**: Encrypted local storage interface for user-supplied Google Gemini API key.
4. **Article Summarizer**: Embed Readability.js into `content/dom_extractor.js`. Format outputs into TL;DR, 5 bullet points, and next steps.
5. **YouTube Summarizer**: Query public transcript feeds; output clickable video timestamps.
6. **Bilingual Switch**: Implement English/Hinglish mode toggle that updates prompt templates.

#### Week 2: The Brain (Understand the Page & Screen)
1. **Grounded Page Chat**: Side panel conversational interface with full markdown formatting and strict page context grounding.
2. **Context Menu Actions**: Register `chrome.contextMenus` for *Explain*, *Translate*, and *Draft Reply*; route outputs directly to side panel.
3. **Visual Screenshot-and-Ask**: Capture active tab via `chrome.tabs.captureVisibleTab`, crop target region, and analyze via Gemini Flash multimodal.
4. **Resilience & Fallback Engine**: Add HTTP 429 exponential backoff (1s, 2s, 4s) and seamless fallback to Groq Cloud free tier (`llama-3.3-70b`).

#### Week 3: The Hands (Act with User Approval)
1. **Interactive Scanner**: Content script detects actionable buttons, links, inputs, selects, and textareas.
2. **Numbered Badge Overlay**: Inject high-contrast numbered badges over detected elements; auto-reposition on scroll.
3. **Compact Action Map**: Serialize detected elements into a token-efficient JSON format for the model.
4. **Controlled Agent Loop**: Step-by-step orchestrator requesting single-action JSON predictions from Gemini.
5. **Approval Interface**: Render proposed action card with element badge highlight, one-line justification, and **Approve** / **Skip** / **Stop** buttons.
6. **Trusted Synthetic Execution**: Dispatch full native event cycles (`focus`, `input`, `change`, `click`) to ensure compatibility with modern SPAs.

#### Week 4: Memory, Safety & Shipping
1. **Local Profile Memory**: Store user data in `chrome.storage.local` to enable single-click form autofill.
2. **Saved Skills Engine**: Create reusable prompt library with JSON import/export functionality.
3. **Deterministic Safety Guardrails**: Hardcoded domain blacklist for banking portals; automatic blocking of password, CVV, and OTP fields; elevated confirmation for destructive actions (*Submit*, *Pay*, *Delete*).
4. **Audit Trail**: Chronological event logger recording proposed actions, model rationale, and user decisions.
5. **Public Release**: Package distributable ZIP for `Load unpacked`, write documentation in `README.md`, and publish GitHub Pages landing site.

---

## 9. Verification & Definition of Done Matrix

Before tagging the final production release on GitHub, Sahayak must pass the following verification tests:

| ID | Capability / Acceptance Requirement | Verification Procedure | Pass Criteria |
|---|---|---|---|
| **V-01** | **Unpacked Installation** | Load directory via `chrome://extensions` -> `Load unpacked`. | Extension installs with zero errors or warnings; action icon appears in toolbar. |
| **V-02** | **Side Panel Opening** | Click toolbar icon. | Side panel opens immediately alongside current webpage without layout distortion. |
| **V-03** | **Article Summary** | Navigate to a Wikipedia article or news post; click **Summarise Article**. | Yields formatted summary with 1 TL;DR, exactly 5 bullet points, and Next Steps. |
| **V-04** | **YouTube Summary** | Open a public YouTube video; click **Summarise Video**. | Yields summary with chapter notes and clickable timestamps that jump to video positions. |
| **V-05** | **Language Toggle** | Toggle switch to **Hinglish**; trigger re-summary. | Output translates to natural Hinglish using Latin script while preserving key terms in English. |
| **V-06** | **Grounded Page Chat** | Ask: *"What is the main topic?"* followed by an off-page query: *"What is the capital of France?"*. | Accurately answers the on-page query; explicitly refuses off-page query citing missing page data. |
| **V-07** | **Context Menu Shortcuts** | Select text on page -> Right-click -> **Explain with Sahayak**. | Side panel receives selection and streams clear clarification in selected language. |
| **V-08** | **Screenshot Q&A** | Click **Capture Screenshot** on a complex chart/graphic and ask for analysis. | Multimodal Gemini Flash returns accurate visual interpretation. |
| **V-09** | **Element Badging** | Run **Scan Elements** on a complex web form. | Numbered badges appear cleanly over inputs and buttons without breaking page styling. |
| **V-10** | **Human Approval Gate** | Start form-filling errand; observe proposed Step 1. | Browser performs zero actions until user clicks **Approve**; action executes immediately upon click. |
| **V-11** | **Safety Rails (Password/Cards)** | Open a login/checkout page with password and credit card fields. | Badges on password and card fields display locked/red icons; agent refuses to propose actions for them. |
| **V-12** | **Financial Domain Blocker** | Attempt to activate agent loop on a netbanking or payment portal. | Hard block triggers instantly with security alert: *"Automation strictly disabled on financial pages."* |
| **V-13** | **Profile Autofill** | Enter user details into Profile Settings; run *Fill Form from Profile* skill. | Form fields populate accurately with user-approved profile data. |
| **V-14** | **Audit Trail Logging** | Review **Audit Log** tab after completing multi-step task. | Full chronological record displays every proposed step, reason, timestamp, and user verdict. |
