"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { UIMessage } from "ai";
import { Genie } from "@/components/Genie";
import { Opening } from "@/components/Opening";
import { j, type Profile } from "@/lib/types";

export default function Home() {
  const router = useRouter();
  const [data, setData] = useState<{ profile: Profile; conv: { id: string; messages: UIMessage[]; state?: { genie?: { constraints?: { max_total?: number } } } } } | null>(null);
  useEffect(() => {
    Promise.all([j<Profile>("/api/me"), j<{ id: string; messages: UIMessage[]; state?: { genie?: { constraints?: { max_total?: number } } } }>("/api/conversations/latest")])
      .then(([profile, conv]) => setData({ profile, conv }))
      .catch(() => router.push("/login"));
  }, [router]);
  if (!data) return <Opening />;
  return <Genie profile={data.profile} conversationId={data.conv.id} initialMessages={data.conv.messages} initialLimit={data.conv.state?.genie?.constraints?.max_total ?? null} />;
}
