// services/youtube_parser.js - YouTube Transcript Fetcher & Chunking Engine
// Implements Task 1.5, EC-301 (Caption Fallback), EC-302 (Shorts), EC-303 (Live Detection)

/**
 * Check if a URL belongs to YouTube video, shorts, or shortened link
 * @param {string} url
 * @returns {boolean}
 */
export function isYouTubeUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "www.youtube.com" ||
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtu.be"
    ) {
      if (host === "youtu.be") return parsed.pathname.length > 1;
      return (
        parsed.pathname.startsWith("/watch") ||
        parsed.pathname.startsWith("/shorts/") ||
        parsed.pathname.startsWith("/live/")
      );
    }
  } catch (e) {
    return false;
  }
  return false;
}

/**
 * Extract YouTube video ID from various URL formats (including Shorts EC-302)
 * @param {string} url
 * @returns {string|null} Video ID
 */
export function extractYouTubeVideoId(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    // youtu.be/VIDEO_ID
    if (host === "youtu.be") {
      return parsed.pathname.slice(1).split("/")[0] || null;
    }

    // youtube.com/shorts/VIDEO_ID
    if (parsed.pathname.startsWith("/shorts/")) {
      return parsed.pathname.replace("/shorts/", "").split("/")[0] || null;
    }

    // youtube.com/live/VIDEO_ID
    if (parsed.pathname.startsWith("/live/")) {
      return parsed.pathname.replace("/live/", "").split("/")[0] || null;
    }

    // youtube.com/watch?v=VIDEO_ID
    if (parsed.searchParams.has("v")) {
      return parsed.searchParams.get("v");
    }
  } catch (e) {
    return null;
  }
  return null;
}

/**
 * Convert total seconds into formatted timestamp string (MM:SS or HH:MM:SS)
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatTimestamp(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;

  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

/**
 * Parse a timestamp string ("02:15" or "1:05:20") into integer seconds
 * @param {string} timestampStr
 * @returns {number}
 */
export function parseTimestampToSeconds(timestampStr) {
  if (!timestampStr) return 0;
  const parts = timestampStr.trim().replace(/^\[|\]$/g, "").split(":").map(Number);
  if (parts.some(isNaN)) return 0;

  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  } else if (parts.length === 1) {
    return parts[0];
  }
  return 0;
}

/**
 * Decode common XML / HTML entities (named, decimal, and hex)
 * @param {string} str
 * @returns {string}
 */
export function decodeHtmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d+);/g, (match, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    });
}

/**
 * Extract YouTube player metadata and caption tracks by executing an inspection
 * function inside the active YouTube tab's MAIN world (so player APIs and
 * window.ytInitialPlayerResponse are reachable even in MV3).
 * @param {number} tabId
 * @param {string} [targetVideoId]
 * @returns {Promise<Object|null>}
 */
