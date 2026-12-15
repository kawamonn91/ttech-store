"use client";

import { AppMediaManager, type MediaScreenshotItem } from "@/components/AppMediaManager";

export function MediaManager({
  appId,
  icon,
  screenshots,
  disabled,
}: {
  appId: string;
  icon: string | null;
  screenshots: MediaScreenshotItem[];
  disabled: boolean;
}) {
  return <AppMediaManager endpoint={`/api/developer/apps/${appId}/media`} iconUrl={icon} screenshots={screenshots} disabled={disabled} />;
}
