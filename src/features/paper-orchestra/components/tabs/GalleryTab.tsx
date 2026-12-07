import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Image as ImageIcon } from "lucide-react";
import { Badge } from "../../../../components/ui/Badge";
import { readPipelineBinaryFile } from "../../../../lib/desktop-api/paperOrchestra";
import type {
  FigureInfo,
  PlottingResult,
  UploadedFigureInput,
} from "../../../../types/pipeline";

interface GalleryTabProps {
  outputDir: string | null;
  uploadedFigures: UploadedFigureInput[];
  plottingResults: PlottingResult[];
  figuresInfo: FigureInfo[];
}

export const GalleryTab: React.FC<GalleryTabProps> = ({
  outputDir,
  uploadedFigures,
  plottingResults,
  figuresInfo,
}) => {
  const [expandedCritic, setExpandedCritic] = useState<Record<string, boolean>>({});
  const [imageDataUrls, setImageDataUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!outputDir) return;
    let active = true;

    const loadImages = async () => {
      for (const item of plottingResults) {
        if (!item.image_path || imageDataUrls[item.figure_id]) continue;
        try {
          const b64 = await readPipelineBinaryFile(outputDir, item.image_path);
          if (active) {
            setImageDataUrls((prev) => ({
              ...prev,
              [item.figure_id]: `data:image/jpeg;base64,${b64}`,
            }));
          }
        } catch {
          // Image might still be writing or absent
        }
      }
    };

    loadImages();
    return () => {
      active = false;
    };
  }, [outputDir, plottingResults, imageDataUrls]);

  return (
    <div className="flex flex-col gap-6 p-5">
      {/* Unified Manifest Summary */}
      <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Unified LaTeX Manifest (`latex_writeup/figures/info.json`)
          </h3>
          <Badge variant="outline" size="sm">
            {figuresInfo.length} active figures
          </Badge>
        </div>
        {figuresInfo.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Unified manifest will populate after Step 2B completes.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {figuresInfo.map((f) => (
              <div
                key={f.name}
                className="rounded-lg border border-border bg-background px-3 py-2 text-xs"
              >
                <span className="font-mono font-semibold text-primary">{f.name}</span>
                <p className="text-muted-foreground mt-0.5 line-clamp-2">{f.caption}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Generated PaperBanana Figures */}
      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Generated PaperBanana Visuals &amp; Critic History
        </h3>
        {plottingResults.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
            No PaperBanana figures generated yet (or automated plotting is disabled).
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {plottingResults.map((res) => {
              const isOpen = !!expandedCritic[res.figure_id];
              const previewUrl = imageDataUrls[res.figure_id];
              return (
                <div
                  key={res.figure_id}
                  className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold">{res.title}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">
                        {res.figure_id}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <Badge size="sm" variant="primary">
                        {res.task_name}
                      </Badge>
                      <Badge size="sm" variant="outline">
                        {res.aspect_ratio}
                      </Badge>
                    </div>
                  </div>

                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt={res.title}
                      className="w-full max-h-64 object-contain rounded-lg border border-border bg-white p-1"
                    />
                  ) : (
                    <div className="h-40 rounded-lg border border-border bg-muted/40 flex flex-col items-center justify-center text-xs text-muted-foreground gap-1">
                      <ImageIcon className="w-5 h-5" />
                      <span>Preview unavailable</span>
                    </div>
                  )}

                  <div className="text-xs">
                    <span className="font-semibold">Caption: </span>
                    <span className="text-muted-foreground">{res.caption}</span>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setExpandedCritic((p) => ({
                        ...p,
                        [res.figure_id]: !isOpen,
                      }))
                    }
                    className="flex items-center gap-1.5 text-xs font-medium text-primary hover:underline cursor-pointer w-fit"
                  >
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    Critic History ({res.critic_history.length} rounds)
                  </button>

                  {isOpen && (
                    <div className="flex flex-col gap-2 border-t border-border pt-2 text-[11px]">
                      {res.critic_history.map((c) => (
                        <div
                          key={c.round}
                          className="rounded-lg border border-border bg-background p-2.5 flex flex-col gap-1"
                        >
                          <div className="font-semibold">Round {c.round}</div>
                          <div>
                            <span className="text-muted-foreground">Suggestions: </span>
                            {c.suggestions}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* User-Uploaded Figures */}
      {uploadedFigures.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            User-Supplied Figures
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {uploadedFigures.map((fig, idx) => (
              <div
                key={`${fig.filename}-${idx}`}
                className="rounded-xl border border-border bg-card p-3 flex flex-col gap-2"
              >
                {fig.base64_data && /\.(png|jpe?g)$/i.test(fig.filename) && (
                  <img
                    src={`data:image/png;base64,${fig.base64_data}`}
                    alt={fig.filename}
                    className="w-full h-36 object-contain rounded border border-border bg-white"
                  />
                )}
                <div className="text-xs font-mono font-semibold">{fig.filename}</div>
                <p className="text-xs text-muted-foreground">{fig.caption}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
