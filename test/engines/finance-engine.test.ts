import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => {
  const tx = {
    customerPayment: { create: vi.fn() },
    quote: { findUnique: vi.fn(), update: vi.fn() },
  };
  const db = {
    expense: { create: vi.fn() },
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  return { tx, db };
});

vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/lib/audit", () => ({ logAction: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/generated/prisma", () => ({
  AuditAction: { create: "create", update: "update", delete: "delete" },
  PaymentStatus: { pending: "pending", partial: "partial", reconciled: "reconciled" },
}));

import { FinanceEngine } from "@/lib/engines/finance-engine";

const basePayment = {
  customerId: "cust-1",
  amount: 30,
  paymentDate: new Date("2026-01-01T00:00:00Z"),
  createdBy: "user-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  h.db.$transaction.mockImplementation(async (fn: (c: typeof h.tx) => unknown) => fn(h.tx));
  h.tx.customerPayment.create.mockResolvedValue({ id: "pay-1", amount: 30 });
});

describe("FinanceEngine.recordPayment", () => {
  it("records a standalone payment and never touches a quote", async () => {
    const result = await FinanceEngine.recordPayment(basePayment);
    expect(h.tx.customerPayment.create).toHaveBeenCalled();
    expect(h.tx.quote.findUnique).not.toHaveBeenCalled();
    expect(result).toEqual({ id: "pay-1", amount: 30 });
  });

  it("marks a quote PARTIAL when the cumulative amount is below the total", async () => {
    h.tx.quote.findUnique.mockResolvedValue({ id: "q-1", amountPaid: 20, total: 100 });
    h.tx.quote.update.mockResolvedValue({ id: "q-1" });

    await FinanceEngine.recordPayment({ ...basePayment, quoteId: "q-1" });

    expect(h.tx.quote.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "q-1" },
        data: expect.objectContaining({ amountPaid: 50, paymentStatus: "partial" }),
      })
    );
  });

  it("marks a quote RECONCILED once the cumulative amount reaches the total", async () => {
    h.tx.quote.findUnique.mockResolvedValue({ id: "q-1", amountPaid: 80, total: 100 });
    h.tx.quote.update.mockResolvedValue({ id: "q-1" });

    await FinanceEngine.recordPayment({ ...basePayment, quoteId: "q-1" });

    expect(h.tx.quote.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amountPaid: 110, paymentStatus: "reconciled" }),
      })
    );
  });

  it("handles Decimal-like string balances from the database", async () => {
    // Prisma returns Decimal; the engine coerces with Number(...)
    h.tx.quote.findUnique.mockResolvedValue({ id: "q-1", amountPaid: "70.00", total: "100.00" });
    h.tx.quote.update.mockResolvedValue({ id: "q-1" });

    await FinanceEngine.recordPayment({ ...basePayment, quoteId: "q-1" });

    expect(h.tx.quote.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ amountPaid: 100, paymentStatus: "reconciled" }) })
    );
  });
});

describe("FinanceEngine.recordExpense", () => {
  it("creates an expense using the base client when no transaction is provided", async () => {
    h.db.expense.create.mockResolvedValue({ id: "exp-1" });
    await FinanceEngine.recordExpense({
      categoryId: "cat-1",
      amount: 500,
      expenseDate: new Date("2026-01-02T00:00:00Z"),
      createdBy: "user-1",
    });
    expect(h.db.expense.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ categoryId: "cat-1", amount: 500 }) })
    );
  });
});
