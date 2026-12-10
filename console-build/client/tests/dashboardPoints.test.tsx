import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { auditLedgerCsv, Dashboard } from "../src/Dashboard";
import type { ConsoleEvent, State } from "../src/shared";

function event(id: string, status: ConsoleEvent["status"], pts: number): ConsoleEvent {
  return {
    id, status, pts, timeLabel: "00:30", memberName: "Test member",
    zone: "Rack", equip: "Dumbbell", type: pts > 0 ? "return" : "missing",
    verifiedMemberId: null, suggestedMemberId: null, conf: 0, dur: "", img: "", clip: "",
    clipStart: null, clipEnd: null, source: "Live Lab",
  };
}

test("Dashboard displays and exports applied points only after approval", () => {
  const events = [
    event("pending-plus", "pending", 1),
    event("pending-minus", "pending", -1),
    event("escalated-minus", "escalated", -1),
    event("approved-plus", "confirmed", 1),
    event("approved-minus", "confirmed", -1),
  ];
  const state: State = {
    seeded: false, settings: null, members: [], events, daily: [], evalRuns: [],
    ledger: { total: 5, pending: 2, escalated: 1, plus: 1, minus: 1, zones: [] },
  };
  const html = renderToStaticMarkup(<Dashboard state={state} />);
  expect(html.match(/aria-label="No applied points"/g)).toHaveLength(3);
  expect(html.match(/class="pts col-num pos">\+1/g)).toHaveLength(1);
  expect(html.match(/class="pts col-num neg">-1/g)).toHaveLength(1);
  expect(html).toContain("Approved Returns");
  expect(html).toContain("Approved Missed Re-racks");
  expect(html).toContain("50.0%</b> of approved scoring events");
  expect(html).toContain('class="num ">3</div><div class="foot"><b>2</b> pending · <b>1</b> escalated');

  const rows = auditLedgerCsv(events).split("\n").slice(1);
  expect(rows.map((row) => row.split(",")[7])).toEqual(['""', '""', '""', '"1"', '"-1"']);
});
