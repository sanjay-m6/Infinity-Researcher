import React, { useEffect, useRef, useState } from "react";
import { FileText } from "lucide-react";

interface InfinityRibbonSceneProps {
  isDark: boolean;
  reducedMotion: boolean;
  showLabels?: boolean;
  className?: string;
}

interface RibbonSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  z: number;
  t: number;
  width: number;
  alpha: number;
  hueMix: number;
  strand: number;
  isCore: boolean;
}

interface EnergyComet {
  phase: number;
  speed: number;
  lane: number;
  length: number;
  radius: number;
  colorKind: 0 | 1 | 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Interpolates smoothly around Cyan -> Electric Blue -> Violet -> Sky -> Cyan
 * so the ribbon loop has zero harsh seam at t = 0 / 2π.
 */
function sampleRibbonRgb(t: number, isDark: boolean): [number, number, number] {
  const stops: [number, number, number][] = isDark
    ? [
        [34, 211, 238], // cyan-400
        [59, 130, 246], // blue-500
        [139, 92, 246], // violet-500
        [96, 165, 250], // blue-400
        [34, 211, 238], // loop back cleanly
      ]
    : [
        [6, 182, 212], // cyan-500
        [37, 99, 235], // blue-600
        [124, 58, 237], // violet-600
        [14, 165, 233], // sky-500
        [6, 182, 212], // loop back cleanly
      ];

  const u = (((t % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
  const scaled = u * (stops.length - 1);
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  const c0 = stops[idx];
  const c1 = stops[Math.min(idx + 1, stops.length - 1)];
  return [
    Math.round(lerp(c0[0], c1[0], frac)),
    Math.round(lerp(c0[1], c1[1], frac)),
    Math.round(lerp(c0[2], c1[2], frac)),
  ];
}

/**
 * Centerpiece 3D depth-sorted kinetic infinity ribbon (true over-under crossing,
 * twisted braided silk strands, tapered energy comet trails, and orbiting paper nodes).
 * Uses high-DPI Canvas2D with automatic SVG fallback when 2D context is unavailable.
 */
export const InfinityRibbonScene: React.FC<InfinityRibbonSceneProps> = ({
  isDark,
  reducedMotion,
  showLabels = true,
  className = "",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paperRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [canvasUnavailable, setCanvasUnavailable] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext?.("2d");
    if (!ctx) {
      setCanvasUnavailable(true);
      return;
    }

    let rafId = 0;
    let width = 520;
    let height = 300;
    let t = 0;

    // Tapered glowing energy streams gliding smoothly along the ribbon
    const comets: EnergyComet[] = Array.from({ length: 26 }, (_, i) => ({
      phase: (i / 26) * Math.PI * 2 + (i % 3) * 0.14,
      speed: 0.52 + (i % 4) * 0.11,
      lane: ((i % 5) - 2) * 3.8,
      length: 0.22 + (i % 3) * 0.08,
      radius: 1.1 + (i % 3) * 0.55,
      colorKind: (i % 3) as 0 | 1 | 2,
    }));

    // Subtle ambient outer sparkles (fixed deterministic positions)
    const sparkles = Array.from({ length: 22 }, (_, i) => {
      const a = ((i * 2.39996) % (Math.PI * 2));
      const r = 0.85 + ((i * 0.37) % 0.42);
      return {
        ang: a,
        rad: r,
        size: 1.2 + (i % 3) * 0.8,
        twinkle: i * 1.17,
      };
    });

    // Parametric smooth figure-8 curve with genuine front-over-back crossing at center:
    // t = pi/2  -> (0, 0, +1) front crossing
    // t = 3pi/2 -> (0, 0, -1) back crossing
    const sampleCenter = (
      theta: number,
      rx: number,
      ry: number,
      cx: number,
      cy: number,
      timeSec: number
    ) => {
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const sin2T = Math.sin(2 * theta);
      const x = rx * cosT;
      const y = ry * sin2T;
      // Gentle slow tilt breathing on the depth axis only (keeps crossing razor-sharp)
      const z = sinT;
      const perspective = 1 + z * 0.11;
      const roll = Math.sin(timeSec * 0.35) * 0.025;
      const px = x * Math.cos(roll) - y * Math.sin(roll);
      const py = x * Math.sin(roll) + y * Math.cos(roll);
      return {
        x: cx + px * perspective,
        y: cy + py * perspective,
        z,
      };
    };

    const sampleStrandPoint = (
      theta: number,
      rx: number,
      ry: number,
      cx: number,
      cy: number,
      timeSec: number,
      offsetScale: number,
      twistPhase: number
    ) => {
      const eps = 0.015;
      const c = sampleCenter(theta, rx, ry, cx, cy, timeSec);
      const n = sampleCenter(theta + eps, rx, ry, cx, cy, timeSec);
      const dx = n.x - c.x;
      const dy = n.y - c.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const twist = Math.sin(theta * 2 + twistPhase + timeSec * 0.75);
      const spread = offsetScale * twist;
      return {
        x: c.x + nx * spread,
        y: c.y + ny * spread,
        z: c.z + Math.cos(theta * 2 + twistPhase + timeSec * 0.75) * 0.16,
      };
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(260, rect.width || 520);
      height = Math.max(220, rect.height || 300);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const updateFloatingPapers = (timeSec: number) => {
      const targets = [
        { baseX: -12, baseY: -6, rot: -10, phase: 0.4 },
        { baseX: 10, baseY: -10, rot: 11, phase: 2.1 },
        { baseX: -2, baseY: 8, rot: 7, phase: 3.9 },
      ];
      paperRefs.current.forEach((el, idx) => {
        if (!el) return;
        const cfg = targets[idx];
        const bobY = reducedMotion ? 0 : Math.sin(timeSec * 1.15 + cfg.phase) * 5;
        const swayR = reducedMotion ? 0 : Math.cos(timeSec * 0.8 + cfg.phase) * 2;
        el.style.transform = `translate3d(0, ${bobY.toFixed(2)}px, 0) rotate(${(cfg.rot + swayR).toFixed(2)}deg)`;
      });
    };

    const renderFrame = (timeSec: number) => {
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.51;
      const rx = Math.min(width * 0.34, 172);
      const ry = Math.min(height * 0.255, 76);

      // 1. Soft atmospheric core glow behind the loop
      const aura = ctx.createRadialGradient(cx, cy, 8, cx, cy, rx * 1.25);
      if (isDark) {
        aura.addColorStop(0, "rgba(56, 189, 248, 0.24)");
        aura.addColorStop(0.45, "rgba(139, 92, 246, 0.14)");
        aura.addColorStop(1, "rgba(4, 6, 14, 0)");
      } else {
        aura.addColorStop(0, "rgba(56, 189, 248, 0.24)");
        aura.addColorStop(0.48, "rgba(129, 140, 248, 0.14)");
        aura.addColorStop(1, "rgba(255, 255, 255, 0)");
      }
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, width, height);

      // 2. Delicate concentric elliptical orbit ring for depth framing
      ctx.save();
      ctx.strokeStyle = isDark
        ? "rgba(125, 211, 252, 0.14)"
        : "rgba(59, 130, 246, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 1.18, ry * 1.52, -0.06, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = isDark
        ? "rgba(167, 139, 250, 0.1)"
        : "rgba(124, 58, 237, 0.1)";
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 0.96, ry * 1.72, 0.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 3. Build depth-sorted braided silk ribbon segments (true over/under occlusion!)
      const segCount = 192;
      const dTheta = (Math.PI * 2) / segCount;
      const segments: RibbonSegment[] = [];

      // (offsetScale, twistPhase, baseWidth, baseAlpha, isCore)
      const layers: [number, number, number, number, boolean][] = [
        [0, 0, 26, isDark ? 0.18 : 0.17, false], // wide outer silk body glow
        [10.5, 0.0, 9.5, isDark ? 0.42 : 0.36, false], // twisted outer strand A
        [10.5, Math.PI, 9.0, isDark ? 0.38 : 0.33, false], // twisted outer strand B
        [5.5, 1.05, 5.2, isDark ? 0.72 : 0.65, false], // braided filament C
        [3.2, -0.85, 3.0, isDark ? 0.9 : 0.85, true], // crisp luminous silk highlight D
        [0, 0, 1.8, isDark ? 0.95 : 0.92, true], // bright white-cyan center spine
      ];

      layers.forEach(([offsetScale, twistPhase, baseWidth, baseAlpha, isCore], strand) => {
        for (let i = 0; i < segCount; i++) {
          const t1 = i * dTheta;
          const t2 = t1 + dTheta * 1.08; // slight overlap avoids hairline gaps
          const p1 = sampleStrandPoint(t1, rx, ry, cx, cy, timeSec, offsetScale, twistPhase);
          const p2 = sampleStrandPoint(t2, rx, ry, cx, cy, timeSec, offsetScale, twistPhase);
          const z = (p1.z + p2.z) * 0.5;
          const depthScale = 0.76 + (z + 1.1) * 0.2;
          const depthAlpha = lerp(0.55, 1.0, Math.max(0, Math.min(1, (z + 1.1) / 2.2)));
          segments.push({
            x1: p1.x,
            y1: p1.y,
            x2: p2.x,
            y2: p2.y,
            z,
            t: t1,
            width: baseWidth * depthScale,
            alpha: baseAlpha * depthAlpha,
            hueMix: (i / segCount + strand * 0.08) % 1,
            strand,
            isCore,
          });
        }
      });

      // Painter's algorithm: back segments first, front crossing on top!
      segments.sort((a, b) => a.z - b.z);

      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // Draw a subtle occlusion shadow right under front-crossing band near center
      for (const seg of segments) {
        const [r, g, b] = sampleRibbonRgb(seg.t, isDark);
        if (seg.strand === 0 && seg.z > 0.25 && Math.abs(seg.x1 - cx) < 62) {
          ctx.beginPath();
          ctx.moveTo(seg.x1, seg.y1);
          ctx.lineTo(seg.x2, seg.y2);
          ctx.strokeStyle = isDark
            ? "rgba(4, 6, 14, 0.52)"
            : "rgba(15, 23, 42, 0.14)";
          ctx.lineWidth = seg.width * 1.18;
          ctx.globalAlpha = 1;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        if (seg.isCore && seg.strand === 5) {
          const coreMix = isDark ? 0.85 : 0.72;
          ctx.strokeStyle = `rgb(${Math.round(lerp(r, 255, coreMix))},${Math.round(
            lerp(g, 255, coreMix)
          )},${Math.round(lerp(b, 255, coreMix))})`;
        } else if (seg.isCore) {
          ctx.strokeStyle = `rgb(${Math.round(lerp(r, 255, 0.42))},${Math.round(
            lerp(g, 255, 0.42)
          )},${Math.round(lerp(b, 255, 0.42))})`;
        } else {
          ctx.strokeStyle = `rgb(${r},${g},${b})`;
        }
        ctx.lineWidth = seg.width;
        ctx.globalAlpha = seg.alpha;
        ctx.stroke();
      }

      // 4. Flowing tapered energy comets gliding smoothly along the braided path
      for (const c of comets) {
        const headTheta = c.phase + (reducedMotion ? 0 : timeSec * c.speed);
        const trailSteps = 9;
        for (let k = trailSteps; k >= 1; k--) {
          const frac = 1 - k / trailSteps; // 0 tail -> 1 head
          const a = headTheta - (k / trailSteps) * c.length;
          const b = headTheta - ((k - 1) / trailSteps) * c.length;
          const p1 = sampleStrandPoint(a, rx, ry, cx, cy, timeSec, Math.abs(c.lane) + 4, c.lane * 0.4);
          const p2 = sampleStrandPoint(b, rx, ry, cx, cy, timeSec, Math.abs(c.lane) + 4, c.lane * 0.4);
          const [rr, gg, bb] = sampleRibbonRgb(headTheta, isDark);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.strokeStyle =
            frac > 0.72
              ? `rgb(255,255,255)`
              : `rgb(${rr},${gg},${bb})`;
          ctx.lineWidth = c.radius * (0.35 + frac * 0.95);
          ctx.globalAlpha = frac * (isDark ? 0.9 : 0.78);
          ctx.stroke();
        }
      }

      // 5. Key glowing orbital nodes perched delicately outside the loop
      const keyNodes = [0.18, 1.12, 2.02, 3.0, 4.18, 5.22];
      for (let i = 0; i < keyNodes.length; i++) {
        const theta = keyNodes[i] + (reducedMotion ? 0 : timeSec * 0.14);
        const p = sampleCenter(theta, rx * 1.15, ry * 1.38, cx, cy, timeSec);
        ctx.beginPath();
        ctx.globalAlpha = isDark ? 0.34 : 0.24;
        ctx.fillStyle = i % 2 === 0 ? "#22D3EE" : "#8B5CF6";
        ctx.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.globalAlpha = 1;
        ctx.fillStyle = isDark ? "#F0F9FF" : "#FFFFFF";
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = i % 2 === 0 ? "#06B6D4" : "#7C3AED";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // 6. Soft outer ambient sparkles
      for (const sp of sparkles) {
        const sx = cx + Math.cos(sp.ang) * rx * sp.rad;
        const sy = cy + Math.sin(sp.ang) * ry * (sp.rad + 0.35);
        const pulse = reducedMotion ? 0.6 : 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(timeSec * 1.9 + sp.twinkle));
        ctx.beginPath();
        ctx.globalAlpha = pulse * (isDark ? 0.85 : 0.5);
        ctx.fillStyle = sp.twinkle % 2 > 1 ? "#67E8F9" : "#A78BFA";
        ctx.arc(sx, sy, sp.size, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
      updateFloatingPapers(timeSec);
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
          t += Math.min(0.05, (now - last) / 1000);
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

  const cardSurface = isDark
    ? "bg-slate-900/75 border-cyan-300/40 text-cyan-200 shadow-[0_10px_28px_rgba(6,182,212,0.22)]"
    : "bg-white/88 border-sky-200/95 text-sky-700 shadow-[0_10px_28px_-6px_rgba(37,99,235,0.2)]";

  const labelSurface = isDark
    ? "bg-slate-900/80 border-cyan-400/25 text-cyan-200/90 shadow-[0_4px_14px_rgba(2,6,23,0.45)]"
    : "bg-white/85 border-sky-200/90 text-slate-600 shadow-[0_4px_14px_rgba(37,99,235,0.08)]";

  return (
    <div
      aria-hidden="true"
      className={`relative w-full max-w-[520px] h-[270px] sm:h-[300px] mx-auto select-none ${className}`}
    >
      {canvasUnavailable ? (
        <div className="w-full h-full flex items-center justify-center">
          <svg
            viewBox="0 0 380 180"
            fill="none"
            className="w-full max-w-[360px] h-auto"
          >
            <defs>
              <linearGradient
                id="ir-fallback-inf"
                x1="20"
                y1="20"
                x2="360"
                y2="160"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#06B6D4" />
                <stop offset="50%" stopColor="#2563EB" />
                <stop offset="100%" stopColor="#7C3AED" />
              </linearGradient>
            </defs>
            {/* Back crossing diagonal & right lobe */}
            <path
              d="M92 38C145 38 175 76 190 90C205 104 235 142 288 142C328 142 354 118 354 90C354 62 328 38 288 38"
              stroke="url(#ir-fallback-inf)"
              strokeWidth="14"
              strokeLinecap="round"
            />
            {/* Occlusion gap under front crossing */}
            <path
              d="M288 38C235 38 205 76 190 90C175 104 145 142 92 142C52 142 26 118 26 90C26 62 52 38 92 38"
              stroke={isDark ? "#050811" : "#f0f7ff"}
              strokeWidth="20"
              strokeLinecap="round"
            />
            {/* Front crossing diagonal & left lobe */}
            <path
              d="M288 38C235 38 205 76 190 90C175 104 145 142 92 142C52 142 26 118 26 90C26 62 52 38 92 38"
              stroke="url(#ir-fallback-inf)"
              strokeWidth="14"
              strokeLinecap="round"
            />
          </svg>
        </div>
      ) : (
        <canvas ref={canvasRef} className="w-full h-full block" />
      )}

      {/* Floating translucent academic paper sheet cards framing the outer lobes */}
      <div
        ref={(el) => {
          paperRefs.current[0] = el;
        }}
        className={`absolute top-[11%] left-[19%] w-10 h-12 rounded-lg border backdrop-blur-md p-1.5 flex flex-col gap-1 will-change-transform ${cardSurface}`}
        style={{ transform: "rotate(-10deg)" }}
      >
        <FileText className="w-3.5 h-3.5 opacity-85" strokeWidth={1.5} />
        <div className="h-0.5 w-full rounded bg-current opacity-35" />
        <div className="h-0.5 w-4/5 rounded bg-current opacity-25" />
        <div className="h-0.5 w-3/5 rounded bg-current opacity-25" />
      </div>

      <div
        ref={(el) => {
          paperRefs.current[1] = el;
        }}
        className={`absolute top-[13%] right-[16%] w-10 h-12 rounded-lg border backdrop-blur-md p-1.5 flex flex-col gap-1 will-change-transform ${cardSurface}`}
        style={{ transform: "rotate(11deg)" }}
      >
        <FileText className="w-3.5 h-3.5 opacity-85" strokeWidth={1.5} />
        <div className="h-0.5 w-full rounded bg-current opacity-35" />
        <div className="h-0.5 w-2/3 rounded bg-current opacity-25" />
        <div className="h-0.5 w-4/5 rounded bg-current opacity-20" />
      </div>

      <div
        ref={(el) => {
          paperRefs.current[2] = el;
        }}
        className={`absolute bottom-[13%] right-[21%] w-9 h-11 rounded-lg border backdrop-blur-md p-1.5 flex flex-col gap-1 will-change-transform ${cardSurface}`}
        style={{ transform: "rotate(7deg)" }}
      >
        <div className="h-0.5 w-full rounded bg-current opacity-40" />
        <div className="h-0.5 w-5/6 rounded bg-current opacity-30" />
        <div className="h-0.5 w-2/3 rounded bg-current opacity-25" />
        <div className="h-0.5 w-3/4 rounded bg-current opacity-20" />
      </div>

      {/* Crisp floating telemetry micro-labels kept well clear of ribbon lobes */}
      {showLabels && (
        <>
          <span
            className={`hidden sm:inline-flex absolute top-[3%] right-[4%] px-2.5 py-0.5 rounded-full border backdrop-blur-md font-mono text-[9px] font-medium tracking-[0.06em] uppercase ${labelSurface}`}
          >
            ACTIVE CONNECTIVITY
          </span>
          <span
            className={`hidden sm:inline-flex absolute bottom-[4%] left-[7%] px-2.5 py-0.5 rounded-full border backdrop-blur-md font-mono text-[9px] font-medium tracking-[0.06em] uppercase ${labelSurface}`}
          >
            LOCAL INDEXING
          </span>
          <span
            className={`hidden sm:inline-flex absolute bottom-[3%] right-[5%] px-2.5 py-0.5 rounded-full border backdrop-blur-md font-mono text-[9px] font-medium tracking-[0.06em] uppercase ${labelSurface}`}
          >
            DISCOVERY ENGINE
          </span>
        </>
      )}
    </div>
  );
};
