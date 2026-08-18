import { describe, expect, it } from "vitest";
import { buildJournalTextExportSnapshot } from "../journal/buildJournalTextExportSnapshot";
import type { JournalProjectionRecord } from "../journal/JournalProjectionRecord";

describe("journal text export", () => {
  it("includes structured evidence fields in the TXT snapshot", () => {
    const record: JournalProjectionRecord = {
      journalId: "journal_1",
      sessionId: "session_journal",
      eventSeq: 7,
      level: "warning",
      kind: "ResponseLedgerCommitted",
      scope: "vacancy",
      title: "Отклик записан",
      message: "vacancyId=123\treason=submit_evidence_gate_missing",
      createdAt: "2026-01-01T00:00:00.000Z",
      evidenceRefs: ["submit:clicked", "gate:missing"],
      params: { reasonCode: "submit_evidence_gate_missing", vacancyId: "123" },
      vacancyId: "123",
      url: "https://hh.ru/vacancy/123",
      route: "ROUTE_GOOD",
      outcome: "ambiguous_after_click",
      reasonCode: "submit_evidence_gate_missing",
      terminalKind: "local_error_after_submit",
    };

    const snapshot = buildJournalTextExportSnapshot({
      sessionId: "session_journal",
      generatedAt: "2026-01-01T00:01:00.000Z",
      journal: [record],
    });

    const lines = snapshot.content.split("\n");
    expect(lines[4]).toBe("createdAt\tlevel\teventSeq\tscope\tkind\tvacancyId\turl\troute\tstage\toutcome\treasonCode\tterminalKind\ttitle\tmessage\tevidenceRefs\tparams");
    expect(lines[5]).toContain("vacancy\tResponseLedgerCommitted\t123\thttps://hh.ru/vacancy/123\tROUTE_GOOD");
    expect(lines[5]).toContain("ambiguous_after_click\tsubmit_evidence_gate_missing\tlocal_error_after_submit");
    expect(lines[5]).toContain("submit:clicked,gate:missing");
    expect(lines[5]).toContain('{"reasonCode":"submit_evidence_gate_missing","vacancyId":"123"}');
    expect(lines[5]).not.toContain("\treason=");
  });
});
