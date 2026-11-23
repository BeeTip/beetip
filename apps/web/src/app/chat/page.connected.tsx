import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, MessageCircle } from "lucide-react";
import { chatInboxQuerySchema, type ChatSummary } from "@beetip/validation";
import { AccountUnavailable } from "../../components/account-unavailable";
import { ChatInboxRefresh } from "../../components/chat-inbox-refresh";
import { PrivateListings } from "../../components/connected-listings";
import { Button } from "../../components/ui";
import { currentMember, identityClient } from "../../server/identity/client";
import { identityConfigured } from "../../server/identity/config";
import styles from "../../components/communication.module.css";

const shortDate = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short" });

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  if (!identityConfigured()) return <AccountUnavailable title="Chat belum dapat dimuat" retryHref="/chat" />;
  const member = await currentMember();
  if (!member) redirect("/login?next=%2Fchat");
  if (member.status === "suspended") return <p>Akses akun dibatasi.</p>;
  const parsed = chatInboxQuerySchema.safeParse(await searchParams);
  if (!parsed.success) return <AccountUnavailable title="Halaman chat tidak ditemukan" retryHref="/chat" />;
  const { before, beforeId } = parsed.data;
  const client = await identityClient();
  const { data, error } = await client.rpc("browse_order_chats", { p_before: before, p_before_id: beforeId });
  if (error) return <AccountUnavailable title="Chat belum dapat dimuat" retryHref="/chat" />;
  const rows = data as unknown as ChatSummary[];
  const visible = rows.slice(0, 20);
  const last = visible.at(-1);

  return <PrivateListings key={member.id} memberId={member.id}>
    {!before && <ChatInboxRefresh memberId={member.id} />}
    <section className={styles.inbox} aria-labelledby="chat-title">
      <header className={styles.titleBar}>
        <div className={styles.titleIcon}><MessageCircle size={24} aria-hidden="true" /></div>
        <div><h1 id="chat-title">Chat</h1><p>Percakapan tentang titipanmu</p></div>
      </header>
      {before && <Button asChild variant="secondary"><Link href="/chat">Chat terbaru</Link></Button>}
      {visible.length ? <ul className={styles.rows}>
        {visible.map(chat => <li key={chat.orderId} data-unread={chat.unread > 0}>
          <Link href={`/chat/${chat.orderId}`} className={styles.chatRow}>
            <span className={styles.avatar} aria-hidden="true">{chat.partnerName.trim().slice(0, 2).toLocaleUpperCase("id-ID")}</span>
            <div className={styles.rowCopy}>
              <strong>{chat.partnerName}</strong>
              <span className={styles.orderCaption}>{chat.title}</span>
              <span className={styles.preview}>{chat.preview ?? "Mulai percakapan"}</span>
            </div>
            <div className={styles.rowMeta}>
              <time dateTime={chat.activityAt}>{shortDate.format(new Date(chat.activityAt))}</time>
              {chat.unread > 0 ? <span className={styles.counter} aria-label={`${chat.unread} pesan belum dibaca`}>{chat.unread > 99 ? "99+" : chat.unread}</span> : <ChevronRight size={18} aria-hidden="true" />}
            </div>
          </Link>
        </li>)}
      </ul> : <div className={styles.empty}>
        <MessageCircle size={32} aria-hidden="true" />
        <h2>Belum ada percakapan</h2>
        <p>Chat tersedia setelah pesanan dibuat.</p>
        <Button asChild variant="secondary"><Link href="/account/orders">Lihat pesanan</Link></Button>
      </div>}
      {rows.length > visible.length && last && <Button asChild variant="secondary"><Link href={`/chat?${new URLSearchParams({ before: last.activityAt, beforeId: last.orderId })}`}>Lihat percakapan sebelumnya</Link></Button>}
    </section>
  </PrivateListings>;
}
