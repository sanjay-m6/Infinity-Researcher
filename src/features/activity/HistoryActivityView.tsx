import React, { useState } from "react";
import { Download, Activity } from "lucide-react";
import { DownloadsView } from "../downloads/DownloadsView";
import { ActivityView } from "./ActivityView";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../components/ui/Tabs";

interface HistoryActivityViewProps {
  initialTab?: "downloads" | "activity";
}

export const HistoryActivityView: React.FC<HistoryActivityViewProps> = ({
  initialTab = "downloads",
}) => {
  const [tab, setTab] = useState<"downloads" | "activity">(initialTab);

  return (
    <div className="space-y-4">
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v === "activity" ? "activity" : "downloads")}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label="History and Activity views">
            <TabsTrigger value="downloads" className="gap-1.5 text-xs">
              <Download className="w-3.5 h-3.5" />
              <span>Download Queue</span>
            </TabsTrigger>
            <TabsTrigger value="activity" className="gap-1.5 text-xs">
              <Activity className="w-3.5 h-3.5" />
              <span>Activity Logs</span>
            </TabsTrigger>
          </TabsList>
          <span className="text-[11px] text-muted-foreground">
            {tab === "downloads"
              ? "Global PDF acquisition & crawler queue"
              : "Session-only application activity stream"}
          </span>
        </div>

        <TabsContent value="downloads" className="mt-0">
          <DownloadsView />
        </TabsContent>
        <TabsContent value="activity" className="mt-0">
          <ActivityView />
        </TabsContent>
      </Tabs>
    </div>
  );
};
