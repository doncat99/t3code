import type { ModelDetails } from "@t3tools/contracts";
import { NetworkIcon } from "lucide-react";
import { useState } from "react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function ModelChannelIcon({ channel }: { channel: NonNullable<ModelDetails["channel"]> }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return (
    <SharedTooltipTrigger
      label={channel.displayName}
      render={
        <span
          className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground"
          aria-label={channel.displayName}
        >
          {channel.logoUrl && failedUrl !== channel.logoUrl ? (
            <img
              className="size-4 object-contain"
              src={channel.logoUrl}
              alt=""
              onError={() => setFailedUrl(channel.logoUrl)}
            />
          ) : (
            <NetworkIcon className="size-4" aria-hidden="true" />
          )}
        </span>
      }
    />
  );
}
