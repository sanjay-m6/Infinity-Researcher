import React, { useState } from "react";
import { Lock, Unlock, LogOut, ShieldAlert, Eye, EyeOff } from "lucide-react";
import { useApp } from "../../context/AppContext";

export const LockScreenView: React.FC = () => {
  const { user, unlockApplication, logoutUser } = useApp();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError("Please enter your password.");
      return;
    }
    setError(null);
    setIsLoading(true);
    try {
      await unlockApplication(password);
      setPassword("");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-background/85 backdrop-blur-xs text-foreground motion-enter-backdrop">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 shadow-sm dark:shadow-none motion-enter-modal">
        <div className="mb-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-background border border-border text-muted-foreground flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" strokeWidth={1.5} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground">
                Application Locked
              </h2>
              <p className="font-mono text-[11px] tabular-nums text-muted-foreground truncate">
                {user?.username || "Researcher"}
              </p>
            </div>
          </div>
          <p className="text-[13px] text-muted-foreground leading-snug">
            Enter your password to resume your workspace
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 p-3 rounded-lg bg-destructive/10 border border-destructive/25 text-destructive text-xs font-medium flex items-center gap-2"
          >
            <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleUnlock} className="space-y-4">
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              autoFocus
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password to unlock"
              className="w-full h-10 pl-3 pr-10 text-[13px] rounded-lg bg-background border border-border text-foreground placeholder:text-muted-foreground/70 focus:outline-hidden focus:ring-2 focus:ring-ring/20 focus:border-ring transition-colors font-mono"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute inset-y-0 right-0 pr-3 flex items-center text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
            >
              {showPassword ? (
                <EyeOff className="w-4 h-4" strokeWidth={1.5} />
              ) : (
                <Eye className="w-4 h-4" strokeWidth={1.5} />
              )}
            </button>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full h-10 px-4 rounded-lg font-medium text-[13px] text-primary-foreground bg-primary hover:bg-primary-hover active:scale-[0.98] transition-[transform,background-color] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <span>{isLoading ? "Unlocking" : "Unlock Application"}</span>
            <Unlock className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-border flex items-center justify-center">
          <button
            type="button"
            onClick={logoutUser}
            className="flex items-center gap-2 text-xs text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.5} />
            <span>Switch account or Log out</span>
          </button>
        </div>
      </div>
    </div>
  );
};
