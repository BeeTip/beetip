"use client";

import { createBrowserClient } from "@supabase/ssr";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function ChatInboxRefresh({ memberId }: { memberId: string }) {
  const router = useRouter();
  useEffect(() => {
    let disposed = false;
    const client = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
    const channel = client.channel(`member:${memberId}`, { config: { private: true } });
    function refresh() {
      if (!disposed && document.visibilityState === "visible") router.refresh();
    }
    void client.realtime.setAuth().then(() => {
      if (!disposed) channel.on("broadcast", { event: "refresh" }, refresh).subscribe();
    }).catch(() => {});
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      void client.removeChannel(channel);
    };
  }, [memberId, router]);
  return null;
}
