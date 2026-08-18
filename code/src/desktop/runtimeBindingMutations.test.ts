import { describe, expect, it, vi } from "vitest";
import {
  createSpaceWithRuntimeBindingGuard,
  deleteSpaceWithRuntimeBindingGuard,
  setRuntimeBindingWithGuard,
} from "../../electron/runtimeBindingMutations";
import type { CreateAccountSpaceInput, RuntimeBindingInput, SpaceFocusState } from "./contracts";

describe("desktop main runtime binding boundary", () => {
  it("creates the first Space of an unbound kind without binding it while locked", async () => {
    const { host, createSpace } = hostFixture({ hhSpaceId: "hh-1", deepseekSpaceId: null });
    const runtime = runtimeFixture(true);
    const input: CreateAccountSpaceInput = { kind: "deepseek" };

    await createSpaceWithRuntimeBindingGuard(host, runtime, input);

    expect(createSpace).toHaveBeenCalledWith(input, { bindRuntimeIfEmpty: false });
  });

  it("rejects rebinding and bound-Space deletion while locked", async () => {
    const { host, deleteSpace, setRuntimeBinding } = hostFixture({ hhSpaceId: "hh-1", deepseekSpaceId: "deepseek-1" });
    const runtime = runtimeFixture(true);

    await expect(setRuntimeBindingWithGuard(host, runtime, { kind: "hh", spaceId: "hh-2" })).rejects.toThrow("runtime_binding_locked");
    await expect(deleteSpaceWithRuntimeBindingGuard(host, runtime, "deepseek-1")).rejects.toThrow("runtime_binding_locked");

    expect(setRuntimeBinding).not.toHaveBeenCalled();
    expect(deleteSpace).not.toHaveBeenCalled();
  });

  it("rejects deletion of any Account Space while a session may still use its frozen roster", async () => {
    const { host, deleteSpace } = hostFixture({ hhSpaceId: "hh-1", deepseekSpaceId: "deepseek-1" });
    await expect(deleteSpaceWithRuntimeBindingGuard(host, runtimeFixture(true), "deepseek-2")).rejects.toThrow("runtime_binding_locked");
    expect(deleteSpace).not.toHaveBeenCalled();
  });

  it("allows no-op bindings while locked and real mutations when unlocked", async () => {
    const locked = hostFixture({ hhSpaceId: "hh-1", deepseekSpaceId: null });
    const lockedRuntime = runtimeFixture(true);
    const unchanged: RuntimeBindingInput = { kind: "hh", spaceId: "hh-1" };

    await setRuntimeBindingWithGuard(locked.host, lockedRuntime, unchanged);

    expect(lockedRuntime.assertRuntimeBindingMutable).not.toHaveBeenCalled();
    expect(locked.setRuntimeBinding).toHaveBeenCalledWith(unchanged);

    const unlocked = hostFixture({ hhSpaceId: "hh-1", deepseekSpaceId: "deepseek-1" });
    const unlockedRuntime = runtimeFixture(false);
    await setRuntimeBindingWithGuard(unlocked.host, unlockedRuntime, { kind: "hh", spaceId: "hh-2" });
    await deleteSpaceWithRuntimeBindingGuard(unlocked.host, unlockedRuntime, "deepseek-1");

    expect(unlocked.setRuntimeBinding).toHaveBeenCalledWith({ kind: "hh", spaceId: "hh-2" });
    expect(unlocked.deleteSpace).toHaveBeenCalledWith("deepseek-1");
  });
});

function hostFixture(bindings: Pick<SpaceFocusState, "hhSpaceId" | "deepseekSpaceId">) {
  const createSpace = vi.fn(async () => undefined);
  const deleteSpace = vi.fn(async () => undefined);
  const setRuntimeBinding = vi.fn(async () => undefined);
  return {
    createSpace,
    deleteSpace,
    setRuntimeBinding,
    host: {
      focus: () => ({ ...bindings, selectedSpaceId: null, executionSpaceId: null }),
      createSpace,
      deleteSpace,
      setRuntimeBinding,
    },
  };
}

function runtimeFixture(locked: boolean) {
  return {
    readRuntimeBindingLocked: vi.fn(async () => locked),
    assertRuntimeBindingMutable: vi.fn(async () => {
      if (locked) throw new Error("runtime_binding_locked");
    }),
  };
}
