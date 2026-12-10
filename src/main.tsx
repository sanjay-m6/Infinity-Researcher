import "./theme-init";
import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { App } from "./app/App";
import { isTauriEnvironment } from "./lib/tauri-bridge";
import "./styles/index.css";

const BootRootWrapper: React.FC = () => {
  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as unknown as { __INFINITY_MOUNTED__?: boolean }).__INFINITY_MOUNTED__ =
        true;
    }

    if (isTauriEnvironment()) {
      const raf = requestAnimationFrame(() => {
        void invoke<void>("app_frontend_ready").catch(() => {});
      });
      return () => cancelAnimationFrame(raf);
    }
  }, []);

  return <App />;
};

// Global error fallback to guarantee the UI never silently degrades into a blank screen before mounting
if (typeof window !== "undefined") {
  // Block default browser right-click context menu (Back, Refresh, Save as, Print, More tools)
  document.addEventListener(
    "contextmenu",
    (event) => {
      event.preventDefault();
    },
    { capture: true }
  );

  // Block default browser accelerator keys (F5, Ctrl+R, Ctrl+P, Alt+Left/Right)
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

  const showFallback = (msg: string) => {
    console.error("Global startup error:", msg);
    const showBoot = (
      window as unknown as { __INFINITY_SHOW_BOOT_ERROR__?: (m: string) => void }
    ).__INFINITY_SHOW_BOOT_ERROR__;
    if (typeof showBoot === "function") {
      showBoot(msg || "An unexpected startup error occurred.");
    }
  };

  window.addEventListener("error", (event) => {
    if (
      !(window as unknown as { __INFINITY_MOUNTED__?: boolean }).__INFINITY_MOUNTED__
    ) {
      showFallback(
        (event.error && event.error.message) ||
          event.message ||
          "An unexpected startup error occurred."
      );
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : String(reason);
    console.error("Unhandled promise rejection:", msg);
  });
}

const rootElement = document.getElementById("root");
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <BootRootWrapper />
    </React.StrictMode>
  );
}