export async function extractYouTubeTabMetadata(tabId, targetVideoId = "") {
  const [injectionResult] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [targetVideoId || ""],
    func: (expectedVideoId) => {
      function matchesExpected(pr) {
        if (!pr || typeof pr !== "object") return false;
        const id = pr.videoDetails?.videoId;
        if (expectedVideoId && id && id !== expectedVideoId) return false;
        return !!pr.videoDetails;
      }

      function extractAssignedJson(scriptText, marker) {
        const markerIdx = scriptText.indexOf(marker);
        if (markerIdx === -1) return null;
        const start = scriptText.indexOf("{", markerIdx);
        if (start === -1) return null;

        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let i = start; i < scriptText.length; i++) {
          const ch = scriptText[i];
          if (inString) {
            if (escaped) {
              escaped = false;
            } else if (ch === "\\") {
              escaped = true;
            } else if (ch === '"') {
              inString = false;
            }
            continue;
          }
          if (ch === '"') {
            inString = true;
          } else if (ch === "{") {
            depth++;
          } else if (ch === "}") {
            depth--;
            if (depth === 0) {
              try {
                return JSON.parse(scriptText.slice(start, i + 1));
              } catch {
                return null;
              }
            }
          }
        }
        return null;
      }

      let playerResponse = null;

      // Method 1: #movie_player.getPlayerResponse() stays fresh across YouTube SPA navigation
      try {
        const moviePlayer = document.querySelector("#movie_player");
        if (moviePlayer && typeof moviePlayer.getPlayerResponse === "function") {
          const pr = moviePlayer.getPlayerResponse();
          if (matchesExpected(pr)) {
            playerResponse = pr;
          }
        }
      } catch (e) {}

      // Method 2: window.ytInitialPlayerResponse (only if it matches the active videoId)
      if (!playerResponse) {
        try {
          if (matchesExpected(window.ytInitialPlayerResponse)) {
            playerResponse = window.ytInitialPlayerResponse;
          }
        } catch (e) {}
      }

      // Method 3: Script tag fallback with balanced brace parsing
      if (!playerResponse) {
        const scripts = document.querySelectorAll("script");
        for (const s of scripts) {
          const content = s.textContent || "";
          if (!content.includes("ytInitialPlayerResponse")) continue;
          const parsed = extractAssignedJson(content, "ytInitialPlayerResponse =");
          if (matchesExpected(parsed)) {
            playerResponse = parsed;
            break;
          }
        }
      }

      const videoDetails = playerResponse?.videoDetails || {};
      const playability = playerResponse?.playabilityStatus || {};
      const liveBroadcastDetails =
        playerResponse?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails || {};

      const title =
        videoDetails.title ||
        document.querySelector("h1.ytd-watch-metadata, #title h1")?.innerText?.trim() ||
        document.title.replace(/ - YouTube$/, "");

      const author =
        videoDetails.author ||
        document.querySelector("#channel-name a, #channel-name, .ytd-channel-name")?.innerText?.trim() ||
        "";

      const lengthSeconds = parseInt(videoDetails.lengthSeconds || "0", 10) || 0;

      const description =
        videoDetails.shortDescription ||
        document.querySelector("#description-inline-expander, #description, ytd-text-inline-expander")?.innerText?.trim() ||
        "";

      // EC-303: Detect ACTIVE live broadcasts or upcoming premieres without blocking archived VODs
      const isUpcoming =
        !!videoDetails.isUpcoming ||
        playability.status === "LIVE_STREAM_OFFLINE";
      const isLive =
        !!videoDetails.isLive ||
        !!liveBroadcastDetails.isLiveNow ||
        (!!videoDetails.isLiveContent && lengthSeconds === 0 && !isUpcoming);

      // Caption tracks
      const captionTracks =
        playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];

      let chosenTrackUrl = null;
      let chosenTrackLanguage = null;

      if (captionTracks.length > 0) {
        // Prefer manual English tracks, then auto English, then first available track
        const manualEn = captionTracks.find(
          (t) =>
            (t.languageCode === "en" || t.languageCode?.startsWith("en-")) &&
            t.kind !== "asr"
        );
        const anyEn = captionTracks.find(
          (t) =>
            t.languageCode === "en" ||
            t.languageCode?.startsWith("en-") ||
            t.vssId?.toLowerCase().includes(".en") ||
            t.name?.simpleText?.toLowerCase().includes("english")
        );
        const selected = manualEn || anyEn || captionTracks[0];
        chosenTrackUrl = selected.baseUrl;
        chosenTrackLanguage = selected.name?.simpleText || selected.languageCode;
      }

      return {
        videoId: videoDetails.videoId || expectedVideoId || "",
        title,
        author,
        lengthSeconds,
        description,
        isLive,
        isUpcoming,
        chosenTrackUrl,
        chosenTrackLanguage,
        captionTracksCount: captionTracks.length
      };
    }
  });

  return injectionResult?.result || null;
}

/**
 * Parse a caption response body in JSON3, srv3 (<p t="...">), or classic (<text start="...">) XML format.
 * @param {string} rawBody
 * @returns {Array<{startSeconds: number, timestamp: string, text: string}>}
 */
