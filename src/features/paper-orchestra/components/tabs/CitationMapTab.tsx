import React, { useMemo, useState } from "react";
import { Check, Copy, Search } from "lucide-react";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import type { CitationMapEntry } from "../../../../types/pipeline";

interface CitationMapTabProps {
  citationMap: CitationMapEntry[];
  referencesBib: string;
}

export const CitationMapTab: React.FC<CitationMapTabProps> = ({
  citationMap,
  referencesBib,
}) => {
  const [query, setQuery] = useState("");
  const [copiedBib, setCopiedBib] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return citationMap;
    return citationMap.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.citation_key.toLowerCase().includes(q) ||
        p.venue.toLowerCase().includes(q) ||
        p.authors.join(" ").toLowerCase().includes(q) ||
        p.found_in_section.toLowerCase().includes(q)
    );
  }, [citationMap, query]);

  const handleCopyBib = async () => {
    if (!referencesBib) return;
    await navigator.clipboard.writeText(referencesBib);
    setCopiedBib(true);
    setTimeout(() => setCopiedBib(false), 1800);
  };

  return (
    <div className="flex flex-col gap-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter verified papers by key, title, author, venue, or section..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-xs focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>
        <Badge size="sm" variant="primary">
          {filtered.length} / {citationMap.length} Verified Semantic Scholar Papers
        </Badge>
      </div>

      {/* Verified Citation Map Table */}
      <div className="rounded-xl border border-border bg-card overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="bg-muted/50 border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="py-2.5 px-3">Citation Key</th>
              <th className="py-2.5 px-3">Title &amp; Abstract</th>
              <th className="py-2.5 px-3">Authors</th>
              <th className="py-2.5 px-3">Venue / Year</th>
              <th className="py-2.5 px-3 text-right">Cites</th>
              <th className="py-2.5 px-3">Section</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-muted-foreground">
                  {citationMap.length === 0
                    ? "Verified Semantic Scholar references will appear after Step 2A."
                    : "No matching papers for filter."}
                </td>
              </tr>
            ) : (
              filtered.map((p) => (
                <tr key={p.citation_key} className="hover:bg-muted/30 align-top">
                  <td className="py-2.5 px-3 font-mono font-semibold text-primary whitespace-nowrap">
                    {p.citation_key}
                  </td>
                  <td className="py-2.5 px-3 max-w-md">
                    <div className="font-medium text-foreground">{p.title}</div>
                    <p className="text-[11px] text-muted-foreground mt-1 line-clamp-3">
                      {p.abstract_text}
                    </p>
                  </td>
                  <td className="py-2.5 px-3 text-muted-foreground max-w-[180px]">
                    {p.authors.slice(0, 3).join(", ")}
                    {p.authors.length > 3 ? " et al." : ""}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div>{p.venue}</div>
                    <div className="text-[11px] text-muted-foreground">{p.year}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">{p.citation_count}</td>
                  <td className="py-2.5 px-3">
                    <Badge size="sm" variant="outline">
                      {p.found_in_section}
                    </Badge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* BibTeX Viewer */}
      <section className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="px-4 py-2.5 border-b border-border flex items-center justify-between bg-muted/30">
          <span className="text-xs font-semibold">Generated `references.bib`</span>
          <Button
            size="xs"
            variant="outline"
            disabled={!referencesBib}
            onClick={handleCopyBib}
          >
            {copiedBib ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copy BibTeX
              </>
            )}
          </Button>
        </div>
        <pre className="p-4 text-[11px] font-mono bg-slate-950 text-slate-200 overflow-auto max-h-72">
          {referencesBib || "% references.bib not generated yet."}
        </pre>
      </section>
    </div>
  );
};
