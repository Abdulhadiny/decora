import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => {
  const tx = {
    inventoryStock: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    inventoryTransaction: { create: vi.fn() },
    customerPayment: { create: vi.fn() },
    quote: { findUnique: vi.fn(), update: vi.fn() },
    expense: { create: vi.fn() },
  };
  const db = {
    inventoryStore: { findUnique: vi.fn() },
    expense: { create: vi.fn() },
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  return { tx, db };
});

vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/lib/audit", () => ({ logAction: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/generated/prisma", () => ({
  TransactionType: { credit: "credit", debit: "debit" },
  AuditAction: { create: "create", update: "update", delete: "delete" },
  PaymentStatus: { pending: "pending", partial: "partial", reconciled: "reconciled" },
}));

import { InventoryEngine } from "@/lib/engines/inventory-engine";

const baseParams = {
  storeCode: "MAIN",
  itemId: "item-1",
  locationId: "loc-1",
  referenceType: "event",
  referenceId: "evt-1",
  createdBy: "user-1",
};

const foundStore = { id: "store-1", storeName: "Main", storeCode: "MAIN" };

beforeEach(() => {
  vi.clearAllMocks();
  h.db.$transaction.mockImplementation(async (fn: (c: typeof h.tx) => unknown) => fn(h.tx));
});

describe("InventoryEngine.credit", () => {
  it("increments an existing stock row and records a transaction", async () => {
    h.db.inventoryStore.findUnique.mockResolvedValue(foundStore);
    h.tx.inventoryStock.findFirst.mockResolvedValue({ id: "stk-1", currentQty: 5 });
    h.tx.inventoryStock.update.mockResolvedValue({ id: "stk-1", currentQty: 8 });

    await InventoryEngine.credit({ ...baseParams, quantity: 3 });

    expect(h.tx.inventoryStock.update).toHaveBeenCalledWith({
      where: { id: "stk-1" },
      data: { currentQty: { increment: 3 } },
    });
    expect(h.tx.inventoryStock.create).not.toHaveBeenCalled();
    expect(h.tx.inventoryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ transactionType: "credit", quantity: 3 }) })
    );
  });

  it("creates a new stock row when none exists", async () => {
    h.db.inventoryStore.findUnique.mockResolvedValue(foundStore);
    h.tx.inventoryStock.findFirst.mockResolvedValue(null);
    h.tx.inventoryStock.create.mockResolvedValue({ id: "stk-new", currentQty: 4 });

    await InventoryEngine.credit({ ...baseParams, quantity: 4 });

    expect(h.tx.inventoryStock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ currentQty: 4 }) })
    );
    expect(h.tx.inventoryStock.update).not.toHaveBeenCalled();
  });

  it("floors fractional quantities to whole units", async () => {
    h.db.inventoryStore.findUnique.mockResolvedValue(foundStore);
    h.tx.inventoryStock.findFirst.mockResolvedValue({ id: "stk-1", currentQty: 5 });
    h.tx.inventoryStock.update.mockResolvedValue({ id: "stk-1" });

    await InventoryEngine.credit({ ...baseParams, quantity: 3.9 });

    expect(h.tx.inventoryStock.update).toHaveBeenCalledWith({
      where: { id: "stk-1" },
      data: { currentQty: { increment: 3 } },
    });
  });

  it("throws when the store code does not exist", async () => {
    h.db.inventoryStore.findUnique.mockResolvedValue(null);
    await expect(InventoryEngine.credit({ ...baseParams, quantity: 1 })).rejects.toThrow(/not found/i);
  });

  it("joins an outer transaction instead of opening its own when a tx client is passed", async () => {
    h.db.inventoryStore.findUnique.mockResolvedValue(foundStore);
    const ext = {
      inventoryStock: {
        findFirst: vi.fn().mockResolvedValue({ id: "stk-x", currentQty: 2 }),
        update: vi.fn().mockResolvedValue({ id: "stk-x" }),
        create: vi.fn(),
      },
      inventoryTransaction: { create: vi.fn() },
    };

    // @ts-expect-error partial tx client is sufficient for this path
    await InventoryEngine.credit({ ...baseParams, quantity: 1, tx: ext });

    expect(h.db.$transaction).not.toHaveBeenCalled();
    expect(ext.inventoryStock.update).toHaveBeenCalled();
  });
});

describe("InventoryEngine.debit", () => {
  it("throws when stock is insufficient and never decrements", async () => {
    h.db.inventoryStore.findUnique.mockResolvedValue(foundStore);
    h.tx.inventoryStock.findFirst.mockResolvedValue({ id: "stk-1", currentQty: 1 });

    await expect(InventoryEngine.debit({ ...baseParams, quantity: 5 })).rejects.toThrow(/insufficient stock/i);
    expect(h.tx.inventoryStock.update).not.toHaveBeenCalled();
  });

  it("decrements stock and records a debit transaction when sufficient", async () => {
    h.db.inventoryStore.findUnique.mockResolvedValue(foundStore);
    h.tx.inventoryStock.findFirst.mockResolvedValue({ id: "stk-1", currentQty: 10 });
    h.tx.inventoryStock.update.mockResolvedValue({ id: "stk-1", currentQty: 6 });

    await InventoryEngine.debit({ ...baseParams, quantity: 4 });

    expect(h.tx.inventoryStock.update).toHaveBeenCalledWith({
      where: { id: "stk-1" },
      data: { currentQty: { decrement: 4 } },
    });
    expect(h.tx.inventoryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ transactionType: "debit", quantity: 4 }) })
    );
  });
});
