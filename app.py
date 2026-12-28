"""Sahayak — Streamlit Companion Web App (URL Summarizer, Grounded Chat & Extension Hub)."""

from __future__ import annotations

import os
import re
import time
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

import requests
import streamlit as st

MAX_CONTEXT_CHARS = 24000
GEMINI_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.0-flash-lite",
    "gemini-1.5-flash",
    "gemini-1.5-flash-8b",
]
GROQ_FALLBACK_MODEL = "llama-3.3-70b-versatile"

HINGLISH_INSTRUCTION = (
    "You are Sahayak. Respond in natural, conversational Hinglish (a fluid mix of Hindi "
    "grammar and vocabulary written in standard English Latin alphabet). Keep technical terms "
    "and entity names in English. Do not use Devanagari script."
)


def get_default_secret(name: str) -> str:
    """Read an optional default key from Streamlit secrets or environment variables."""
    try:
        if name in st.secrets:
            return str(st.secrets[name]).strip()
    except Exception:
        pass
    return str(os.environ.get(name, "")).strip()


class _ReadableTextParser(HTMLParser):
    """Lightweight stdlib HTML text extractor skipping script/style/nav/chrome tags."""

    SKIP_TAGS = {"script", "style", "noscript", "nav", "footer", "header", "aside"}

    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._in_title = False
        self.title_parts: list[str] = []
        self.text_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self._skip_depth += 1
        elif t == "title":
            self._in_title = True

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif t == "title":
            self._in_title = False
        elif t in {"p", "div", "li", "h1", "h2", "h3", "h4", "br", "section", "article"}:
            self.text_parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title_parts.append(data)
        if self._skip_depth == 0:
            stripped = data.strip()
            if stripped:
                self.text_parts.append(stripped + " ")


def extract_webpage_text(url: str) -> tuple[str, str]:
    """Fetch a public URL and extract clean readable text."""
    resp = requests.get(
        url,
        timeout=15,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
            )
        },
    )
    resp.raise_for_status()

    parser = _ReadableTextParser()
    parser.feed(resp.text)
    parser.close()

    title = unescape("".join(parser.title_parts)).strip() or url
    raw_text = unescape("".join(parser.text_parts))
    cleaned = re.sub(r"[ \t]+\n", "\n", raw_text)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return title, cleaned[:MAX_CONTEXT_CHARS]


def call_gemini(
    api_key: str,
    model: str,
    prompt: str,
    system_instruction: str = "",
) -> str:
    """Call Google Gemini generateContent REST API."""
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload: dict[str, Any] = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 1200},
    }
    if system_instruction:
        payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}

    resp = requests.post(url, json=payload, timeout=30)
    if resp.status_code >= 400:
        try:
            err_msg = resp.json().get("error", {}).get("message", f"HTTP {resp.status_code}")
        except Exception:
            err_msg = f"HTTP {resp.status_code}"
        err = requests.HTTPError(err_msg)
        err.response = resp  # type: ignore[attr-defined]
        raise err

    data = resp.json()
    return (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "")
        .strip()
    )


