import { describe, expect, it } from "vitest";
import { acceptanceCommandSchema, orderQuerySchema, ordersPageSchema } from "./connected-orders";

const id = "00000000-0000-4000-8000-000000000001";
const fixed = { operationId: id, listingId: id, listingVersion: 1 };
describe("acceptance boundary", () => {
  it("accepts order commands for the published listing revision", () => {
    expect(acceptanceCommandSchema.safeParse(fixed).success).toBe(true);
  });
  it("rejects spoofed actors, legacy offer references and invalid revisions", () => {
    for (const extra of [{ actorId: id }, { offerId: id, offerVersion: 1 }, { listingVersion: 0 }, { listingVersion: 1.5 }]) {
      expect(acceptanceCommandSchema.safeParse({ ...fixed, ...extra }).success).toBe(false);
    }
    expect(orderQuerySchema.safeParse({ id: "other" }).success).toBe(false);
    expect(ordersPageSchema.safeParse({ beforeId: id }).success).toBe(false);
  });
});