export function parseCaptionsPayload(rawBody) {
  if (!rawBody || !rawBody.trim()) return [];
  const trimmed = rawBody.trim();

  // Format 1: JSON3 (events[].segs[])
  if (trimmed.startsWith("{")) {
    try {
      const json = JSON.parse(trimmed);
      const events = Array.isArray(json.events) ? json.events : [];
      const segments = [];
      for (const ev of events) {
        if (!Array.isArray(ev.segs)) continue;
        const text = ev.segs
          .map((seg) => (typeof seg.utf8 === "string" ? seg.utf8 : ""))
          .join("")
          .replace(/\s+/g, " ")
          .trim();
        if (!text) continue;
        const startSeconds = Math.floor((Number(ev.tStartMs) || 0) / 1000);
        segments.push({
          startSeconds,
          timestamp: formatTimestamp(startSeconds),
          text
        });
      }
      if (segments.length > 0) return segments;
    } catch {
      // Fall through to XML parsing
    }
  }

  // Format 2 & 3: XML (<text start="..."> or srv3 <p t="...">)
  const hasTextTags = trimmed.includes("<text");
  const hasPTags = trimmed.includes("<p ");
  if (!hasTextTags && !hasPTags) return [];

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(trimmed, "text/xml");
  const segments = [];

  if (hasTextTags) {
    xmlDoc.querySelectorAll("text").forEach((node) => {
      const start = parseFloat(node.getAttribute("start") || "0") || 0;
      const text = decodeHtmlEntities(node.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (text) {
        const startSeconds = Math.floor(start);
        segments.push({
          startSeconds,
          timestamp: formatTimestamp(startSeconds),
          text
        });
      }
    });
  } else {
    xmlDoc.querySelectorAll("p").forEach((node) => {
      const tMs = parseFloat(node.getAttribute("t") || "0") || 0;
      const text = decodeHtmlEntities(node.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (text) {
        const startSeconds = Math.floor(tMs / 1000);
        segments.push({
          startSeconds,
          timestamp: formatTimestamp(startSeconds),
          text
        });
      }
    });
  }

  return segments;
}

/**
 * Fetch and parse YouTube captions into formatted timestamped segments
 * @param {string} captionUrl
 * @returns {Promise<Array<{startSeconds: number, timestamp: string, text: string}>>}
 */
export async function fetchAndParseCaptions(captionUrl) {
  if (!captionUrl) return [];

  const response = await fetch(captionUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch caption track: HTTP ${response.status}`);
  }

  const rawBody = await response.text();
  return parseCaptionsPayload(rawBody);
}

/**
 * Fetch caption text from inside the YouTube tab origin as a fallback when
 * extension-origin fetch is blocked or returns an empty response.
 * @param {number} tabId
 * @param {string} captionUrl
 * @returns {Promise<Array<{startSeconds: number, timestamp: string, text: string}>>}
 */
async function fetchCaptionsInTab(tabId, captionUrl) {
  if (!tabId || !captionUrl) return [];
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [captionUrl],
    func: async (url) => {
      try {
        const r = await fetch(url, { credentials: "include" });
        if (!r.ok) return "";
        return await r.text();
      } catch {
        return "";
      }
    }
  });
  return res?.result ? parseCaptionsPayload(res.result) : [];
}

/**
 * Aggregate fine-grained caption segments into 30-to-60s reading chunks
 * with clean [MM:SS] timestamp headers.
 * @param {Array<{startSeconds: number, timestamp: string, text: string}>} segments
 * @param {number} [maxChars=24000]
 * @returns {string}
 */
export function chunkCaptionsIntoTranscript(segments, maxChars = 24000) {
  if (!segments || segments.length === 0) return "";

  const chunks = [];
  let currentChunkTime = segments[0].timestamp;
  let currentChunkText = [];
  let currentChunkStart = segments[0].startSeconds;

  for (const seg of segments) {
    // Start new chunk roughly every 45-60 seconds or 80 words
    if (seg.startSeconds - currentChunkStart >= 45 && currentChunkText.length > 0) {
      chunks.push(`[${currentChunkTime}] ${currentChunkText.join(" ")}`);
      currentChunkTime = seg.timestamp;
      currentChunkText = [seg.text];
      currentChunkStart = seg.startSeconds;
    } else {
      currentChunkText.push(seg.text);
    }
  }

  if (currentChunkText.length > 0) {
    chunks.push(`[${currentChunkTime}] ${currentChunkText.join(" ")}`);
  }

  let formatted = chunks.join("\n\n");

  // Enforce context window cap (EC-205)
  if (formatted.length > maxChars) {
    formatted =
      formatted.slice(0, maxChars - 150) +
      "\n\n[Note: Video transcript was truncated to fit context limits.]";
  }

  return formatted;
}

/**
 * High-level YouTube Data Fetcher
 * Orchestrates tab inspection, caption downloading, and description fallback
 * @param {number} tabId
 * @param {string} url
 * @returns {Promise<Object>}
 */
export async function getYouTubeVideoData(tabId, url) {
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) {
    throw new Error("Could not extract a valid YouTube video ID from the current tab URL.");
  }

  // 1. Inspect YouTube tab DOM for metadata and caption tracks
  const meta = await extractYouTubeTabMetadata(tabId, videoId);
  if (!meta) {
    throw new Error("Could not inspect YouTube tab player data. Ensure the video is loaded.");
  }

  // 2. EC-303: Live stream / Premiere countdown check
  if (meta.isLive || meta.isUpcoming) {
    return {
      isLiveOrUpcoming: true,
      title: meta.title,
      author: meta.author,
      videoId,
      message:
        "Summarisation is not supported for active live broadcasts or upcoming premieres. Available once the stream concludes and VOD is published."
    };
  }

  // 3. Caption Retrieval (try direct fetch, then page-origin fetch if empty/blocked)
  let formattedTranscript = "";
  let captionsAvailable = false;

  if (meta.chosenTrackUrl) {
    let segments = [];
    try {
      segments = await fetchAndParseCaptions(meta.chosenTrackUrl);
    } catch (err) {
      console.warn("[Sahayak YouTube] Direct caption fetch failed, attempting tab-origin fallback:", err);
    }

    if (segments.length === 0) {
      try {
        segments = await fetchCaptionsInTab(tabId, meta.chosenTrackUrl);
      } catch (err) {
        console.warn("[Sahayak YouTube] Tab-origin caption fetch failed:", err);
      }
    }

    if (segments.length > 0) {
      formattedTranscript = chunkCaptionsIntoTranscript(segments);
      captionsAvailable = true;
    }
  }

  // 4. EC-301: Description Fallback if captions are missing or disabled
  if (!captionsAvailable) {
    if (meta.description && meta.description.trim().length > 40) {
      return {
        videoId,
        title: meta.title,
        author: meta.author,
        description: meta.description.trim(),
        captionsAvailable: false,
        usedDescriptionFallback: true,
        isLiveOrUpcoming: false
      };
    }

    throw new Error(
      "No captions or video description could be extracted for this YouTube video. The creator may have disabled captions and left the description empty."
    );
  }

  return {
    videoId,
    title: meta.title,
    author: meta.author,
    formattedTranscript,
    captionsAvailable: true,
    usedDescriptionFallback: false,
    isLiveOrUpcoming: false
  };
}

/**
 * Seek YouTube video player in the active tab to a specific second mark
 * @param {number} tabId
 * @param {number} seconds
 * @returns {Promise<void>}
 */
export async function seekYouTubeVideo(tabId, seconds) {
  if (typeof seconds !== "number" || isNaN(seconds)) return;

  await chrome.scripting.executeScript({
    target: { tabId },
    func: (targetSeconds) => {
      const video = document.querySelector("video");
      if (video) {
        video.currentTime = targetSeconds;
        video.play().catch(() => {});
        console.log(`[Sahayak] Video jumped to ${targetSeconds}s`);
      }
    },
    args: [seconds]
  });
}
