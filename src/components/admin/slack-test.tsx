"use client";

import { useActionState } from "react";
import { Send } from "lucide-react";
import { Notice } from "@/components/ui/page";
import { buttonClass } from "@/components/ui/button";
import type { SlackTestResult } from "@/app/(app)/settings/actions";

/** "Send a test Slack message" with the result shown inline. */
export function SlackTest({
  action,
  connected,
}: {
  action: (prev: SlackTestResult, formData: FormData) => Promise<SlackTestResult>;
  connected: boolean;
}) {
  const [result, run, pending] = useActionState(action, null);
  return (
    <form action={run} className="space-y-3">
      <button type="submit" disabled={pending || !connected} className={buttonClass("outline", "sm")}>
        <Send size={14} aria-hidden />
        {pending ? "Sending…" : "Send a test Slack message"}
      </button>
      {!connected ? <p className="text-[12.5px] text-muted">Connect Slack first (SLACK_WEBHOOK_URL).</p> : null}
      {result ? (
        <Notice tone={result.ok ? "ok" : "bad"} className="max-w-md">
          {result.message}
        </Notice>
      ) : null}
    </form>
  );
}
