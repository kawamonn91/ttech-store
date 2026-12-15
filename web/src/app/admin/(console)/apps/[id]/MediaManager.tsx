"use client";

import { AppMediaManager, type MediaScreenshotItem } from "@/components/AppMediaManager";

export function MediaManager({
  appId,
  iconUrl,
  screenshots,
}: {
  appId: string;
  iconUrl: string | null;
  screenshots: MediaScreenshotItem[];
}) {
  return <AppMediaManager endpoint={`/api/admin/apps/${appId}/media`} iconUrl={iconUrl} screenshots={screenshots} />;
}
