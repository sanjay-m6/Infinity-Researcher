import React from "react";
import { ShieldCheck, Info } from "lucide-react";
import { generateParaphraseAttributionNotice } from "../writingEngine";

interface AttributionNoticeBannerProps {
  originalText: string;
}

export const AttributionNoticeBanner: React.FC<AttributionNoticeBannerProps> = ({
  originalText,
}) => {
  const notice = generateParaphraseAttributionNotice(originalText);
  if (!notice) return null;

  const hasCitations = notice.includes("Academic Attribution Preserved");

  return (
    <div
      className={`rounded-xl p-3 border text-xs flex items-start gap-2.5 ${
        hasCitations
          ? "bg-info-muted border-info/25 text-info"
          : "bg-warning-muted border-warning/25 text-warning"
      }`}
    >
      {hasCitations ? (
        <ShieldCheck className="w-4 h-4 shrink-0 text-info mt-0.5" />
      ) : (
        <Info className="w-4 h-4 shrink-0 text-warning mt-0.5" />
      )}
      <div className="space-y-0.5">
        <span className="font-bold block">
          {hasCitations ? "Academic Attribution Maintained" : "Mandatory Citation Notice"}
        </span>
        <p className="leading-relaxed opacity-90">{notice}</p>
      </div>
    </div>
  );
};
