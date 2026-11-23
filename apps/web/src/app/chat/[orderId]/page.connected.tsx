import { orderQuerySchema, type ChatSummary } from "@beetip/validation";
import { ConnectedChat } from "../../../components/connected-chat";
import { PrivateListings } from "../../../components/connected-listings";
import { currentMember, identityClient } from "../../../server/identity/client";
import { identityConfigured } from "../../../server/identity/config";
import { redirect } from "next/navigation";
import { AccountUnavailable } from "../../../components/account-unavailable";

export default async function Page({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  if (!identityConfigured()) return <AccountUnavailable title="Chat belum dapat dimuat" retryHref={`/chat/${encodeURIComponent(orderId)}`} />;
  const member = await currentMember();
  if (!member) redirect(`/login?next=${encodeURIComponent(`/chat/${orderId}`)}`);
  if (member.status === "suspended") return <p>Akses akun dibatasi.</p>;
  if (!orderQuerySchema.safeParse({ id: orderId }).success) return <AccountUnavailable title="Percakapan tidak tersedia" retryHref="/chat" />;
  const client = await identityClient();
  const { data, error } = await client.rpc("browse_order_chats", { p_order: orderId });
  const chat = (data as unknown as ChatSummary[] | null)?.[0];
  if (error || !chat) return <AccountUnavailable title="Percakapan tidak tersedia" retryHref="/chat" />;
  return <PrivateListings key={member.id} memberId={member.id}><ConnectedChat key={`${member.id}:${orderId}`} orderId={orderId} memberId={member.id} partnerName={chat.partnerName} orderTitle={chat.title} /></PrivateListings>;
}
