import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ auth: vi.fn() }));

vi.mock("next-auth", () => ({
  default: () => ({
    handlers: { GET: vi.fn(), POST: vi.fn() },
    signIn: vi.fn(),
    signOut: vi.fn(),
    auth: h.auth,
  }),
}));
vi.mock("next-auth/providers/credentials", () => ({ default: () => ({}) }));
vi.mock("bcryptjs", () => ({ default: { compare: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db: {} }));

import { checkPermission } from "@/lib/auth";

const sessionWith = (role: string, permissions: string[] = []) => ({
  user: { id: "u1", role, permissions },
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("checkPermission", () => {
  it("throws Unauthorized when there is no session", async () => {
    h.auth.mockResolvedValue(null);
    await expect(checkPermission("events:manage")).rejects.toThrow(/unauthorized/i);
  });

  it("lets admins bypass granular permission checks", async () => {
    h.auth.mockResolvedValue(sessionWith("admin", []));
    await expect(checkPermission("events:manage")).resolves.toBeTruthy();
  });

  it("lets super_admins bypass granular permission checks", async () => {
    h.auth.mockResolvedValue(sessionWith("super_admin", []));
    await expect(checkPermission("finance:manage")).resolves.toBeTruthy();
  });

  it("allows a non-admin who holds the required permission", async () => {
    h.auth.mockResolvedValue(sessionWith("staff", ["events:manage"]));
    await expect(checkPermission("events:manage")).resolves.toBeTruthy();
  });

  it("throws Forbidden for a non-admin missing the required permission", async () => {
    h.auth.mockResolvedValue(sessionWith("staff", ["inventory:read"]));
    await expect(checkPermission("events:manage")).rejects.toThrow(/forbidden/i);
  });
});
