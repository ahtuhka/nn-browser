export type NativeTestAutomationPolicyMode = "disabled" | "answer_supported_tests";

export type NativeTestAutomationPolicy = {
  nativeTestAutomationPolicyId: string;
  mode: NativeTestAutomationPolicyMode;
};
