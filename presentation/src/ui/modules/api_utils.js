/* Markedown UI Shared Utilities — escaping, URL/hex safety, resilient timeout-aware fetch, toasts, time & clipboard. */

(() => {
  "use strict";

  const DEFAULT_TIMEOUT_MS = 15000;

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    const s = String(url ?? "").trim();
    if (!s || s.includes("..") || /[\r\n\0]/.test(s)) return "";
    if (
      s.startsWith("/outputs/") ||
      s.startsWith("/app/") ||
      s.startsWith("/base-templates/")
    ) {
      return s;
    }
    if (/^https?:\/\/(localhost|127\.0\.0\.1):(3100|3200|8000)(\/|$)/i.test(s)) {
      return s;
    }
    return "";
  }

  function safeHex(val, fallback = "#266df0") {
    const s = String(val ?? "").trim();
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s) ? s : fallback;
  }

  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function fmtTime(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      return d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return String(iso);
    }
  }

  function toast(message, kind = "ok", opts = {}) {
    const stack = document.querySelector("#toast-stack");
    if (!stack) return;
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.setAttribute("role", kind === "err" ? "alert" : "status");
    el.textContent = String(message ?? "");
    stack.appendChild(el);
    const duration = Number(opts.durationMs) > 0 ? Number(opts.durationMs) : 4200;
    window.setTimeout(() => el.remove(), duration);
  }

  async function apiJson(url, opts = {}) {
    const {
      timeoutMs = DEFAULT_TIMEOUT_MS,
      retries = 0,
      retryDelayMs = 650,
      signal: externalSignal,
      headers: customHeaders,
      ...restOpts
    } = opts || {};

    const maxAttempts = Math.max(1, Number(retries || 0) + 1);
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const hasTimeout =
        typeof AbortController === "function" &&
        typeof timeoutMs === "number" &&
        Number.isFinite(timeoutMs) &&
        timeoutMs > 0;
      const controller = hasTimeout ? new AbortController() : null;
      let timedOut = false;
      let timerId = null;

      const onExternalAbort = () => {
        if (controller && !controller.signal.aborted) {
          controller.abort();
        }
      };

      if (controller && externalSignal) {
        if (externalSignal.aborted) {
          controller.abort();
        } else {
          externalSignal.addEventListener("abort", onExternalAbort, { once: true });
        }
      }

      if (controller) {
        timerId = window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
      }

      try {
        const res = await fetch(url, {
          headers: { "Content-Type": "application/json", ...(customHeaders || {}) },
          ...restOpts,
          signal: controller ? controller.signal : externalSignal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const httpErr = new Error(data.detail || data.error || `HTTP ${res.status}`);
          httpErr.status = res.status;
          httpErr.retryable = res.status >= 500 || res.status === 408 || res.status === 429;
          throw httpErr;
        }
        return data;
      } catch (err) {
        let normalized = err;
        if (timedOut) {
          const secs = Math.max(1, Math.round(timeoutMs / 1000));
          normalized = new Error(
            `Request timed out after ${secs}s — the Markedown backend may be busy or offline.`,
          );
          normalized.code = "TIMEOUT";
          normalized.retryable = true;
        } else if (externalSignal?.aborted || err?.name === "AbortError") {
          normalized = new Error("Request cancelled.");
          normalized.code = "ABORTED";
          normalized.retryable = false;
        } else if (err instanceof TypeError || err?.name === "TypeError") {
          const offline = typeof navigator !== "undefined" && navigator.onLine === false;
          normalized = new Error(
            offline
              ? "You appear to be offline — check your network connection and retry."
              : "Unable to reach the Markedown backend (:8000) — check that the server is running.",
          );
          normalized.code = offline ? "OFFLINE" : "NETWORK";
          normalized.retryable = true;
        }

        lastError = normalized;
        const canRetry = Boolean(normalized?.retryable) && attempt + 1 < maxAttempts;
        if (!canRetry) {
          throw normalized;
        }
        await sleep(Math.max(100, Number(retryDelayMs) || 650) * (attempt + 1));
      } finally {
        if (timerId !== null) window.clearTimeout(timerId);
        if (controller && externalSignal) {
          externalSignal.removeEventListener("abort", onExternalAbort);
        }
      }
    }

    throw lastError || new Error("Request failed.");
  }

  function apiJsonWithRetry(url, opts = {}) {
    return apiJson(url, {
      retries: 2,
      retryDelayMs: 650,
      ...opts,
    });
  }

  async function copyTextToClipboard(text) {
    const value = String(text ?? "");
    if (!value) {
      throw new Error("Nothing available to copy.");
    }
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch {
        // Fall through to legacy textarea copy
      }
    }
    if (typeof document !== "undefined" && document.body) {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      ta.remove();
      if (ok) return true;
    }
    throw new Error("Clipboard unavailable.");
  }

  window.MarkedownUI = window.MarkedownUI || {};
  window.MarkedownUI.utils = {
    esc,
    safeUrl,
    safeHex,
    apiJson,
    apiJsonWithRetry,
    toast,
    fmtTime,
    fmtDate: fmtTime,
    copyTextToClipboard,
    sleep,
  };
})();
