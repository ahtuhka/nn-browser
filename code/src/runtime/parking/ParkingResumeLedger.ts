import type { ParkingResumeRecord } from "./ParkingResumeRecord";

export type ParkingResumeLedger = {
  records: ParkingResumeRecord[];
};

export function createParkingResumeLedger(): ParkingResumeLedger {
  return { records: [] };
}

export function appendParkingResumeRecord(ledger: ParkingResumeLedger, record: ParkingResumeRecord): ParkingResumeLedger {
  return { records: [...ledger.records, record] };
}

export function markParkingConditionVerifiedClear(
  ledger: ParkingResumeLedger,
  parkingResumeRecordId: string,
  verifiedClearAt: string,
): ParkingResumeLedger {
  return {
    records: ledger.records.map((record) => record.parkingResumeRecordId === parkingResumeRecordId
      ? { ...record, verifiedClearAt }
      : record),
  };
}

export function markParkingResumed(
  ledger: ParkingResumeLedger,
  parkingResumeRecordId: string,
  resumedAt: string,
): ParkingResumeLedger {
  return {
    records: ledger.records.map((record) => record.parkingResumeRecordId === parkingResumeRecordId
      ? { ...record, resumedAt }
      : record),
  };
}

export function findOpenParkingResumeRecord(ledger: ParkingResumeLedger): ParkingResumeRecord | undefined {
  return ledger.records.find((record) => !record.resumedAt);
}
