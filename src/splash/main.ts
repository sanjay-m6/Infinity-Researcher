import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import logoDataUrl from "../assets/application.png?inline";
import "./splash.css";

type StartupPhase =
  | "starting"
  | "resolving_paths"
  | "opening_database"
  | "building_services"
  | "recovering_downloads"
  | "starting_background"
  | "creating_main_window"
  | "restoring_session"
  | "ready"
  | "error";

interface StartupSnapshot {
  phase: StartupPhase;
  progress: number;
  status: string;
  error: string | null;
  canRetry: boolean;
  ready: boolean;
  appVersion: string;
  attempt: number;
}

const isTauri =
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

const cardEl = document.getElementById("splash-card");
const logoEl = document.getElementById("splash-logo") as HTMLImageElement | null;
const statusEl = document.getElementById("splash-status");
const versionEl = document.getElementById("splash-version");
const progressEl = document.getElementById("splash-progress-fill");
const errorPanelEl = document.getElementById("splash-error-panel");
const errorTextEl = document.getElementById("splash-error-text");
const retryBtn = document.getElementById("splash-retry-btn") as HTMLButtonElement | null;
const quitBtn = document.getElementById("splash-quit-btn") as HTMLButtonElement | null;

if (logoEl) {
  logoEl.src = logoDataUrl;
}

document.addEventListener(
  "contextmenu",
  (event) => {
    event.preventDefault();
  },
  { capture: true }
);

window.addEventListener(
  "keydown",
  (event) => {
    const key = event.key.toLowerCase();
    if (
      event.key === "F5" ||
      ((event.ctrlKey || event.metaKey) && (key === "r" || key === "p")) ||
      (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight"))
    ) {
      event.preventDefault();
    }
  },
  { capture: true }
);

let handoffRequested = false;
let currentAttempt = 0;

function formatVersion(version: string | null | undefined): string {
  const cleaned = (version || "").trim().replace(/^v/i, "");
  return cleaned ? `v${cleaned}` : "";
}

function setVersionLabel(version: string | null | undefined): void {
  if (!versionEl) return;
  const formatted = formatVersion(version);
  if (formatted) {
    versionEl.textContent = formatted;
    versionEl.classList.add("is-visible");
  }
}

function requestHandoffCompletion(): void {
  if (handoffRequested) return;
  handoffRequested = true;
  if (isTauri) {
    void invoke("startup_finish_handoff").catch(() => {});
  }
}

function triggerExitTransition(): void {
  if (!cardEl || cardEl.classList.contains("is-exiting")) return;

  const prefersReduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (prefersReduced) {
    requestHandoffCompletion();
    return;
  }

  let finished = false;
  const complete = () => {
    if (finished) return;
    finished = true;
    cardEl.removeEventListener("transitionend", onEnd);
    requestHandoffCompletion();
  };

  const onEnd = (event: TransitionEvent) => {
    if (event.target === cardEl && event.propertyName === "opacity") {
      complete();
    }
  };

  cardEl.addEventListener("transitionend", onEnd);
  cardEl.classList.add("is-exiting");
  // Safety fallback in case Chromium skips transitionend when window loses compositor ticks.
  window.setTimeout(complete, 240);
}

function applySnapshot(snapshot: StartupSnapshot): void {
  if (snapshot.attempt < currentAttempt) return;
  currentAttempt = snapshot.attempt;

  if (snapshot.appVersion) {
    setVersionLabel(snapshot.appVersion);
  }

  const clamped = Math.max(4, Math.min(100, Number(snapshot.progress) || 0));
  if (progressEl) {
    progressEl.style.setProperty("--splash-progress", String(clamped / 100));
  }

  if (statusEl) {
    statusEl.textContent = snapshot.status || "Initializing...";
    statusEl.title = snapshot.status || "";
  }

  const isError = snapshot.phase === "error";
  const isReady = snapshot.ready || snapshot.phase === "ready";

  if (cardEl) {
    cardEl.dataset.state = isError ? "error" : isReady ? "ready" : "loading";
  }

  if (errorPanelEl && errorTextEl) {
    if (isError) {
      const msg =
        snapshot.error || "Unable to complete application startup. Please retry.";
      errorTextEl.textContent = msg;
      errorTextEl.title = msg;
      errorPanelEl.hidden = false;
      if (retryBtn) {
        retryBtn.disabled = !snapshot.canRetry;
        retryBtn.focus();
      }
    } else {
      errorPanelEl.hidden = true;
      errorTextEl.textContent = "";
      errorTextEl.title = "";
      if (retryBtn) {
        retryBtn.disabled = false;
      }
    }
  }

  if (isReady) {
    triggerExitTransition();
  }
}

async function initSplash(): Promise<void> {
  if (cardEl) {
    cardEl.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || !isTauri) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("button, a, .no-drag")) return;
      void getCurrentWindow()
        .startDragging()
        .catch(() => {});
    });
  }

  retryBtn?.addEventListener("click", () => {
    if (!isTauri || !retryBtn) return;
    retryBtn.disabled = true;
    if (statusEl) {
      statusEl.textContent = "Retrying startup...";
    }
    if (cardEl) {
      cardEl.dataset.state = "loading";
    }
    if (errorPanelEl) {
      errorPanelEl.hidden = true;
    }
    void invoke("startup_retry").catch((err) => {
      if (errorPanelEl && errorTextEl) {
        errorTextEl.textContent = String(err || "Unable to restart initialization.");
        errorPanelEl.hidden = false;
      }
      if (cardEl) {
        cardEl.dataset.state = "error";
      }
      retryBtn.disabled = false;
    });
  });

  quitBtn?.addEventListener("click", () => {
    if (!isTauri) return;
    void invoke("startup_quit").catch(() => {});
  });

  if (!isTauri) {
    return;
  }

  let unlisten: UnlistenFn | null = null;
  try {
    // Subscribe before fetching initial snapshot so no intermediate event is missed.
    unlisten = await listen<StartupSnapshot>("startup://progress", (event) => {
      if (event.payload) {
        applySnapshot(event.payload);
      }
    });
  } catch {
    // Fall through to snapshot fetch; window can still show current state.
  }

  window.addEventListener("beforeunload", () => {
    unlisten?.();
  });

  try {
    const initial = await invoke<StartupSnapshot>("startup_get_state");
    if (initial) {
      applySnapshot(initial);
    }
  } catch {
    // Ignore; version fallback runs below.
  }

  if (!versionEl?.textContent) {
    try {
      setVersionLabel(await getVersion());
    } catch {
      // Leave blank if version IPC is unavailable.
    }
  }

  // Wait for two painted frames so WebView2 presents the complete dark splash card immediately
  // without a white or blank transparent flash, with a timeout fallback because Windows WebView2
  // can pause requestAnimationFrame while the window is initially hidden (visible: false).
  let splashReadySent = false;
  let splashRaf1 = 0;
  let splashRaf2 = 0;
  let splashFallbackTimer = 0;
  const signalSplashReady = () => {
    if (splashReadySent) return;
    splashReadySent = true;
    cancelAnimationFrame(splashRaf1);
    cancelAnimationFrame(splashRaf2);
    window.clearTimeout(splashFallbackTimer);
    void invoke("startup_splash_ready").catch(() => {});
  };

  splashRaf1 = requestAnimationFrame(() => {
    splashRaf2 = requestAnimationFrame(signalSplashReady);
  });
  splashFallbackTimer = window.setTimeout(signalSplashReady, 100);
}

void initSplash();
