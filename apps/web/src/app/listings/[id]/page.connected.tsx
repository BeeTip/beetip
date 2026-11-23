import { ConnectedListingDetail } from "../../../components/connected-listings";
import { notFound } from "next/navigation";
import { currentMember, identityClient } from "../../../server/identity/client";
import { identityConfigured } from "../../../server/identity/config";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const member = identityConfigured() ? await currentMember().catch(() => null) : null;
  let isOwn = false;
  if (member) {
    const client = await identityClient();
    const { data } = await client.from("listings").select("id").eq("id", id).eq("owner_id", member.id).maybeSingle();
    isOwn = Boolean(data);
  }
  return <ConnectedListingDetail key={id} id={id} memberId={member?.id} isOwn={isOwn} suspended={member?.status === "suspended"} />;
}
