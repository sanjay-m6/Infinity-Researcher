import React, { useState } from "react";
import { motion } from "motion/react";
import { useTheme } from "../../hooks/useTheme";
import { useApp } from "../../context/AppContext";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";
import { motionEase } from "../../lib/animations/tokens";
import { LoginView } from "./LoginView";
import { SignupView } from "./SignupView";
import { AuthKineticBackground } from "./components/AuthKineticBackground";
import { InfinityRibbonScene } from "./components/InfinityRibbonScene";
import { InfinityBrandMark } from "./components/AuthIcons";

export const AuthView: React.FC = () => {
  const { resolvedTheme } = useTheme();
  const { backendHealth } = useApp();
  const reducedMotion = useReducedMotionPreference();
  const [mode, setMode] = useState<"login" | "signup">("login");

  const isDark = resolvedTheme === "dark";
  const isHealthy = backendHealth?.status === "healthy";
  const appVersion = backendHealth?.app_version || "0.2.3";

  return (
    <div
      className={`relative w-full h-full flex flex-col overflow-hidden ${
        isDark ? "text-slate-100" : "text-slate-900"
      }`}
    >
      {/* Full-bleed V2 flowing light waves & particles */}
      <AuthKineticBackground isDark={isDark} reducedMotion={reducedMotion} />

      {/* Scrollable main canvas (3-zone on xl, 2-col on lg, stacked on narrow) */}
      <div className="relative z-10 flex-1 overflow-y-auto px-5 sm:px-8 lg:px-10 xl:px-14 py-6 flex items-center justify-center">
        <div className="w-full max-w-[1440px] my-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[minmax(360px,430px)_minmax(300px,1fr)_420px] items-center gap-8 xl:gap-6">
          {/* LEFT ZONE: V2 badge, Heading, Tagline, compact ribbon (lg only), Feature cards */}
          <div className="hidden lg:flex flex-col space-y-5 min-w-0">
            <div className="space-y-3">
              {/* Top pill badge + Local-first workspace */}
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-semibold tracking-[0.06em] uppercase backdrop-blur-md ${
                    isDark
                      ? "bg-slate-900/75 border-cyan-400/30 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.16)]"
                      : "bg-white/85 border-sky-200 text-sky-700 shadow-[0_2px_10px_rgba(6,182,212,0.14)]"
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
                  <span>{isDark ? "V2 ANIMATION • ACTIVE" : "VERSION 2.0 • ANIMATED"}</span>
                </span>
                <span
                  className={`text-xs font-medium ${
                    isDark ? "text-cyan-300" : "text-blue-600"
                  }`}
                >
                  Local-first workspace
                </span>
              </div>

              {/* Heading + Infinity Brand Mark */}
              <div className="flex items-center gap-3">
                <InfinityBrandMark className="w-10 h-6 shrink-0" />
                <h1
                  className={`text-3xl xl:text-[34px] font-bold tracking-[-0.025em] leading-[1.12] bg-clip-text text-transparent ${
                    isDark
                      ? "bg-[linear-gradient(95deg,#FFFFFF_0%,#E0F2FE_48%,#67E8F9_100%)]"
                      : "bg-[linear-gradient(95deg,#0F172A_0%,#1E3A8A_55%,#2563EB_100%)]"
                  }`}
                >
                  Infinity Researcher V2
                </h1>
              </div>

              <p
                className={`text-[13px] xl:text-sm leading-relaxed max-w-[440px] ${
                  isDark ? "text-slate-300/90" : "text-slate-600"
                }`}
              >
                A local-first research desk for organizing projects, reviewing papers,
                drafting manuscripts, and tracking submissions without mixing your work.
              </p>
            </div>

            {/* 2-col fallback (1024-1279px): ribbon sits below tagline */}
            <div className="block xl:hidden py-1">
              <InfinityRibbonScene
                isDark={isDark}
                reducedMotion={reducedMotion}
                showLabels={true}
              />
            </div>
          </div>

          {/* CENTER ZONE (xl >= 1280px): Floating 3D kinetic infinity ribbon centerpiece */}
          <div className="hidden xl:flex items-center justify-center min-w-0 px-2">
            <InfinityRibbonScene
              isDark={isDark}
              reducedMotion={reducedMotion}
              showLabels={true}
            />
          </div>

          {/* RIGHT ZONE: Elevated frosted glass Sign In / Create Account Card */}
          <div className="w-full max-w-[420px] mx-auto lg:mx-0">
            <motion.div
              key={mode}
              initial={reducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.18, ease: motionEase.out }}
            >
              {mode === "signup" ? (
                <SignupView onSwitchToLogin={() => setMode("login")} />
              ) : (
                <LoginView onSwitchToSignup={() => setMode("signup")} />
              )}
            </motion.div>
          </div>
        </div>
      </div>

      {/* Dedicated V2 Auth Bottom Status Bar (truthful live health + version) */}
      <footer
        className={`relative z-10 h-8 w-full shrink-0 border-t px-4 flex items-center justify-between gap-4 text-[11px] select-none backdrop-blur-md transition-colors duration-200 ${
          isDark
            ? "bg-[#050811]/80 border-white/[0.07] text-slate-400"
            : "bg-white/75 border-slate-200/80 text-slate-500"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span className="font-mono text-[10px] tabular-nums shrink-0">
            v{appVersion}
          </span>
          <span aria-hidden="true">•</span>
          <span className="truncate">Data stored locally on this device</span>
          <span aria-hidden="true" className="hidden sm:inline">
            •
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isHealthy ? "bg-emerald-500" : "bg-slate-400"
              }`}
            />
            <span className={isHealthy ? (isDark ? "text-emerald-400" : "text-emerald-700") : ""}>
              {isHealthy
                ? isDark
                  ? "Local Core Active"
                  : "Connected"
                : "Local Core Ready"}
            </span>
          </span>
        </div>

        <div className="hidden md:block text-[11px] truncate">
          Infinity Researcher • Local-first academic research workspace
        </div>

        <div className="hidden lg:block w-24 shrink-0" aria-hidden="true" />
      </footer>
    </div>
  );
};
