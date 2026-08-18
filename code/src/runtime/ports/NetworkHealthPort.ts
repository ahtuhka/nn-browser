export type NetworkProbeTarget = "hh" | "deepseek";

export type NetworkProbeResult =
  | {
    kind: "online";
    checkedAt: string;
    targets: NetworkProbeTarget[];
    reachableTargets: NetworkProbeTarget[];
    failedTargets: NetworkProbeTarget[];
    diagnostics: string[];
  }
  | {
    kind: "offline";
    checkedAt: string;
    targets: NetworkProbeTarget[];
    reachableTargets: NetworkProbeTarget[];
    failedTargets: NetworkProbeTarget[];
    diagnostics: string[];
  };

export type NetworkProbeInput = {
  operationId: string;
  sessionId: string;
  correlationId: string;
  targets: NetworkProbeTarget[];
  timeoutMs: number;
  reason: string;
};

export type NetworkHealthPort = {
  probeConnectivity(input: NetworkProbeInput): Promise<NetworkProbeResult>;
};