def call_groq(
    api_key: str,
    prompt: str,
    system_instruction: str = "",
) -> str:
    """Call Groq OpenAI-compatible chat completions API as fallback."""
    messages = []
    if system_instruction:
        messages.append({"role": "system", "content": system_instruction})
    messages.append({"role": "user", "content": prompt})

    resp = requests.post(
        "https://api.groq.com/openai/v1/chat/completions",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={
            "model": GROQ_FALLBACK_MODEL,
            "messages": messages,
            "temperature": 0.2,
            "max_tokens": 1200,
        },
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    return data["choices"][0]["message"]["content"].strip()


def generate_with_resilience(
    gemini_key: str,
    groq_key: str,
    model: str,
    prompt: str,
    system_instruction: str = "",
) -> tuple[str, str]:
    """Call Gemini with HTTP 429 exponential backoff and optional Groq fallback."""
    if not gemini_key and not groq_key:
        raise ValueError("Please provide a Google Gemini API key (or Groq key) in the sidebar.")

    if gemini_key:
        delays = [1, 2, 4]
        for attempt in range(len(delays) + 1):
            try:
                text = call_gemini(gemini_key, model, prompt, system_instruction)
                return text, f"Gemini ({model})"
            except requests.HTTPError as exc:
                status = exc.response.status_code if exc.response is not None else 0
                if status == 429 and attempt < len(delays):
                    time.sleep(delays[attempt])
                    continue
                if groq_key:
                    break
                raise

    if groq_key:
        text = call_groq(groq_key, prompt, system_instruction)
        return text, f"Groq Fallback ({GROQ_FALLBACK_MODEL})"

    raise RuntimeError("Rate limit reached and no fallback provider succeeded.")


def find_release_zip() -> Path | None:
    """Locate the packaged Chrome extension ZIP if present."""
    for candidate in (Path("docs/sahayak-v1.0.0.zip"), Path("sahayak-v1.0.0.zip")):
        if candidate.is_file():
            return candidate
    return None


def main() -> None:
    st.set_page_config(
        page_title="Sahayak — AI Web Assistant",
        page_icon="⚡",
        layout="wide",
    )

    if "page_title" not in st.session_state:
        st.session_state.page_title = ""
    if "page_text" not in st.session_state:
        st.session_state.page_text = ""
    if "chat_messages" not in st.session_state:
        st.session_state.chat_messages = []
    if "last_summary" not in st.session_state:
        st.session_state.last_summary = ""

    with st.sidebar:
        st.title("⚡ Sahayak")
        st.caption("Companion Web App + Chrome MV3 Extension")

        gemini_key = st.text_input(
            "Google Gemini API Key",
            value=get_default_secret("GEMINI_API_KEY"),
            type="password",
            help="Stored only in your browser session.",
        )
        groq_key = st.text_input(
            "Groq API Key (Optional Fallback)",
            value=get_default_secret("GROQ_API_KEY"),
            type="password",
        )
        model = st.selectbox("Gemini Model", GEMINI_MODELS, index=0)
        language = st.radio("Response Language", ["English", "Hinglish"], horizontal=True)

        st.divider()
        zip_path = find_release_zip()
        if zip_path:
            st.download_button(
                label="Download Chrome Extension (.zip)",
                data=zip_path.read_bytes(),
                file_name="sahayak-v1.0.0.zip",
                mime="application/zip",
                use_container_width=True,
            )
            st.caption("Load unpacked via `chrome://extensions` with Developer mode enabled.")

    st.header("Sahayak — Web Summarizer & Grounded Chat")
    tab_summary, tab_chat, tab_extension = st.tabs(
        ["Article Summarizer", "Grounded Page Chat", "Chrome Extension"]
    )

    lang_instruction = HINGLISH_INSTRUCTION if language == "Hinglish" else "Respond clearly in English."

    with tab_summary:
        col_url, col_btn = st.columns([4, 1])
        with col_url:
            target_url = st.text_input(
                "Webpage URL",
                placeholder="https://en.wikipedia.org/wiki/Artificial_intelligence",
            )
        with col_btn:
            st.write("")
            st.write("")
            fetch_clicked = st.button("Fetch Page", use_container_width=True)

        if fetch_clicked and target_url.strip():
            with st.spinner("Extracting readable content..."):
                try:
                    title, text = extract_webpage_text(target_url.strip())
                    st.session_state.page_title = title
                    st.session_state.page_text = text
                    st.session_state.chat_messages = []
                    st.success(f"Loaded: {title} ({len(text):,} chars)")
                except Exception as exc:
                    st.error(f"Failed to fetch URL: {exc}")

        pasted_text = st.text_area(
            "Or paste article / document text directly",
            value=st.session_state.page_text,
            height=180,
        )
        if pasted_text != st.session_state.page_text:
            st.session_state.page_text = pasted_text[:MAX_CONTEXT_CHARS]

        if st.button("Summarise Content", type="primary"):
            if not st.session_state.page_text.strip():
                st.warning("Fetch a webpage or paste some text first.")
            else:
                summary_prompt = (
                    "Summarize the following webpage content using this exact structure:\n"
                    "### TL;DR\nOne-sentence executive summary.\n\n"
                    "### Key Points\nExactly 5 concise bullet points.\n\n"
                    "### Action Items / Next Steps\nConcrete next steps for the reader.\n\n"
                    f"Content:\n\"\"\"{st.session_state.page_text}\"\"\""
                )
                with st.spinner("Generating 3-part summary..."):
                    try:
                        output, provider = generate_with_resilience(
                            gemini_key=gemini_key,
                            groq_key=groq_key,
                            model=model,
                            prompt=summary_prompt,
                            system_instruction=lang_instruction,
                        )
                        st.session_state.last_summary = output
                        st.caption(f"Generated via {provider}")
                    except Exception as exc:
                        st.error(f"Summarization failed: {exc}")

        if st.session_state.last_summary:
            st.markdown(st.session_state.last_summary)

    with tab_chat:
        if not st.session_state.page_text.strip():
            st.info("Load a webpage or paste text in the **Article Summarizer** tab to ground the chat.")
        else:
            st.caption(
                f"Grounded in: **{st.session_state.page_title or 'Pasted Content'}** "
                f"({len(st.session_state.page_text):,} chars)"
            )

        for msg in st.session_state.chat_messages:
            with st.chat_message(msg["role"]):
                st.markdown(msg["content"])

        user_query = st.chat_input("Ask a question strictly about the loaded page...")
        if user_query:
            if not st.session_state.page_text.strip():
                st.warning("Please load or paste page content first.")
            else:
                st.session_state.chat_messages.append({"role": "user", "content": user_query})
                with st.chat_message("user"):
                    st.markdown(user_query)

                grounded_system = (
                    f"{lang_instruction}\n\n"
                    "You are Sahayak, grounded exclusively in the provided webpage text.\n"
                    f"Context:\n\"\"\"{st.session_state.page_text}\"\"\"\n\n"
                    "RULES:\n"
                    "1. Answer strictly using only facts directly stated in the context above.\n"
                    '2. If the answer is not in the context, state: "I cannot find this information on the current page."\n'
                    "3. Never invent facts, URLs, or external data."
                )

                with st.chat_message("assistant"):
                    with st.spinner("Thinking..."):
                        try:
                            answer, provider = generate_with_resilience(
                                gemini_key=gemini_key,
                                groq_key=groq_key,
                                model=model,
                                prompt=user_query,
                                system_instruction=grounded_system,
                            )
                            st.markdown(answer)
                            st.caption(f"via {provider}")
                            st.session_state.chat_messages.append(
                                {"role": "assistant", "content": answer}
                            )
                        except Exception as exc:
                            st.error(f"Chat failed: {exc}")

    with tab_extension:
        st.subheader("Full Browser Agent (Chrome Manifest V3 Extension)")
        st.markdown(
            """
            The full **Sahayak** Chrome Side Panel extension adds in-browser capabilities that
            only run inside Chrome:
            - **YouTube Timestamp Notes** with clickable `<video>` seek links
            - **Right-Click Context Menus** (*Explain*, *Translate*, *Draft Reply*)
            - **Screenshot & Ask** with visual crop box
            - **Numbered Element Badges & Step-by-Step Agent** (**Approve / Skip / Stop**)
            - **Deterministic Safety Rails** (banking/payment domain blocker, password/OTP blocker, and Submit/Pay/Delete confirmation modal)
            - **Chronological Audit Log** with CSV export
            """
        )


if __name__ == "__main__":
    main()
