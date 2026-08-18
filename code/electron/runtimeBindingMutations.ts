import type { CreateAccountSpaceInput, RuntimeBindingInput, SpaceFocusState } from "../src/desktop/contracts";
import type { DesktopRuntime } from "./desktopRuntime";

type RuntimeBindingHost = {
  focus(): SpaceFocusState;
  createSpace(input: CreateAccountSpaceInput, options?: { bindRuntimeIfEmpty?: boolean }): Promise<void>;
  deleteSpace(spaceId: string): Promise<void>;
  setRuntimeBinding(input: RuntimeBindingInput): Promise<void>;
};

type RuntimeBindingRuntime = Pick<DesktopRuntime, "assertRuntimeBindingMutable" | "readRuntimeBindingLocked">;

export async function createSpaceWithRuntimeBindingGuard(
  host: RuntimeBindingHost,
  runtime: RuntimeBindingRuntime,
  input: CreateAccountSpaceInput,
): Promise<void> {
  const focus = host.focus();
  const boundSpaceId = input.kind === "hh" ? focus.hhSpaceId : focus.deepseekSpaceId;
  const bindRuntimeIfEmpty = boundSpaceId !== null || !(await runtime.readRuntimeBindingLocked());
  await host.createSpace(input, { bindRuntimeIfEmpty });
}

export async function deleteSpaceWithRuntimeBindingGuard(
  host: RuntimeBindingHost,
  runtime: RuntimeBindingRuntime,
  spaceId: string,
): Promise<void> {
  await runtime.assertRuntimeBindingMutable();
  await host.deleteSpace(spaceId);
}

export async function setRuntimeBindingWithGuard(
  host: RuntimeBindingHost,
  runtime: RuntimeBindingRuntime,
  input: RuntimeBindingInput,
): Promise<void> {
  const focus = host.focus();
  const boundSpaceId = input.kind === "hh" ? focus.hhSpaceId : focus.deepseekSpaceId;
  if (boundSpaceId !== input.spaceId) await runtime.assertRuntimeBindingMutable();
  await host.setRuntimeBinding(input);
}
