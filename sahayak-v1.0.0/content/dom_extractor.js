// content/dom_extractor.js — Mozilla Readability wrapper (Phase 1 / Task 1.3)
// Listens for EXTRACT_ARTICLE and replies with ARTICLE_DATA_RESPONSE.

(function () {
  if (window.__sahayakDomExtractorLoaded) {
    return;
  }
  window.__sahayakDomExtractorLoaded = true;

  const MAX_CHARS = 24000;

  /**
   * Blocks extraction on localhost and RFC 1918 / link-local hosts (privacy boundary).
   * @param {string} hostname
   * @returns {boolean}
   */
  function isRestrictedHost(hostname) {
    if (!hostname) return false;
    const host = String(hostname).toLowerCase();

    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "[::1]" ||
      host === "[::ffff:127.0.0.1]" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local")
    ) {
      return true;
    }

    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) return true;

    const match172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    if (match172) {
      const secondOctet = parseInt(match172[1], 10);
      if (secondOctet >= 16 && secondOctet <= 31) return true;
    }

    return false;
  }

  /**
   * EC-203: Canvas / WebGL apps with almost no DOM text.
   * @returns {boolean}
   */
  function isCanvasOnlyPage() {
    const textLength = document.body ? document.body.innerText.trim().length : 0;
    const canvasElements = document.querySelectorAll("canvas");
    return textLength < 100 && canvasElements.length > 0;
  }

  /**
   * EC-202: Nudge lazy-loaded article bodies into the DOM, then restore scroll.
   * @returns {Promise<void>}
   */
  function triggerLazyHydrationIfNeeded() {
    const textLen = document.body ? document.body.innerText.trim().length : 0;
    const scrollHeight = document.documentElement ? document.documentElement.scrollHeight : 0;

    if (textLen >= 500 || scrollHeight <= 2000) {
      return Promise.resolve();
    }

    const previousX = window.scrollX;
    const previousY = window.scrollY;

    try {
      window.scrollBy({ top: 1200, behavior: "instant" });
    } catch (e) {
      window.scrollBy(0, 1200);
    }

    return new Promise((resolve) => {
      setTimeout(() => {
        try {
          window.scrollTo({ left: previousX, top: previousY, behavior: "instant" });
        } catch (e) {
          window.scrollTo(previousX, previousY);
        }
        setTimeout(resolve, 50);
      }, 150);
    });
  }

  /**
   * Heading outline for truncated long documents (EC-205).
   * @returns {string}
   */
  function extractHeadingStructure() {
    const headings = [];
    const elements = document.querySelectorAll("h1, h2, h3");

    elements.forEach((el) => {
      const text = el.innerText?.trim();
      if (text && text.length > 2 && text.length < 150) {
        headings.push(`${el.tagName}: ${text}`);
      }
    });

    if (headings.length === 0) return "";
    return (
      "DOCUMENT OUTLINE / HEADINGS:\n" +
      headings.slice(0, 25).map((h) => `- ${h}`).join("\n") +
      "\n\n"
    );
  }

  /**
   * Fallback when Readability returns too little text (SPA shells / paywalls).
   * Checks all matches per selector so an empty/short card doesn't shadow the main article.
   * @returns {string}
   */
  function fallbackMainText() {
    const candidates = [
      "main",
      "article",
      "[role='main']",
      "#content",
      "#main-content",
      ".post-content",
      ".article-content",
      ".entry-content"
    ];

    for (const selector of candidates) {
      const matches = document.querySelectorAll(selector);
      let bestText = "";
      for (const el of matches) {
        const text = (el?.innerText || "").trim();
        if (text.length > bestText.length) {
          bestText = text;
        }
      }
      if (bestText.length >= 200) return bestText;
    }

    return document.body ? (document.body.innerText || "").trim() : "";
  }

  /**
   * Cap body text at 24,000 characters while keeping a heading outline.
   * @param {string} textContent
   * @returns {{ textContent: string, isTruncated: boolean }}
   */
  function capArticleText(textContent) {
    if (textContent.length <= MAX_CHARS) {
      return { textContent, isTruncated: false };
    }

    const bodyHeader = "BODY EXCERPT:\n";
    const truncationNote =
      "\n\n[Note: Page content was truncated to fit context limits. Headings and primary sections preserved.]";
    const headingOutline = extractHeadingStructure();
    const overhead = headingOutline.length + bodyHeader.length + truncationNote.length;
    const budgetForBody = Math.max(0, MAX_CHARS - overhead);
    let bodySlice = textContent.slice(0, budgetForBody);

    const lastSentenceEnd = Math.max(
      bodySlice.lastIndexOf(".\n"),
      bodySlice.lastIndexOf(". "),
      bodySlice.lastIndexOf("!\n"),
      bodySlice.lastIndexOf("?\n")
    );

    if (lastSentenceEnd > Math.floor(bodySlice.length * 0.6)) {
      bodySlice = bodySlice.slice(0, lastSentenceEnd + 1);
    }

    return {
      isTruncated: true,
      textContent: `${headingOutline}${bodyHeader}${bodySlice}${truncationNote}`
    };
  }

  /**
   * Core article extraction using Mozilla Readability on a cloned document.
   * @returns {Promise<Object>}
   */
  async function extractArticleData() {
    const hostname = window.location.hostname;
    const currentUrl = window.location.href;
    const pageTitle = document.title || "Untitled Page";

    if (isRestrictedHost(hostname)) {
      return {
        isRestricted: true,
        reason: `Privacy Boundary Guard: Extraction blocked on private or local network address (${hostname}) to prevent data exfiltration.`,
        url: currentUrl,
        title: pageTitle,
        siteName: hostname,
        textContent: "",
        length: 0,
        byline: "",
        excerpt: "",
        isTruncated: false,
        isCanvasOnly: false
      };
    }

    if (isCanvasOnlyPage()) {
      return {
        isCanvasOnly: true,
        isRestricted: false,
        reason:
          "This page renders content via Canvas or WebGL (e.g. Google Docs, Figma). Text extraction yielded minimal DOM nodes.",
        url: currentUrl,
        title: pageTitle,
        siteName: hostname,
        textContent: "",
        length: 0,
        byline: "",
        excerpt: "",
        isTruncated: false
      };
    }

    await triggerLazyHydrationIfNeeded();

    let parsedArticle = null;
    const ReadabilityClass = window.Readability || globalThis.Readability;

    if (typeof ReadabilityClass === "function") {
      try {
        const docClone = document.cloneNode(true);
        const reader = new ReadabilityClass(docClone, {
          charThreshold: 150,
          classesToPreserve: ["caption", "highlight"]
        });
        parsedArticle = reader.parse();
      } catch (err) {
        console.warn("[Sahayak DOM Extractor] Readability parsing threw, using fallback:", err);
      }
    } else {
      console.warn("[Sahayak DOM Extractor] Readability library not found in scope, using fallback.");
    }

    let textContent = parsedArticle?.textContent?.trim() || "";
    const title = (parsedArticle?.title || pageTitle).trim();
    const byline = (parsedArticle?.byline || "").trim();
    const siteName = (parsedArticle?.siteName || hostname).trim();

    if (!textContent || textContent.length < 200) {
      const fallback = fallbackMainText();
      if (fallback.length > textContent.length) {
        textContent = fallback;
      }
    }

    textContent = textContent
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const excerpt = (parsedArticle?.excerpt || textContent.slice(0, 200)).trim();
    const rawLength = textContent.length;
    const capped = capArticleText(textContent);

    return {
      title,
      byline,
      excerpt,
      textContent: capped.textContent,
      length: capped.textContent.length,
      rawLength,
      url: currentUrl,
      siteName,
      isTruncated: capped.isTruncated,
      isCanvasOnly: false,
      isRestricted: false
    };
  }

  window.__sahayakExtractArticle = extractArticleData;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "EXTRACT_ARTICLE") {
      return false;
    }

    extractArticleData()
      .then((result) => {
        sendResponse({
          type: "ARTICLE_DATA_RESPONSE",
          payload: result,
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      })
      .catch((err) => {
        sendResponse({
          type: "ARTICLE_DATA_RESPONSE",
          payload: {
            error: err.message,
            title: document.title,
            url: window.location.href,
            textContent: "",
            length: 0
          },
          sourceContext: "CONTENT_SCRIPT",
          timestamp: Date.now()
        });
      });

    return true;
  });

  console.log("[Sahayak] DOM Extractor initialized on:", window.location.hostname);
})();
