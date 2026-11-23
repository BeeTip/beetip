import { ConnectedOrderDetail, type OrderSection } from "../../../components/connected-order";
import { PrivateListings } from "../../../components/connected-listings";
import { currentMember } from "../../../server/identity/client";
import { identityConfigured } from "../../../server/identity/config";
import { redirect } from "next/navigation";
import { accountRedirect } from "@beetip/validation";
import { AccountUnavailable } from "../../../components/account-unavailable";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ bagian?: string }> }) {
  const { id } = await params;
  const { bagian } = await searchParams ?? {};
  const section: OrderSection | undefined = bagian === "barang" || bagian === "batal" || bagian === "nilai" ? bagian : undefined;
  const href = `/orders/${encodeURIComponent(id)}${section ? `?bagian=${section}` : ""}`;
  if (!identityConfigured()) return <AccountUnavailable title="Pesanan belum dapat dimuat" retryHref={href} />;
  const member = await currentMember();
  if (!member) redirect(`/login?next=${encodeURIComponent(accountRedirect(href))}`);
  if (member.status === "suspended") return <p>Akses akun dibatasi.</p>;
  return <PrivateListings key={member.id} memberId={member.id}><ConnectedOrderDetail id={id} memberId={member.id} section={section} /></PrivateListings>;
}
