import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { useApp } from "../../context/AppContext";
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from "lucide-react";
import { motionEase } from "../../lib/animations/tokens";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";

export const ToastContainer: React.FC = () => {
  const { toast } = useApp();
  const prefersReducedMotion = useReducedMotionPreference();

  const iconMap = {
    success: <CheckCircle2 className="w-4 h-4 text-success shrink-0" strokeWidth={1.5} />,
    warning: <AlertTriangle className="w-4 h-4 text-warning shrink-0" strokeWidth={1.5} />,
    error: <AlertCircle className="w-4 h-4 text-destructive shrink-0" strokeWidth={1.5} />,
    info: <Info className="w-4 h-4 text-info shrink-0" strokeWidth={1.5} />,
  };

  const borderStylesMap = {
    success: "border-success/30",
    warning: "border-warning/30",
    error: "border-destructive/30",
    info: "border-info/30",
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-8 right-5 z-[60] pointer-events-none flex flex-col gap-2 max-w-sm"
    >
      <AnimatePresence mode="wait">
        {toast && (
          <motion.div
            key={toast.id}
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: "translateY(100%)" }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, transform: "translateY(0%)" }
            }
            exit={{
              opacity: 0,
              ...(prefersReducedMotion ? {} : { transform: "translateY(100%)" }),
              transition: { duration: 0.16, ease: motionEase.out },
            }}
            transition={{
              duration: prefersReducedMotion ? 0.16 : 0.28,
              ease: motionEase.out,
            }}
            className={`pointer-events-auto flex items-center gap-3 px-4 py-3 bg-card border ${borderStylesMap[toast.type]} rounded-xl shadow-md dark:shadow-none text-sm text-foreground`}
          >
            {iconMap[toast.type]}
            <span className="font-medium text-xs sm:text-sm leading-snug">
              {toast.message}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
