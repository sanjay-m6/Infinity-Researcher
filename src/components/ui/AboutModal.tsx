import React from "react";
import { Modal } from "./Modal";
import { Bug, GitPullRequest, ExternalLink, Heart, Coffee } from "lucide-react";
import { GithubIcon } from "./GithubIcon";
import { useApp } from "../../context/AppContext";

export interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ isOpen, onClose }) => {
  const { setActiveSection, openFeedbackCenter } = useApp();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="About Infinity Researcher"
      maxWidth="md"
      footer={
        <div className="flex items-center justify-between w-full text-xs">
          <span className="text-muted-foreground">
            © 2026 Sanjay. All rights reserved.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                setActiveSection("settings");
              }}
              className="px-3 py-1.5 rounded-lg font-medium text-foreground hover:bg-muted border border-border transition-colors cursor-pointer"
            >
              Updates & Settings
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg font-medium bg-primary text-primary-foreground hover:bg-primary-hover transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      }
    >
      <div className="py-1 select-none space-y-3">
        {/* Open Source & Community */}
        <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">
              Open source & community
            </span>
            <span className="text-[11px] text-muted-foreground font-mono">
              sanjay-m6/Infinity-Researcher
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <button
              type="button"
              onClick={() =>
                window.open(
                  "https://github.com/sanjay-m6/Infinity-Researcher",
                  "_blank",
                  "noopener,noreferrer"
                )
              }
              className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground font-medium transition-colors cursor-pointer"
            >
              <GithubIcon className="w-4 h-4 shrink-0" />
              <span>GitHub Repo</span>
              <ExternalLink className="w-3 h-3 text-muted-foreground" strokeWidth={1.5} />
            </button>

            <button
              type="button"
              onClick={() =>
                window.open(
                  "https://github.com/sanjay-m6/Infinity-Researcher",
                  "_blank",
                  "noopener,noreferrer"
                )
              }
              className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground font-medium transition-colors cursor-pointer"
            >
              <GitPullRequest className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
              <span>Contribute</span>
              <ExternalLink className="w-3 h-3 text-muted-foreground" strokeWidth={1.5} />
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                openFeedbackCenter("bug");
              }}
              className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground font-medium transition-colors cursor-pointer"
            >
              <Bug className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
              <span>Report bug</span>
            </button>
          </div>
        </div>

        {/* Support & Donations */}
        <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground flex items-center gap-1.5">
              <Heart className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
              <span>Support development</span>
            </span>
            <span className="text-[11px] text-muted-foreground">
              Open-source desktop software
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <button
              type="button"
              onClick={() =>
                window.open(
                  "https://ko-fi.com/infinity86",
                  "_blank",
                  "noopener,noreferrer"
                )
              }
              className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground font-medium transition-colors cursor-pointer"
            >
              <Coffee className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
              <span>Ko-fi</span>
              <ExternalLink className="w-3 h-3 text-muted-foreground" strokeWidth={1.5} />
            </button>

            <button
              type="button"
              onClick={() =>
                window.open(
                  "https://paypal.me/infinity86s?locale.x=en_GB&country.x=IN",
                  "_blank",
                  "noopener,noreferrer"
                )
              }
              className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground font-medium transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3 h-3 text-muted-foreground" strokeWidth={1.5} />
              <span>PayPal</span>
            </button>

            <button
              type="button"
              onClick={() =>
                window.open(
                  "https://github.com/sponsors/sanjay-m6",
                  "_blank",
                  "noopener,noreferrer"
                )
              }
              className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground font-medium transition-colors cursor-pointer"
            >
              <Heart className="w-4 h-4 text-muted-foreground shrink-0" strokeWidth={1.5} />
              <span>GitHub Sponsors</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
