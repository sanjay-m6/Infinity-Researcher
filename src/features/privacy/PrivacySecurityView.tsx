import React, { useState } from "react";
import { useApp } from "../../context/AppContext";
import { ShieldCheck, Database, Cpu, KeyRound, EyeOff } from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { StatusIndicator } from "../../components/ui/StatusIndicator";

export const PrivacySecurityView: React.FC = () => {
  const { showToast } = useApp();

  const [offlineOnlyMode, setOfflineOnlyMode] = useState(false);
  const [stripMetadataOnExport, setStripMetadataOnExport] = useState(true);

  const securityFeatures = [
    {
      title: "100% Local-First SQLite Database",
      status: "Active · Private",
      icon: Database,
      description:
        "All papers, notes, tags, matrices, and extracted research data remain stored strictly on your local disk. Zero sync to external third-party cloud databases.",
    },
    {
      title: "Zero Analytics & No Telemetry Tracking",
      status: "Enforced · Clean",
      icon: EyeOff,
      description:
        "Infinity Researcher has no Google Analytics, PostHog, or tracking SDKs. Your queries, search history, and reading habits never leave your machine.",
    },
    {
      title: "Cryptographic SHA-256 PDF Verification",
      status: "Active · Verifying",
      icon: ShieldCheck,
      description:
        "Every downloaded research paper is validated via SHA-256 hashing to guard against corruption, man-in-the-middle manipulation, and malicious payloads.",
    },
    {
      title: "Encrypted Local Keychain for API Keys",
      status: "Encrypted",
      icon: KeyRound,
      description:
        "Optional academic API tokens (Semantic Scholar, Crossref) and LLM credentials are encrypted in local OS-level application storage.",
    },
    {
      title: "Local Ollama Inference Sandbox",
      status: "Local First",
      icon: Cpu,
      description:
        "Run RAG question-answering, stylometrics, and writing assistance using local Ollama models on your GPU with 0 bytes transmitted over the Internet.",
    },
  ];

  return (
    <div className="space-y-6 pb-12 max-w-5xl mx-auto">
      {/* Header */}
      <div className="pb-4 border-b border-border space-y-1.5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="w-4 h-4" strokeWidth={1.5} />
          <span>System security & privacy</span>
        </div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground">
          Privacy, Data Isolation & Security
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground">
          Review your local research boundary, cryptographic integrity controls, and
          telemetry isolation guarantees.
        </p>
      </div>

      {/* Security Architecture Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {securityFeatures.map((feat) => {
          const Icon = feat.icon;
          return (
            <div
              key={feat.title}
              className="p-5 rounded-xl bg-card border border-border space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-surface-muted border border-border flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
                  </div>
                  <h2 className="text-sm font-semibold text-foreground leading-snug">
                    {feat.title}
                  </h2>
                </div>
                <StatusIndicator tone="success" label={feat.status} className="shrink-0 mt-0.5" />
              </div>

              <p className="text-xs text-muted-foreground leading-relaxed">
                {feat.description}
              </p>
            </div>
          );
        })}
      </div>

      {/* Privacy Preferences Box */}
      <div className="p-6 rounded-xl bg-card border border-border space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Runtime privacy protections
          </h2>
          <Badge variant="warning" size="sm">
            Preview — Not Yet Enforced
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          These two toggles are planned controls and do not yet persist or block network
          requests or export metadata. Use AI Privacy settings in Settings for active
          provider controls.
        </p>

        <div className="space-y-3 opacity-75">
          <label className="flex items-center justify-between gap-4 p-4 rounded-lg border border-border bg-surface-muted cursor-not-allowed">
            <div>
              <span className="text-xs font-semibold text-foreground block">
                Strict Offline-Only Mode (Planned)
              </span>
              <span className="text-[11px] text-muted-foreground">
                Not yet enforced in this build. External discovery runs only when you
                initiate a search or live verification.
              </span>
            </div>
            <input
              type="checkbox"
              checked={offlineOnlyMode}
              disabled
              onChange={(e) => {
                setOfflineOnlyMode(e.target.checked);
                showToast("Planned control: not yet enforced in this build.", "info");
              }}
              className="rounded border-input text-primary focus:ring-ring w-4 h-4 cursor-not-allowed shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-4 p-4 rounded-lg border border-border bg-surface-muted cursor-not-allowed">
            <div>
              <span className="text-xs font-semibold text-foreground block">
                Strip Local Annotator Metadata on Export (Planned)
              </span>
              <span className="text-[11px] text-muted-foreground">
                Not yet enforced in this build. Review exported BibTeX, CSV, and reports
                before sharing externally.
              </span>
            </div>
            <input
              type="checkbox"
              checked={stripMetadataOnExport}
              disabled
              onChange={(e) => {
                setStripMetadataOnExport(e.target.checked);
                showToast("Planned control: not yet enforced in this build.", "info");
              }}
              className="rounded border-input text-primary focus:ring-ring w-4 h-4 cursor-not-allowed shrink-0"
            />
          </label>
        </div>
      </div>
    </div>
  );
};
