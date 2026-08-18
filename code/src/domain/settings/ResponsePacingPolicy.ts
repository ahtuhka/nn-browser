export type DelayRangeSeconds = {
  min: number;
  max: number;
};

export type ResponsePacingPolicy = {
  responsePacingPolicyId: string;
  delayRangeSeconds: DelayRangeSeconds;
};
