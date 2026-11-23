import { acceptanceCommandSchema, orderQuerySchema } from "@beetip/validation";
import { boundaryFailure, mutationBody, reply } from "../../../../server/identity/http";
import { commandFailure, protectedClient } from "../../../../server/identity/protected";

export async function POST(request: Request) {
  try {
    const parsed = acceptanceCommandSchema.safeParse(await mutationBody(request));
    if (!parsed.success) throw new Error("VALIDATION");
    const { client, user } = await protectedClient();
    if (request.headers.get("X-Beetip-Member") !== user.id) throw new Error("PERMISSION");
    const input = parsed.data;
    const { data, error } = await client.rpc("place_order", { p_operation_id: input.operationId, p_listing_id: input.listingId, p_listing_version: input.listingVersion });
    if (error?.message === "CONFLICT: Customer or spending capacity full") {
      return reply({ ok: false, code: "CONFLICT", message: "Kuota titipan untuk listing ini sudah penuh." }, 409);
    }
    if (error?.message === "CONFLICT: Active order already exists") {
      return reply({ ok: false, code: "CONFLICT", message: "Kamu sudah punya pesanan aktif dari listing ini. Buka menu Pesanan untuk melanjutkan." }, 409);
    }
    if (error?.message === "CONFLICT: Confirm current listing terms") {
      return reply({ ok: false, code: "CONFLICT", message: "Rincian listing baru saja berubah. Baca rincian terbaru sebelum melanjutkan." }, 409);
    }
    if (error?.message === "CONFLICT: Listing closed" || error?.message === "CONFLICT: Listing expired") {
      return reply({ ok: false, code: "CONFLICT", message: "Listing ini sudah ditutup." }, 409);
    }
    if (error) return commandFailure(error);
    return reply({ ok: true, orderId: data });
  } catch (error) { return boundaryFailure(error); }
}

export async function GET(request: Request) {
  try {
    const parsed = orderQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) throw new Error("VALIDATION");
    const { client, user } = await protectedClient();
    const { data, error } = await client.rpc("read_order", { p_id: parsed.data.id });
    if (error) return commandFailure(error);
    return reply({ ok: true, memberId: user.id, order: data });
  } catch (error) { return boundaryFailure(error); }
}
