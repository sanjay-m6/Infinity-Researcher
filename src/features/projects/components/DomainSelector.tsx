import React, { useState, useEffect, useMemo } from "react";
import { Search, Check, ChevronRight, Plus, X } from "lucide-react";
import {
  ResearchDomain,
  listResearchDomains,
  createCustomResearchDomain,
} from "../../../lib/desktop-api";
import { Button } from "../../../components/ui/Button";

interface DomainSelectorProps {
  selectedDomainId: string | null;
  selectedSubdomainId: string | null;
  customDomainText?: string | null;
  onChange: (
    domainId: string | null,
    subdomainId: string | null,
    customText?: string
  ) => void;
  allowCustom?: boolean;
}

export const DomainSelector: React.FC<DomainSelectorProps> = ({
  selectedDomainId,
  selectedSubdomainId,
  customDomainText,
  onChange,
  allowCustom = true,
}) => {
  const [domains, setDomains] = useState<ResearchDomain[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isExpanded, setIsExpanded] = useState(false);
  const [isAddingCustom, setIsAddingCustom] = useState(false);
  const [newCustomName, setNewCustomName] = useState("");

  useEffect(() => {
    loadDomains();
  }, []);

  const loadDomains = async () => {
    try {
      const data = await listResearchDomains();
      setDomains(data);
    } catch (e) {
      console.error("Failed to load research domains:", e);
    }
  };

  const primaryDomains = useMemo(() => {
    return domains.filter((d) => !d.parent_id);
  }, [domains]);

  const subdomainsMap = useMemo(() => {
    const map = new Map<string, ResearchDomain[]>();
    for (const d of domains) {
      if (d.parent_id) {
        if (!map.has(d.parent_id)) {
          map.set(d.parent_id, []);
        }
        map.get(d.parent_id)!.push(d);
      }
    }
    return map;
  }, [domains]);

  const selectedPrimary = useMemo(() => {
    return domains.find((d) => d.id === selectedDomainId) || null;
  }, [domains, selectedDomainId]);

  const selectedSub = useMemo(() => {
    return domains.find((d) => d.id === selectedSubdomainId) || null;
  }, [domains, selectedSubdomainId]);

  const filteredPrimaryDomains = useMemo(() => {
    if (!searchQuery.trim()) return primaryDomains;
    const q = searchQuery.toLowerCase();
    return primaryDomains.filter((p) => {
      const matchP =
        p.name.toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q);
      const subs = subdomainsMap.get(p.id) || [];
      const matchSub = subs.some((s) => s.name.toLowerCase().includes(q));
      return matchP || matchSub;
    });
  }, [primaryDomains, subdomainsMap, searchQuery]);

  const handleSelectPrimary = (pId: string) => {
    if (selectedDomainId === pId) {
      // Toggle off
      onChange(null, null, customDomainText || undefined);
    } else {
      onChange(pId, null, customDomainText || undefined);
    }
  };

  const handleSelectSub = (pId: string, sId: string) => {
    if (selectedSubdomainId === sId) {
      onChange(pId, null, customDomainText || undefined);
    } else {
      onChange(pId, sId, customDomainText || undefined);
    }
  };

  const handleCreateCustom = async () => {
    if (!newCustomName.trim()) return;
    try {
      const created = await createCustomResearchDomain({
        name: newCustomName.trim(),
        parent_id: selectedDomainId,
      });
      setDomains((prev) => [...prev, created]);
      if (selectedDomainId) {
        onChange(selectedDomainId, created.id, customDomainText || undefined);
      } else {
        onChange(created.id, null, customDomainText || undefined);
      }
      setNewCustomName("");
      setIsAddingCustom(false);
    } catch (e) {
      console.error("Failed to create custom domain:", e);
    }
  };

  return (
    <div className="space-y-2 text-xs">
      {/* Selected Domain Chips Summary */}
      <div className="flex flex-wrap items-center gap-2 min-h-[32px] p-2 rounded-xl border border-border bg-surface-muted">
        {selectedPrimary ? (
          <div className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-primary/10 text-primary border border-primary/20 font-medium text-[11px]">
            <span>{selectedPrimary.name}</span>
            {selectedSub && (
              <>
                <ChevronRight className="w-3 h-3 text-primary/70" strokeWidth={1.5} />
                <span className="font-semibold text-primary">
                  {selectedSub.name}
                </span>
              </>
            )}
            <button
              type="button"
              onClick={() => onChange(null, null, customDomainText || undefined)}
              aria-label="Clear selected domain"
              className="ml-1 hover:text-foreground p-0.5 rounded transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" strokeWidth={1.5} />
            </button>
          </div>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            No domain selected (defaults to interdisciplinary)
          </span>
        )}

        {customDomainText && (
          <div className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground border border-border text-[11px]">
            <span>Custom: {customDomainText}</span>
            <button
              type="button"
              onClick={() => {
                onChange(selectedDomainId, selectedSubdomainId, "");
              }}
              aria-label="Clear custom domain"
              className="ml-1 hover:text-foreground p-0.5 rounded transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" strokeWidth={1.5} />
            </button>
          </div>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setIsExpanded(!isExpanded)}
          className="ml-auto text-[11px] h-7 px-2"
        >
          {isExpanded ? "Hide taxonomy" : "Browse domains"}
        </Button>
      </div>

      {/* Expanded Domain Selector Tree */}
      {isExpanded && (
        <div className="p-3 rounded-xl border border-border bg-card shadow-sm dark:shadow-none space-y-3">
          {/* Search Bar */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" strokeWidth={1.5} />
            <input
              type="text"
              placeholder="Search research domains and subfields..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-input bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          {/* Hierarchical Categories */}
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {filteredPrimaryDomains.map((p) => {
              const subs = subdomainsMap.get(p.id) || [];
              const isPSelected = selectedDomainId === p.id;

              return (
                <div
                  key={p.id}
                  className={`p-3 rounded-lg border transition-colors ${
                    isPSelected
                      ? "border-primary/30 bg-primary/5"
                      : "border-border-subtle hover:border-border"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => handleSelectPrimary(p.id)}
                      className="flex items-center gap-2 text-left font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: p.color || "var(--primary)" }}
                      />
                      <span>{p.name}</span>
                    </button>

                    {isPSelected && !selectedSubdomainId && (
                      <span className="text-[11px] text-primary font-medium flex items-center gap-1">
                        <Check className="w-3 h-3" strokeWidth={1.5} /> Selected
                      </span>
                    )}
                  </div>

                  {p.description && (
                    <p className="text-[11px] text-muted-foreground mt-1 ml-4">
                      {p.description}
                    </p>
                  )}

                  {/* Subdomain Chips */}
                  {subs.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2 ml-4 pt-2 border-t border-border-subtle">
                      {subs.map((s) => {
                        const isSSelected = selectedSubdomainId === s.id;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleSelectSub(p.id, s.id)}
                            className={`px-2 py-0.5 rounded-md text-[11px] transition-colors flex items-center gap-1 cursor-pointer ${
                              isSSelected
                                ? "bg-primary text-primary-foreground font-medium"
                                : "bg-muted text-muted-foreground hover:bg-accent hover:text-foreground"
                            }`}
                          >
                            <span>{s.name}</span>
                            {isSSelected && <Check className="w-3 h-3" strokeWidth={1.5} />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Custom Domain Input */}
          {allowCustom && (
            <div className="pt-2 border-t border-border-subtle flex items-center justify-between">
              {isAddingCustom ? (
                <div className="flex items-center gap-2 w-full">
                  <input
                    type="text"
                    placeholder="Enter custom subfield name..."
                    value={newCustomName}
                    onChange={(e) => setNewCustomName(e.target.value)}
                    className="flex-1 px-2.5 py-1 text-xs rounded-md border border-input bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={handleCreateCustom}
                    className="text-xs h-7"
                  >
                    Add
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setIsAddingCustom(false)}
                    className="text-xs h-7"
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsAddingCustom(true)}
                  className="text-[11px] text-primary hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" strokeWidth={1.5} /> Add custom subfield
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
