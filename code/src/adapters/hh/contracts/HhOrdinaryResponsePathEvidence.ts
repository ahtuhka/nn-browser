export type HhOrdinaryResponsePathEvidence = {
  present: boolean;
  dataQa: string | null;
  href: string | null;
  textMatches: boolean;
  vacancyIdMatches: boolean;
  scopedToMainActionZone: boolean;
};

export function isVerifiedHhOrdinaryResponsePath(
  path: HhOrdinaryResponsePathEvidence | null | undefined,
): boolean {
  return path?.present === true && path.vacancyIdMatches && path.scopedToMainActionZone;
}
