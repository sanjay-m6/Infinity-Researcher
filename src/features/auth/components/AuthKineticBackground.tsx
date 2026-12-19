import React, { useEffect, useRef } from "react";

interface AuthKineticBackgroundProps {
  isDark: boolean;
  reducedMotion: boolean;
}

interface DustParticle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  hue: "cyan" | "blue" | "violet";
}

/**
 * Full-bleed Canvas2D flowing light waves & drifting particles for V2 AuthView.
 * Degrades cleanly to CSS gradient surfaces in jsdom/Vitest or reduced-motion mode.
 */
export const AuthKineticBackground: React.FC<AuthKineticBackgroundProps> = ({
  isDark,
  reducedMotion,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let t = 0;

    // Seed deterministic particles so layout is steady across renders
    const particles: DustParticle[] = Array.from({ length: 42 }, (_, i) => {
      const s1 = Math.sin(i * 12.9898) * 43758.5453;
      const s2 = Math.sin(i * 78.233) * 19341.123;
      const s3 = Math.sin(i * 45.164) * 31921.873;
      const f1 = s1 - Math.floor(s1);
      const f2 = s2 - Math.floor(s2);
      const f3 = s3 - Math.floor(s3);
      return {
        x: f1,
        y: f2,
        r: 1 + f3 * 1.9,
        vx: (f3 - 0.5) * 0.00018,
        vy: -0.00008 - f1 * 0.00012,
        alpha: 0.2 + f2 * 0.45,
        hue: i % 3 === 0 ? "cyan" : i % 3 === 1 ? "blue" : "violet",
      };
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawWaveBand = (
      baseYRatio: number,
      amplitude: number,
      freq: number,
      phase: number,
      strokeColors: [string, string, string],
      lineWidth: number,
      glowAlpha: number
    ) => {
      ctx.beginPath();
      const steps = 64;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = u * width;
        const y =
          height * baseYRatio +
          Math.sin(u * freq * Math.PI + phase) * amplitude +
          Math.cos(u * freq * 0.5 * Math.PI - phase * 0.6) * (amplitude * 0.45);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const grad = ctx.createLinearGradient(0, 0, width, height * 0.4);
      grad.addColorStop(0, strokeColors[0]);
      grad.addColorStop(0.5, strokeColors[1]);
      grad.addColorStop(1, strokeColors[2]);
      ctx.strokeStyle = grad;
      ctx.lineWidth = lineWidth;
      ctx.globalAlpha = glowAlpha;
      ctx.stroke();
    };

    const renderFrame = (timeSec: number) => {
      ctx.clearRect(0, 0, width, height);

      // Atmospheric soft radial corner accents
      const g1 = ctx.createRadialGradient(
        width * 0.48,
        height * 0.48,
        20,
        width * 0.48,
        height * 0.48,
        Math.max(width, height) * 0.52
      );
      if (isDark) {
        g1.addColorStop(0, "rgba(34, 211, 238, 0.08)");
        g1.addColorStop(0.45, "rgba(79, 70, 229, 0.06)");
        g1.addColorStop(1, "rgba(4, 6, 14, 0)");
      } else {
        g1.addColorStop(0, "rgba(56, 189, 248, 0.14)");
        g1.addColorStop(0.5, "rgba(129, 140, 248, 0.08)");
        g1.addColorStop(1, "rgba(255, 255, 255, 0)");
      }
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, width, height);

      // Flowing translucent kinetic sine ribbons
      const palette: [string, string, string] = isDark
        ? ["rgba(6, 182, 212, 0.55)", "rgba(59, 130, 246, 0.5)", "rgba(139, 92, 246, 0.5)"]
        : ["rgba(6, 182, 212, 0.35)", "rgba(56, 189, 248, 0.32)", "rgba(129, 140, 248, 0.28)"];

      ctx.save();
      drawWaveBand(0.54, 48, 2.2, timeSec * 0.32, palette, isDark ? 44 : 58, isDark ? 0.12 : 0.16);
      drawWaveBand(0.58, 36, 2.6, -timeSec * 0.26 + 1.1, palette, isDark ? 18 : 26, isDark ? 0.18 : 0.22);
      drawWaveBand(0.52, 28, 3.0, timeSec * 0.4 + 2.2, palette, 1.5, isDark ? 0.32 : 0.28);
      drawWaveBand(0.62, 24, 2.0, -timeSec * 0.2 + 0.5, palette, 1.2, isDark ? 0.22 : 0.2);
      ctx.restore();

      // Subtle drifting particles
      for (const p of particles) {
        if (!reducedMotion) {
          p.x = (p.x + p.vx + 1) % 1;
          p.y = (p.y + p.vy + 1) % 1;
        }
        const px = p.x * width;
        const py = p.y * height;
        const color =
          p.hue === "cyan"
            ? isDark
              ? `rgba(103, 232, 249, ${p.alpha})`
              : `rgba(8, 145, 178, ${p.alpha * 0.48})`
            : p.hue === "blue"
              ? isDark
                ? `rgba(96, 165, 250, ${p.alpha})`
                : `rgba(37, 99, 235, ${p.alpha * 0.4})`
              : isDark
                ? `rgba(167, 139, 250, ${p.alpha})`
                : `rgba(124, 58, 237, ${p.alpha * 0.38})`;
        ctx.beginPath();
        ctx.globalAlpha = 1;
        ctx.fillStyle = color;
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    resize();
    renderFrame(0);

    const onResize = () => {
      resize();
      renderFrame(t);
    };
    window.addEventListener("resize", onResize);

    if (!reducedMotion) {
      let last = performance.now();
      const tick = (now: number) => {
        if (!document.hidden) {
          const dt = Math.min(0.05, (now - last) / 1000);
          t += dt;
          renderFrame(t);
        }
        last = now;
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener("resize", onResize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isDark, reducedMotion]);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden transition-colors duration-300 ${
        isDark
          ? "bg-[linear-gradient(145deg,#080B16_0%,#050811_55%,#04060E_100%)]"
          : "bg-[linear-gradient(145deg,#F8FAFC_0%,#F0F7FF_48%,#FFFFFF_100%)]"
      }`}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full block" />
    </div>
  );
};
