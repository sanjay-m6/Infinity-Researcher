import React, { useState } from "react";
import { Mail, Lock, User, ArrowRight, Eye, EyeOff, Check } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useTheme } from "../../hooks/useTheme";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";
import { MicroWaveIcon } from "./components/AuthIcons";
import applicationIcon from "../../assets/application.png";

interface SignupModalProps {
  onSwitchToLogin: () => void;
}

export const SignupView: React.FC<SignupModalProps> = ({ onSwitchToLogin }) => {
  const { signupUser } = useApp();
  const { resolvedTheme } = useTheme();
  const reducedMotion = useReducedMotionPreference();
  const isDark = resolvedTheme === "dark";

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const hasMinLen = password.length >= 8;
  const passwordsMatch = Boolean(confirmPassword) && password === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (!username.trim() || username.length < 3) {
      setError("User ID must be at least 3 characters long.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setIsLoading(true);
    try {
      await signupUser(email.trim(), username.trim(), password, confirmPassword);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  };

  const inputClass = isDark
    ? "bg-white/[0.05] border-white/15 text-white placeholder:text-slate-400/75 focus:border-cyan-400/70 focus:ring-cyan-400/20"
    : "bg-white/85 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:ring-cyan-500/20";

  return (
    <div
      className={`w-full max-w-[420px] rounded-2xl border p-7 sm:p-8 backdrop-blur-xl transition-colors duration-200 ${
        isDark
          ? "bg-[#0b1224]/75 border-cyan-400/25 shadow-[0_24px_60px_-12px_rgba(2,6,23,0.8),0_0_32px_rgba(99,102,241,0.12)] ring-1 ring-violet-400/15"
          : "bg-white/75 border-sky-200/85 shadow-[0_22px_50px_-14px_rgba(37,99,235,0.16),0_0_0_1px_rgba(255,255,255,0.9)_inset] ring-1 ring-white/80"
      }`}
    >
      {/* Mobile Brand Fallback */}
      <div className="flex items-center gap-3 mb-5 lg:hidden">
        <div
          className={`w-10 h-10 rounded-xl border flex items-center justify-center p-2 shrink-0 ${
            isDark
              ? "bg-slate-900/80 border-white/10"
              : "bg-white border-sky-200/80"
          }`}
        >
          <img
            src={applicationIcon}
            alt="Infinity Researcher"
            className="w-full h-full object-contain"
          />
        </div>
        <span
          className={`text-[15px] font-semibold tracking-[-0.01em] ${
            isDark ? "text-white" : "text-slate-900"
          }`}
        >
          Infinity Researcher V2
        </span>
      </div>

      {/* Header + Micro-wave animation icon */}
      <div className="mb-5">
        <div className="flex items-center justify-between gap-3">
          <h1
            className={`text-2xl font-bold tracking-[-0.02em] ${
              isDark ? "text-white" : "text-slate-900"
            }`}
          >
            Create Local Account
          </h1>
          <MicroWaveIcon reducedMotion={reducedMotion} className="w-8 h-5 shrink-0" />
        </div>
        <p
          className={`text-[13px] mt-1 leading-snug ${
            isDark ? "text-slate-400" : "text-slate-500"
          }`}
        >
          Stored locally on this device with no cloud tracking
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className={`mb-4 p-3 rounded-xl border text-xs font-medium ${
            isDark
              ? "bg-rose-950/40 border-rose-500/35 text-rose-300"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Email */}
        <div>
          <label
            htmlFor="signup-email"
            className={`block text-xs font-medium mb-1.5 ${
              isDark ? "text-slate-200" : "text-slate-700"
            }`}
          >
            Email Address
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
              <Mail className="w-4 h-4" strokeWidth={1.6} />
            </div>
            <input
              id="signup-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="researcher@university.edu"
              className={`w-full h-10 pl-9 pr-3 text-[13px] rounded-xl border focus:outline-hidden focus:ring-2 transition-colors ${inputClass}`}
            />
          </div>
        </div>

        {/* Username / User ID */}
        <div>
          <label
            htmlFor="signup-username"
            className={`block text-xs font-medium mb-1.5 ${
              isDark ? "text-slate-200" : "text-slate-700"
            }`}
          >
            User ID (Username)
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
              <User className="w-4 h-4" strokeWidth={1.6} />
            </div>
            <input
              id="signup-username"
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="sanjay_research"
              className={`w-full h-10 pl-9 pr-3 text-[13px] rounded-xl border focus:outline-hidden focus:ring-2 transition-colors ${inputClass}`}
            />
          </div>
        </div>

        {/* Password */}
        <div>
          <label
            htmlFor="signup-password"
            className={`block text-xs font-medium mb-1.5 ${
              isDark ? "text-slate-200" : "text-slate-700"
            }`}
          >
            Password (min 8 chars)
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
              <Lock className="w-4 h-4" strokeWidth={1.6} />
            </div>
            <input
              id="signup-password"
              type={showPassword ? "text" : "password"}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className={`w-full h-10 pl-9 pr-10 text-[13px] rounded-xl border focus:outline-hidden focus:ring-2 transition-colors ${inputClass}`}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className={`absolute inset-y-0 right-0 pr-3 flex items-center cursor-pointer transition-colors ${
                isDark
                  ? "text-slate-400 hover:text-cyan-300"
                  : "text-slate-400 hover:text-slate-700"
              }`}
            >
              {showPassword ? (
                <EyeOff className="w-4 h-4" strokeWidth={1.6} />
              ) : (
                <Eye className="w-4 h-4" strokeWidth={1.6} />
              )}
            </button>
          </div>
        </div>

        {/* Confirm Password */}
        <div>
          <label
            htmlFor="signup-confirm-password"
            className={`block text-xs font-medium mb-1.5 ${
              isDark ? "text-slate-200" : "text-slate-700"
            }`}
          >
            Confirm Password
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
              <Lock className="w-4 h-4" strokeWidth={1.6} />
            </div>
            <input
              id="signup-confirm-password"
              type={showPassword ? "text" : "password"}
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••••••"
              className={`w-full h-10 pl-9 pr-3 text-[13px] rounded-xl border focus:outline-hidden focus:ring-2 transition-colors ${inputClass}`}
            />
          </div>
        </div>

        {/* Compact inline password rule checks */}
        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
              hasMinLen
                ? isDark
                  ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-300"
                  : "bg-emerald-50 border-emerald-200 text-emerald-700"
                : isDark
                  ? "bg-white/5 border-white/10 text-slate-400"
                  : "bg-slate-100/80 border-slate-200 text-slate-500"
            }`}
          >
            <Check className="w-3 h-3" strokeWidth={2} />
            <span>8+ characters</span>
          </span>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
              passwordsMatch
                ? isDark
                  ? "bg-cyan-500/15 border-cyan-400/35 text-cyan-300"
                  : "bg-cyan-50 border-cyan-200 text-cyan-700"
                : isDark
                  ? "bg-white/5 border-white/10 text-slate-400"
                  : "bg-slate-100/80 border-slate-200 text-slate-500"
            }`}
          >
            <Check className="w-3 h-3" strokeWidth={2} />
            <span>Passwords match</span>
          </span>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className={`w-full h-10 mt-1 px-4 rounded-xl font-semibold text-[13px] text-white flex items-center justify-center gap-2 cursor-pointer active:scale-[0.985] transition-[transform,box-shadow,filter] disabled:opacity-50 ${
            isDark
              ? "bg-[linear-gradient(90deg,#2563EB_0%,#6366F1_100%)] shadow-[0_10px_28px_-6px_rgba(79,70,229,0.55)] hover:brightness-110"
              : "bg-[linear-gradient(90deg,#2563EB_0%,#4F46E5_100%)] shadow-[0_10px_24px_-6px_rgba(37,99,235,0.45)] hover:brightness-105"
          }`}
        >
          <span>{isLoading ? "Creating Account..." : "Create Account"}</span>
          <ArrowRight className="w-4 h-4" strokeWidth={1.8} />
        </button>
      </form>

      <div
        className={`mt-5 pt-4 border-t text-center ${
          isDark ? "border-white/10" : "border-slate-200/80"
        }`}
      >
        <p className={`text-xs ${isDark ? "text-slate-400" : "text-slate-500"}`}>
          Already have a local profile?{" "}
          <button
            type="button"
            onClick={onSwitchToLogin}
            className={`font-semibold hover:underline cursor-pointer ${
              isDark ? "text-cyan-300" : "text-blue-600"
            }`}
          >
            Log In
          </button>
        </p>
      </div>
    </div>
  );
};
