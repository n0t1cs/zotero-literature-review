"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../content/core.js");
const D = require("../content/diagram.js");
const K = require("../content/charts.js");

const P = (code, body) => `prisma:${code}:${body}`;

test("tag codec: parse + edits round-trip", () => {
  let tags = ["foo", P("sr", "ta=include"), P("sr", "dup"), P("other", "ta=exclude")];
  let d = C.parseDecision(tags, "sr");
  assert.equal(d.ta, "include");
  assert.equal(d.dup, true);
  assert.equal(d.ft, null);

  let e = C.tagEdits(tags, "sr", "ta", "exclude");
  assert.deepEqual(e, { remove: [P("sr", "ta=include")], add: [P("sr", "ta=exclude")] });
  tags = tags.filter((t) => !e.remove.includes(t)).concat(e.add);
  assert.equal(C.parseDecision(tags, "sr").ta, "exclude");
  assert.equal(C.parseDecision(tags, "other").ta, "exclude", "other review untouched");

  e = C.tagEdits(tags, "sr", "dup", false);
  assert.deepEqual(e, { remove: [P("sr", "dup")], add: [] });
  e = C.tagEdits(tags, "sr", "ta", null);
  assert.deepEqual(e, { remove: [P("sr", "ta=exclude")], add: [] });
  e = C.tagEdits(tags, "sr", "ft-reason", "  Wrong   population ");
  assert.deepEqual(e.add, [P("sr", "ft-reason=Wrong population")]);
  assert.throws(() => C.tagEdits(tags, "sr", "ta", "yes"));
  assert.throws(() => C.tagEdits(tags, "sr", "bogus", "x"));
});

test("tag codec: conflicting values are reported", () => {
  const d = C.parseDecision([P("sr", "ta=include"), P("sr", "ta=exclude")], "sr");
  assert.deepEqual(d.conflicts, ["ta"]);
});

test("column cell: colour, label and cited criteria per review", () => {
  const cell = (tags, code) => {
    const c = C.columnCell(tags, code);
    return c && { kind: c.kind, label: c.label, reasons: c.reasons, code: c.code, others: c.others };
  };
  assert.deepEqual(cell([P("sr", "ta=include"), P("sr", "ta-reason=IC1,IC3")]),
    { kind: "include", label: "Include TA", reasons: ["IC1", "IC3"], code: "sr", others: 0 });
  assert.deepEqual(cell([P("sr", "ta=include"), P("sr", "ft=exclude"), P("sr", "ft-reason=EC2")]),
    { kind: "exclude", label: "Excluded FT", reasons: ["EC2"], code: "sr", others: 0 }, "the full-text decision wins");
  assert.equal(cell([P("sr", "ta=maybe")]).kind, "maybe");
  assert.equal(cell([P("sr", "ft=not-retrieved")]).kind, "nr");
  assert.equal(cell([P("sr", "ta=include"), P("sr", "dup")]).kind, "removed", "a duplicate is removed whatever else it carries");
  assert.deepEqual(cell([P("sr", "label=Indoor")]), { kind: "", label: "Undecided", reasons: [], code: "sr", others: 0 }, "tags of the review but no decision: undecided, no colour");
  assert.equal(cell(["unrelated"]), null, "no review in view, no PRISMA tag: empty");
  assert.deepEqual(cell(["unrelated"], "sr"), { kind: "", label: "Undecided", reasons: [], code: "sr", others: 0 }, "in a review's collection, a record with no decision yet: undecided");
  const two = [P("a", "ta=exclude"), P("a", "ta-reason=EC1"), P("b", "ft=include"), P("b", "ft-reason=IC2")];
  assert.deepEqual(cell(two, "b"), { kind: "include", label: "Included", reasons: ["IC2"], code: "b", others: 1 }, "the review in view is shown");
  assert.equal(cell(two).code, "a", "no review in view: the first one");
  assert.deepEqual(cell(two, "zz"), { kind: "", label: "Undecided", reasons: [], code: "zz", others: 2 }, "the review in view decides, not the item's other reviews");
  const rank = (tags) => C.columnCell(tags).rank;
  assert.ok(rank([P("s", "ft=include")]) < rank([P("s", "ta=include")]), "sorts included first");
  assert.ok(rank([P("s", "ta=exclude")]) < rank([P("s", "label=x")]), "undecided last");
});

test("codes", () => {
  assert.equal(C.slugCode("Ácute Kidney Injury — SR 2026"), "acute-kidney-inj");
  assert.ok(C.isValidCode("sr1"));
  assert.ok(!C.isValidCode("-x"));
  assert.ok(!C.isValidCode("Has Caps"));
  assert.equal(C.slugCode("!!!"), "review");
});

test("normalisation", () => {
  assert.equal(C.normDOI("https://doi.org/10.1000/ABC.123."), "10.1000/abc.123");
  assert.equal(C.normDOI("doi: 10.1016/j.x.2020.01.002"), "10.1016/j.x.2020.01.002");
  assert.equal(C.normDOI("not a doi"), "");
  assert.equal(C.extractPMID("foo\nPMID: 123456\nPMCID: PMC1"), "123456");
  assert.equal(C.normTitle("The <i>Effect</i> of Café-au-lait: A RCT!"), "theeffectofcafeaulaitarct");
  assert.equal(C.normTitle("糖尿病の研究"), "糖尿病の研究");
  assert.equal(C.parseYear("2020-05-01 May 2020"), 2020);
  assert.equal(C.parseYear(""), null);
});

test("dedup: DOI, PMID, title+year, DOI conflict", () => {
  const T = "Effect of exercise on depressive symptoms in older adults";
  const recs = [
    { id: 1, doi: "10.1/a", title: T, year: 2020, score: 5, dateAdded: "2024-01-01" },
    { id: 2, doi: "10.1/a", title: T.toUpperCase(), year: 2020, score: 2, dateAdded: "2024-01-02" },
    { id: 3, doi: "", title: T + ".", year: 2021, score: 1, dateAdded: "2024-01-03" },
    { id: 4, doi: "10.1/preprint", title: T, year: 2020, score: 9, dateAdded: "2024-01-04" }, // conflicting DOI
    { id: 5, doi: "", pmid: "99", title: "Short", year: 2019, score: 1, dateAdded: "2024-01-05" },
    { id: 6, doi: "", pmid: "99", title: "Short title", year: 2019, score: 3, dateAdded: "2024-01-06" },
    { id: 7, doi: "", title: T, year: 2015, score: 1, dateAdded: "2024-01-07" }, // year too far
  ];
  const groups = C.findDuplicateGroups(recs);
  const sets = groups.map((g) => g.ids.slice().sort((a, b) => a - b));
  assert.deepEqual(sets, [[1, 2, 3], [5, 6]]);
  assert.equal(groups[0].keepId, 1, "highest score kept");
  assert.equal(groups[1].keepId, 6);
  assert.ok(groups[0].reasons.includes("DOI") && groups[0].reasons.includes("title+year"));
  assert.deepEqual(groups[1].reasons, ["PMID"]);
});

function rec(id, sources, tags, code = "sr") {
  return { id, key: `K${id}`, title: `T${id}`, creators: "", year: 2020, venue: "", doi: "", sources, decision: C.parseDecision(tags, code) };
}

test("flow: PRISMA 2020 arithmetic", () => {
  const config = C.normalizeConfig({
    code: "sr", name: "x", collectionKey: "ABC",
    sources: {
      PubMed: { type: "database", reported: 4 },
      Scopus: { type: "database" },
      CTgov: { type: "register" },
      Citations: { type: "citation" },
    },
  });
  const r = [
    rec(1, ["PubMed", "Scopus"], [P("sr", "ta=include"), P("sr", "ft=include"), P("sr", "study=S1")]), // merged dup
    rec(2, ["PubMed"], [P("sr", "dup")]),
    rec(3, ["PubMed"], [P("sr", "auto")]),
    rec(4, ["Scopus"], [P("sr", "ta=exclude")]),
    rec(5, ["Scopus"], [P("sr", "ta=include"), P("sr", "ft=not-retrieved")]),
    rec(6, ["CTgov"], [P("sr", "ta=include"), P("sr", "ft=exclude"), P("sr", "ft-reason=Wrong outcome")]),
    rec(7, ["PubMed"], [P("sr", "ta=include"), P("sr", "ft=include"), P("sr", "study=S1")]), // 2nd report, same study
    rec(8, ["Scopus"], [P("sr", "ta=maybe")]),
    rec(9, ["Scopus"], []),
    rec(10, ["Citations"], [P("sr", "ft=include")]),
    rec(11, ["Citations"], [P("sr", "ft=exclude")]), // no reason
    rec(12, ["Scopus"], [P("sr", "removed")]),
  ];
  const f = C.computeFlow(r, config);
  const m = f.main;
  assert.equal(m.identified, 11);
  assert.equal(m.identifiedDatabases, 10);
  assert.equal(m.identifiedRegisters, 1);
  assert.deepEqual(m.databases.map((d) => [d.name, d.n]), [["PubMed", 4], ["Scopus", 6]]);
  assert.equal(m.duplicatesMerged, 1);
  assert.equal(m.duplicatesTagged, 1);
  assert.equal(m.duplicates, 2);
  assert.equal(m.automation, 1);
  assert.equal(m.otherRemoved, 1);
  assert.equal(m.screened, 7);
  assert.equal(m.identified - m.duplicates - m.automation - m.otherRemoved, m.screened, "identified − removed = screened");
  assert.equal(m.taExcluded, 1);
  assert.equal(m.taMaybe, 1);
  assert.equal(m.taUndecided, 1);
  assert.equal(m.sought, 4);
  assert.equal(m.notRetrieved, 1);
  assert.equal(m.assessed, 3);
  assert.equal(m.excluded, 1);
  assert.deepEqual(m.excludedReasons, [{ id: "Wrong outcome", reason: "Wrong outcome", n: 1 }], "legacy free-text reason still read");
  assert.equal(m.included, 2);
  assert.equal(f.other.identified, 2);
  assert.equal(f.other.byType.citation, 2);
  assert.equal(f.other.sought, 2);
  assert.equal(f.other.included, 1);
  assert.deepEqual(f.other.excludedReasons, [{ id: C.NO_REASON, reason: C.NO_REASON, n: 1 }]);
  assert.equal(f.included.reports, 3);
  assert.equal(f.included.studies, 2, "reports 1 and 7 share study S1");
  assert.equal(f.complete, false);
  assert.ok(f.warnings.some((w) => /PubMed.*4 records in Zotero but 4/.test(w)) === false);
  assert.ok(f.warnings.some((w) => /cite no criterion/.test(w)));
  assert.ok(f.warnings.some((w) => /not registered/.test(w)));
  assert.ok(f.warnings.some((w) => /title\/abstract decision/.test(w)));
});

test("flow: src= override and unassigned", () => {
  const config = C.normalizeConfig({ code: "sr", name: "x", sources: { Web: { type: "website" } } });
  const f = C.computeFlow([rec(1, [], [P("sr", "src=Web")]), rec(2, [], [])], config);
  assert.equal(f.other.identified, 1);
  assert.equal(f.main.identified, 1);
  assert.ok(f.warnings.some((w) => /no source/.test(w)));
});

test("sources: sync adds sources and drops the unassigned placeholder", () => {
  const U = C.UNASSIGNED;
  // records with no source keep the placeholder
  const config = C.normalizeConfig({ code: "sr", name: "x", collectionKey: "K" });
  assert.equal(C.syncSources(config, [rec(1, [], []), rec(2, [], [])]), true);
  assert.deepEqual(Object.keys(config.sources), [U]);
  assert.equal(C.syncSources(config, [rec(1, [], [])]), false, "no change on a second pass");

  // "treat the collection as one search": the placeholder goes, the new source stays
  assert.equal(C.syncSources(config, [rec(1, ["Scopus"], []), rec(2, ["Scopus"], [])]), true);
  assert.deepEqual(Object.keys(config.sources), ["Scopus"]);

  // a placeholder that was already stale (source added earlier) is dropped too
  const stale = C.normalizeConfig({ code: "sr", name: "x", sources: { [U]: { type: "database" }, Scopus: { type: "database" } } });
  assert.equal(C.syncSources(stale, [rec(1, ["Scopus"], [])]), true);
  assert.deepEqual(Object.keys(stale.sources), ["Scopus"]);

  // settings typed on the placeholder move to the one new source
  const typed = C.normalizeConfig({ code: "sr", name: "x", sources: { [U]: { type: "database", reported: 53, date: "2026-11-02", query: "SPAD AND robot*" } } });
  C.syncSources(typed, [rec(1, ["Database search"], [])]);
  assert.deepEqual(Object.keys(typed.sources), ["Database search"]);
  assert.equal(typed.sources["Database search"].reported, 53);
  assert.equal(typed.sources["Database search"].query, "SPAD AND robot*");

  // ... but stay put when they cannot be placed (several new sources)
  const split = C.normalizeConfig({ code: "sr", name: "x", sources: { [U]: { type: "database", reported: 53 } } });
  C.syncSources(split, [rec(1, ["PubMed"], []), rec(2, ["Scopus"], [])]);
  assert.deepEqual(Object.keys(split.sources).sort(), [U, "PubMed", "Scopus"].sort());
  assert.equal(split.sources[U].reported, 53);

  // a src= override counts as a source
  const over = C.normalizeConfig({ code: "sr", name: "x" });
  C.syncSources(over, [rec(1, [], [P("sr", "src=Lab website")])]);
  assert.deepEqual(Object.keys(over.sources), ["Lab website"]);
  assert.equal(over.sources["Lab website"].type, "website");
});

test("guess source types", () => {
  assert.equal(C.guessSourceType("ClinicalTrials.gov"), "register");
  assert.equal(C.guessSourceType("Citation searching"), "citation");
  assert.equal(C.guessSourceType("Scopus"), "database");
});

test("review note round-trip", () => {
  const cfg = C.normalizeConfig(C.defaultConfig({ name: `A <b>"tricky"</b> & 'name' — ü`, code: "sr", collectionKey: "ABCD2345" }));
  cfg.protocol = C.emptyProtocol();
  cfg.protocol.exclude.push({ id: "EC1", text: "Reason with </pre> inside & stuff" });
  cfg.protocol.rqs.push({ id: "RQ1", text: "What <works>?" });
  cfg.protocol.seq.EC = 1;
  cfg.protocol.seq.RQ = 1;
  cfg.protocol.registeredAt = "2026-12-17T10:00:00.000Z";
  cfg.protocol.amendments.push({ at: "2026-12-18T10:00:00.000Z", note: "Clarified EC1", changes: ["EC1 reworded"] });
  cfg.sources["Web of Science"] = { type: "database", reported: 120, date: "2026-12-01", query: "TS=(\"a\" AND b)", notes: "Limited to articles.\nExported all." };
  const html = C.renderReviewNote(cfg, null);
  const back = C.parseReviewNote(html);
  assert.deepEqual(back, cfg);
  assert.ok(html.includes("<b>EC1</b> Reason with &lt;/pre&gt; inside"), "protocol rendered for humans");
  // note-editor may add attributes / wrap in <code>, and use numeric entities
  const mangled = html.replace("<pre>", '<pre class="x"><code>').replace("</pre>", "</code></pre>").replace(/&quot;/g, "&#34;");
  assert.deepEqual(C.parseReviewNote(mangled), cfg);
  assert.equal(C.parseReviewNote("<p>nothing</p>"), null);
  assert.equal(C.parseReviewNote(`<pre>${C.NOTE_MARKER} {broken</pre>`), null);
});

test("CSV escaping and formula guard", () => {
  const config = C.normalizeConfig({ code: "sr", name: "x" });
  const r = rec(1, ["PubMed"], [P("sr", "ta=exclude"), P("sr", "ta-reason=Not, \"primary\"")]);
  r.title = "=HYPERLINK(\"x\")";
  const csv = C.decisionsCSV([r], config);
  const line = csv.split("\r\n")[1];
  assert.ok(line.startsWith('K1,"\'=HYPERLINK(""x"")"'));
  assert.ok(line.includes('"Not, ""primary"""'));
});

test("diagram renders consistent SVG", () => {
  const config = C.normalizeConfig({ code: "sr", name: "x", sources: { Cit: { type: "citation" } } });
  const f = C.computeFlow([
    rec(1, ["PubMed"], [P("sr", "ta=include"), P("sr", "ft=exclude"), P("sr", "ft-reason=A very long exclusion reason that certainly needs to wrap across lines")]),
    rec(2, ["Cit"], [P("sr", "ft=include")]),
  ], config);
  const svg = D.render(f, { title: "Review & <test>" });
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("Review &amp; &lt;test&gt;"));
  assert.ok(svg.includes("Identification of studies via other methods"));
  assert.ok(!/NaN|undefined/.test(svg));
  const noOther = D.render(C.computeFlow([rec(1, ["PubMed"], [])], config));
  assert.ok(!noOther.includes("other methods"));
  assert.deepEqual(D.wrap("aaaa bbbb cccc", 9), ["aaaa bbbb", "cccc"]);
});

function protoConfig(extra) {
  return C.normalizeConfig(Object.assign({
    code: "sr", name: "x",
    sources: { PubMed: { type: "database" } },
    protocol: {
      rqs: [{ id: "RQ1", text: "What?" }],
      include: [{ id: "IC1", text: "Uses a SPAD sensor" }, { id: "IC2", text: "Robotics application" }],
      exclude: [{ id: "EC1", text: "Not English" }, { id: "EC2", text: "Not peer reviewed" }],
      registeredAt: "2026-12-17T10:00:00.000Z",
    },
  }, extra));
}

test("reasons: criterion IDs, legacy text, problems", () => {
  assert.deepEqual(C.reasonList("EC2,EC1"), ["EC2", "EC1"]);
  assert.deepEqual(C.reasonList(" IC1 , IC3 "), ["IC1", "IC3"]);
  assert.deepEqual(C.reasonList("Wrong intervention, exposure"), ["Wrong intervention, exposure"]);
  assert.deepEqual(C.reasonList(null), []);
  assert.equal(C.reasonValue(["EC2", "EC1"]), "EC2,EC1");
  assert.equal(C.reasonValue([]), null);
  const cfg = protoConfig();
  assert.equal(C.reasonLabel(cfg, "EC2"), "EC2: Not peer reviewed");
  assert.equal(C.reasonLabel(cfg, "free text"), "free text");
  assert.equal(C.reasonProblem(cfg, "include", ["IC1", "IC2"]), null);
  assert.equal(C.reasonProblem(cfg, "include", []), "missing");
  assert.equal(C.reasonProblem(cfg, "exclude", ["IC1"]), "wrong-kind");
  assert.equal(C.reasonProblem(cfg, "exclude", ["EC9"]), "unknown");
  assert.equal(C.reasonProblem(cfg, "maybe", []), null);
  const d = C.parseDecision([P("sr", "ta=include"), P("sr", "ta-reason=IC2,IC1")], "sr");
  assert.deepEqual(d.taReasons, ["IC2", "IC1"]);
  const e = C.tagEdits([], "sr", "ft-reason", C.reasonValue(["EC1", "EC2"]));
  assert.deepEqual(e.add, [P("sr", "ft-reason=EC1,EC2")]);
});

test("protocol: normalisation, readiness, IDs, diff, markdown", () => {
  const empty = C.normalizeConfig({ code: "sr", name: "x" });
  assert.equal(C.isRegistered(empty), false);
  assert.deepEqual(C.protocolProblems(empty).length, 3);
  const cfg = protoConfig();
  assert.equal(C.isRegistered(cfg), true);
  assert.deepEqual(C.protocolProblems(cfg), []);
  assert.equal(cfg.taReasons, undefined, "free-text reason lists are gone");
  cfg.protocol.include.push({ id: "IC3", text: "" });
  assert.deepEqual(C.protocolProblems(cfg), ["IC3 is empty: write it or remove it."]);
  // junk is dropped, seq never goes below the highest ID
  const n = C.normalizeProtocol({ rqs: [{ id: "RQ2", text: " a \n b " }, { id: "RQ2", text: "dup" }, { id: "Q", text: "bad" }], seq: { RQ: 7 } });
  assert.deepEqual(n.rqs, [{ id: "RQ2", text: "a b" }]);
  assert.equal(n.seq.RQ, 7);
  assert.equal(C.nextProtocolId(n, "RQ"), "RQ8");
  const before = protoConfig().protocol;
  const after = JSON.parse(JSON.stringify(before));
  after.include[1].text = "Mobile robotics application";
  after.exclude.push({ id: "EC3", text: "No evaluation" });
  after.rqs = [];
  assert.deepEqual(C.protocolDiff(before, after), ["RQ1 removed", "IC2 reworded", "EC3 added"]);
  const md = C.protocolMarkdown(protoConfig());
  assert.ok(md.includes("Registered: 2026-12-17"));
  assert.ok(md.includes("- **EC2** Not peer reviewed"));
});

test("flow: reasons cite protocol criteria; primary reason counted", () => {
  const cfg = protoConfig();
  const r = [
    rec(1, ["PubMed"], [P("sr", "ta=include"), P("sr", "ta-reason=IC1"), P("sr", "ft=exclude"), P("sr", "ft-reason=EC2,EC1")]),
    rec(2, ["PubMed"], [P("sr", "ta=exclude"), P("sr", "ta-reason=EC1")]),
    rec(3, ["PubMed"], [P("sr", "ta=include")]), // missing reason
    rec(4, ["PubMed"], [P("sr", "ta=exclude"), P("sr", "ta-reason=IC1")]), // wrong kind
    rec(5, ["PubMed"], [P("sr", "ta=include"), P("sr", "ta-reason=IC1,IC2"), P("sr", "ft=include"), P("sr", "ft-reason=IC1,IC2")]),
    rec(6, ["PubMed"], [P("sr", "ta=exclude"), P("sr", "ta-reason=EC9")]), // unknown
  ];
  const f = C.computeFlow(r, cfg);
  assert.deepEqual(f.main.excludedReasons, [{ id: "EC2", reason: "EC2: Not peer reviewed", n: 1 }]);
  assert.deepEqual(f.main.taExcludedReasons.map((x) => [x.id, x.n]), [["EC1", 1], ["EC9", 1], ["IC1", 1]]);
  assert.deepEqual(f.reasonIssues, { missing: 1, unknown: 1, "wrong-kind": 1 });
  assert.equal(f.complete, false);
  assert.ok(!f.warnings.some((w) => /not registered/.test(w)));

  const ok = C.computeFlow([r[0], r[1], r[4]], cfg);
  assert.deepEqual(ok.reasonIssues, { missing: 0, unknown: 0, "wrong-kind": 0 });
  assert.equal(ok.complete, true, "registered + every decision has a valid reason");
  const csv = C.decisionsCSV([r[0]], cfg).split("\r\n")[1];
  assert.ok(csv.includes('exclude,"EC2, EC1",EC2: Not peer reviewed; EC1: Not English,'), csv);
});

test("config: source modes", () => {
  assert.equal(C.normalizeConfig({ code: "sr", name: "x", collectionKey: "K", sourceMode: "single", singleSource: " Scopus " }).singleSource, "Scopus");
  assert.equal(C.normalizeConfig({ code: "sr", name: "x", sourceMode: "subcollection" }).sourceMode, "libraryCatalog", "no collection, no subcollections");
  assert.equal(C.normalizeConfig({ code: "sr", name: "x", sourceMode: "bogus", collectionKey: "K" }).sourceMode, "subcollection");
});

test("protocol: default criteria, no default research questions", () => {
  const cfg = C.normalizeConfig(C.defaultConfig({ name: "x", code: "sr", collectionKey: "K" }));
  const p = cfg.protocol;
  assert.deepEqual(p.include.map((x) => x.id), ["IC1", "IC2", "IC3", "IC4"]);
  assert.deepEqual(p.exclude.map((x) => x.id), ["EC1", "EC2", "EC3", "EC4"]);
  assert.deepEqual(p.include.map((x) => x.text), C.DEFAULT_CRITERIA.include);
  assert.deepEqual(p.exclude.map((x) => x.text), C.DEFAULT_CRITERIA.exclude);
  assert.equal(p.rqs.length, 0);
  assert.equal(p.seq.IC, 4);
  assert.deepEqual(C.protocolProblems(cfg), ["Add at least one research question."], "only the research question is missing");
  assert.equal(C.unchangedDefaults(p).length, 8);

  // an empty (migrated) draft gets them on request, only in the lists asked for, without duplicates
  const q = C.emptyProtocol();
  q.include.push({ id: "IC1", text: "Uses a SPAD sensor" });
  q.seq.IC = 1;
  assert.equal(C.addDefaultCriteria(q, ["exclude"]), 4);
  assert.deepEqual(q.include.map((x) => x.text), ["Uses a SPAD sensor"], "own inclusion list untouched");
  assert.equal(C.addDefaultCriteria(q, ["exclude"]), 0, "no duplicates on a second call");
  assert.equal(C.addDefaultCriteria(q, ["include"]), 4);
  assert.deepEqual(q.include.map((x) => x.id), ["IC1", "IC2", "IC3", "IC4", "IC5"]);

  // rewording a default takes it off the reminder list
  p.include[1].text = "Primary study with robot experiments";
  assert.deepEqual(C.unchangedDefaults(p).includes("IC2"), false);
});

test("guidance links: every review type, every step", () => {
  for (const [key, link] of Object.entries(C.GUIDE_LINKS)) {
    assert.match(link.url, /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//, key);
    assert.ok(link.title && link.sub, key);
  }
  for (const type of Object.keys(C.REVIEW_TYPES)) {
    assert.ok(C.TYPE_LINKS[type].length, type);
    for (const k of C.TYPE_LINKS[type]) assert.ok(C.GUIDE_LINKS[k], `${type} -> ${k}`);
    const config = { protocol: { reviewType: type } };
    for (const step of ["protocol", "sources", "dedup", "ta", "ft", "extract", "report"]) {
      const g = C.stepGuidance(config, step);
      assert.ok(g && g.note && g.links.length, `${type}/${step}`);
      for (const k of g.links) assert.ok(C.GUIDE_LINKS[k], `${type}/${step} -> ${k}`);
    }
  }
  for (const [id, fw] of Object.entries(C.FRAMEWORKS)) if (fw.ref) assert.ok(C.GUIDE_LINKS[fw.ref], id);
  // PRISMA-ScR's published checklist has 22 items; no note may cite a higher one
  for (const g of Object.values(C.GUIDANCE.scoping)) {
    for (const m of g.note.matchAll(/items? (\d+)(?:[–-](\d+))?/g)) assert.ok(Number(m[2] || m[1]) <= 22, g.note);
  }
});

test("labels: tags, edits, sync, summary, CSV", () => {
  // parsing: several rq= and label= tags; invalid RQ IDs ignored
  const d = C.parseDecision([P("sr", "rq=RQ2"), P("sr", "rq=RQ1"), P("sr", "rq=RQ2"), P("sr", "rq=foo"),
    P("sr", "label=Indoor  navigation"), P("sr", "label=Datasets")], "sr");
  assert.deepEqual(d.rqs, ["RQ2", "RQ1"]);
  assert.deepEqual(d.labels, ["Indoor navigation", "Datasets"]);
  assert.deepEqual(d.conflicts, [], "several values are not a conflict");

  // edits: add one, remove one, set the whole list
  const tags = [P("sr", "rq=RQ1"), P("sr", "label=Datasets"), P("sr", "ta=include")];
  assert.deepEqual(C.tagEdits(tags, "sr", "rq+", "RQ2"), { remove: [], add: [P("sr", "rq=RQ2")] });
  assert.deepEqual(C.tagEdits(tags, "sr", "rq+", "RQ1"), { remove: [], add: [] }, "already there");
  assert.deepEqual(C.tagEdits(tags, "sr", "label-", "Datasets"), { remove: [P("sr", "label=Datasets")], add: [] });
  assert.deepEqual(C.tagEdits(tags, "sr", "label+", "  Field   trials "), { remove: [], add: [P("sr", "label=Field trials")] });
  assert.deepEqual(C.tagEdits(tags, "sr", "rq", ["RQ3"]), { remove: [P("sr", "rq=RQ1")], add: [P("sr", "rq=RQ3")] });
  assert.deepEqual(C.tagEdits(tags, "sr", "label", []), { remove: [P("sr", "label=Datasets")], add: [] });
  assert.throws(() => C.tagEdits(tags, "sr", "rq+", "Q1"), /Invalid research question/);
  // labels match regardless of letter case
  assert.deepEqual(C.tagEdits(tags, "sr", "label+", "datasets"), { remove: [], add: [] });
  assert.deepEqual(C.tagEdits(tags, "sr", "label-", "DATASETS"), { remove: [P("sr", "label=Datasets")], add: [] });

  // config: labels cleaned and de-duplicated; labels used on items are added
  const config = C.normalizeConfig({
    code: "sr", name: "x", labels: [" Datasets ", "datasets", "", "Indoor navigation"],
    protocol: { rqs: [{ id: "RQ1", text: "Which sensors?" }, { id: "RQ2", text: "How evaluated?" }], include: [{ id: "IC1", text: "a" }], exclude: [{ id: "EC1", text: "b" }], registeredAt: "2026-12-17T00:00:00Z" },
  });
  assert.deepEqual(config.labels, ["Datasets", "Indoor navigation"]);
  const recs = [
    rec(1, ["Scopus"], [P("sr", "ta=include"), P("sr", "ft=include"), P("sr", "rq=RQ1"), P("sr", "label=Datasets")]),
    rec(2, ["Scopus"], [P("sr", "ta=include"), P("sr", "ft=include"), P("sr", "label=Outdoor")]),
    rec(3, ["Scopus"], [P("sr", "ta=include"), P("sr", "rq=RQ1"), P("sr", "rq=RQ9")]),
    rec(4, ["Scopus"], [P("sr", "dup"), P("sr", "rq=RQ2")]),
  ];
  config.sources.Scopus = { type: "database", reported: null, date: "", query: "" };
  assert.equal(C.syncLabels(config, recs), true);
  assert.deepEqual(config.labels, ["Datasets", "Indoor navigation", "Outdoor"]);
  assert.equal(C.syncLabels(config, recs), false);

  // summary: included = full-text include; removed records are left out
  const sum = C.labelSummary(recs, config);
  assert.equal(sum.included, 2);
  assert.deepEqual(sum.rqs.map((x) => [x.id, x.all, x.included]), [["RQ1", 2, 1], ["RQ2", 0, 0]]);
  assert.deepEqual(sum.labels.map((x) => [x.name, x.all, x.included]), [["Datasets", 1, 1], ["Indoor navigation", 0, 0], ["Outdoor", 1, 1]]);
  assert.equal(sum.includedWithoutRQ, 1, "record 2 is included but answers no research question");
  assert.deepEqual(sum.unknownRQs, ["RQ9"]);
  assert.deepEqual(C.computeFlow(recs, config).labels, sum, "the flow carries the summary");
  assert.match(C.renderReviewNote(config, C.computeFlow(recs, config)), /Answering no research question: 1 of 2/);
  assert.match(C.protocolMarkdown(config), /## Labels \(not part of the registered protocol\)\n\n- Datasets/);

  // CSV carries both
  const csv = C.decisionsCSV(recs.slice(0, 1), config).split("\r\n");
  assert.ok(csv[0].endsWith(",research_questions,labels"));
  assert.ok(csv[1].endsWith(",RQ1,Datasets"), csv[1]);
});

test("merges: Zotero-merged copies stay counted as duplicates", () => {
  const base = { code: "sr", name: "x", protocol: { rqs: [{ id: "RQ1", text: "q" }], include: [{ id: "IC1", text: "a" }], exclude: [{ id: "EC1", text: "b" }], registeredAt: "2026-12-17T00:00:00Z" } };
  const withRepl = (r, keys, extra = {}) => Object.assign(r, { replaces: keys }, extra);

  // single source ("whole collection is one search"): A replaced X (seen in the trash, in scope),
  // Y (already purged: uncounted) and Z (merged in from outside the review: ignored)
  const single = C.normalizeConfig({ ...base, sourceMode: "single", singleSource: "Scopus", collectionKey: "ROOT" });
  const recs = [withRepl(rec(1, ["Scopus"], [P("sr", "ta=include")]), ["X", "Y", "Z"]), rec(2, ["Scopus"], [])];
  const resolved = { X: { inScope: true, colls: [], catalog: "Scopus", tags: [] }, Z: { inScope: false } };
  assert.equal(C.syncMerged(single, recs, resolved), true);
  assert.deepEqual(single.merged, { K1: [{ key: "X", colls: [], catalog: "Scopus", src: [] }, { key: "Z", outside: true }] });
  assert.deepEqual(recs[0].uncountedMerges, ["Y"]);
  let f = C.computeFlow(recs, single);
  assert.equal(f.main.identified, 3, "A, X and B");
  assert.equal(f.main.duplicates, 1);
  assert.equal(f.main.mergedCopies, 1);
  assert.equal(f.main.uncountedMerges, 1);
  assert.ok(f.warnings.some((w) => /1 merge\(s\) done in Zotero are not counted/.test(w)), f.warnings);

  // the trash is emptied: X stays counted from the saved list; the user counts Y too
  const again = [withRepl(rec(1, ["Scopus"], [P("sr", "ta=include")]), ["X", "Y", "Z"]), rec(2, ["Scopus"], [])];
  assert.equal(C.syncMerged(single, again, {}), false);
  assert.equal(C.countUncountedMerges(single, again), 1);
  C.syncMerged(single, again, {});
  f = C.computeFlow(again, single);
  assert.equal(f.main.identified, 4);
  assert.equal(f.main.duplicates, 2);
  assert.equal(f.main.databases[0].n, 4, "all under Scopus");

  // subcollections: a cross-database merge is counted once, a same-database merge adds a record
  const sub = C.normalizeConfig({ ...base, sourceMode: "subcollection", collectionKey: "ROOT",
    sources: { PubMed: { type: "database" }, Scopus: { type: "database" } } });
  const a = withRepl(rec(10, ["PubMed", "Scopus"], []), ["B"]); // B came from Scopus
  const c = withRepl(rec(11, ["PubMed"], []), ["D"]); // D came from PubMed too
  const e = withRepl(rec(12, ["PubMed", "Scopus"], []), ["F", "G"]); // F Scopus, G PubMed
  C.syncMerged(sub, [a, c, e], {
    B: { inScope: true, colls: ["Scopus"] }, D: { inScope: true, colls: ["PubMed"] },
    F: { inScope: true, colls: ["Scopus"] }, G: { inScope: true, colls: ["PubMed"] },
  });
  assert.deepEqual(C.originsOf(a, sub), ["PubMed", "Scopus"]);
  assert.deepEqual(C.originsOf(c, sub), ["PubMed", "PubMed"]);
  assert.deepEqual(C.originsOf(e, sub).sort(), ["PubMed", "PubMed", "Scopus"]);
  f = C.computeFlow([a, c, e], sub);
  assert.equal(f.main.identified, 7);
  assert.equal(f.main.duplicates, 4);
  // e's own database is unknowable after the merge (both of its subcollections are explained by a
  // copy); totals are exact, the split between databases for such a record is a best guess
  assert.deepEqual(f.main.databases.map((x) => [x.name, x.n]), [["PubMed", 5], ["Scopus", 2]]);

  // merging from the plugin notes the copies first, including ones merged into them before
  const cfg = C.normalizeConfig({ ...base, sourceMode: "libraryCatalog", merged: { K21: [{ key: "OLD", catalog: "Embase" }] } });
  const keep = Object.assign(rec(20, ["PubMed"], []), { memberships: [], catalog: "PubMed" });
  const other = Object.assign(rec(21, ["Scopus"], [P("sr", "dup")]), { memberships: [], catalog: "Scopus" });
  C.recordMerge(cfg, keep, [other]);
  assert.deepEqual(cfg.merged.K20, [
    { key: "K21", colls: [], catalog: "Scopus", src: [] },
    { key: "OLD", colls: [], catalog: "Embase", src: [] },
  ]);
  const merged = withRepl(rec(20, ["PubMed"], [P("sr", "dup")]), ["K21", "OLD"]);
  C.syncMerged(cfg, [merged], {});
  assert.deepEqual(Object.keys(cfg.merged), ["K20"], "the merged-away record's own list is folded into the kept one");
  assert.deepEqual(C.originsOf(merged, cfg), ["PubMed", "Scopus", "Embase"]);
  f = C.computeFlow([merged], cfg);
  assert.ok(f.warnings.some((w) => /still carry the duplicate tag/.test(w)), "a merged record that inherited a dup tag is flagged");

  // a merge undone in Zotero: the copy is back as its own record and is not counted twice
  const back = [withRepl(rec(1, ["Scopus"], []), ["X"]), Object.assign(rec(99, ["Scopus"], []), { key: "X" })];
  C.syncMerged(single, back, {});
  assert.deepEqual(back[0].mergedFrom, []);
  assert.equal(C.computeFlow(back, single).main.identified, 2);

  // the saved list survives the note round-trip
  assert.deepEqual(C.normalizeConfig(JSON.parse(JSON.stringify(cfg))).merged, cfg.merged);
});

test("dedup: Zotero's sets join the plugin's matching; 'not duplicates' is remembered", () => {
  const r = [
    Object.assign(rec(1, ["S"], []), { title: "Single photon lidar for robots", year: 2020 }),
    Object.assign(rec(2, ["S"], []), { title: "Single-photon LiDAR for robots", year: 2021 }),
    Object.assign(rec(3, ["S"], []), { title: "Completely different wording here", year: 2020, doi: "10.1/x" }),
    Object.assign(rec(4, ["S"], []), { title: "Something else entirely in this title", year: 2020, doi: "10.1/x" }),
  ];
  let g = C.findDuplicateGroups(r, { zoteroSets: [[1, 2], [7, 8]] });
  assert.deepEqual(g.map((x) => [x.ids.slice().sort(), x.reasons]), [[[1, 2], ["Zotero", "title+year"]], [[3, 4], ["DOI"]]]);
  g = C.findDuplicateGroups(r, { zoteroSets: [[1, 2]], notDuplicates: [["K1", "K2", "K9"]] });
  assert.deepEqual(g.map((x) => x.ids.slice().sort()), [[3, 4]], "a group whose members were all marked not duplicates is hidden");
});

test("extraction: form, values, progress, CSV, markdown", () => {
  const config = protoConfig({ sources: { PubMed: { type: "database" }, Scopus: { type: "database" } } });
  const ex = config.extraction;
  assert.deepEqual(ex, { fields: [], values: {}, done: {}, seq: 0 }, "new reviews start with an empty form");

  // fields get stable IDs; a deleted ID is not reused
  const f1 = C.addField(ex, "one", "  Sensor   type ");
  const f2 = C.addField(ex, "number", "Sample size");
  const f3 = C.addField(ex, "many", "Environments");
  assert.deepEqual([f1.id, f2.id, f3.id], ["D1", "D2", "D3"]);
  assert.equal(f1.name, "Sensor type");
  f1.options = ["SPAD array", "Single-pixel SPAD"];
  f3.options = ["Indoor", "Outdoor", "Underground"];
  const f4 = C.addField(ex, "yesno", "Real robot");
  const f5 = C.addField(ex, "date", "Data collected");

  // parsing per type
  assert.deepEqual(C.parseFieldValue(f2, " 12 "), { value: 12 });
  assert.deepEqual(C.parseFieldValue(f2, "3,5"), { value: 3.5 }, "decimal comma");
  assert.ok(C.parseFieldValue(f2, "twelve").error);
  assert.deepEqual(C.parseFieldValue(f2, ""), { value: null }, "empty clears");
  assert.deepEqual(C.parseFieldValue(f5, "2024-05"), { value: "2024-05" });
  assert.ok(C.parseFieldValue(f5, "2024-02-30").error, "no February 30");
  assert.ok(C.parseFieldValue(f5, "05/17/2024").error);
  assert.deepEqual(C.parseFieldValue(f3, ["Indoor", " indoor", "Outdoor"]), { value: ["Indoor", "Outdoor"] }, "duplicates dropped");
  assert.deepEqual(C.parseFieldValue(f3, []), { value: null });
  assert.deepEqual(C.parseFieldValue(f4, false), { value: false }, "no is a value");
  assert.deepEqual(C.parseFieldValue(f4, "yes"), { value: null }, "only true/false");

  const recs = [
    rec(1, ["PubMed"], [P("sr", "ta=include"), P("sr", "ft=include")]),
    rec(2, ["PubMed", "Scopus"], [P("sr", "ta=include"), P("sr", "ft=include")]),
    rec(3, ["Scopus"], [P("sr", "ta=include"), P("sr", "ft=include")]),
    rec(4, ["Scopus"], [P("sr", "ta=include"), P("sr", "ft=exclude"), P("sr", "ft-reason=EC1")]),
    rec(5, ["Scopus"], [P("sr", "dup"), P("sr", "ta=include"), P("sr", "ft=include")]),
  ];
  recs[2].year = 2023;
  recs[1].year = null;
  ex.values.K1 = { D1: "SPAD array", D2: 40, D3: ["Indoor", "Outdoor"], D4: true, D5: "2024-05" };
  ex.values.K2 = { D1: "SPAD array", D3: ["Indoor", "Caves"], D4: false };
  ex.done.K1 = "2026-12-17T10:00:00.000Z";
  assert.deepEqual(C.extractionRows(config, recs).map((r) => r.id), [1, 2, 3], "full-text includes only; removed records left out");
  assert.deepEqual(C.extractionProgress(config, recs), { total: 3, done: 1, started: 1, todo: 1 });
  assert.equal(C.filledFields(config, "K2"), 3);
  assert.deepEqual(C.strayOptions(f3, ex.values.K2.D3), ["Caves"], "answer not among the options");
  assert.deepEqual(C.computeFlow(recs, config).extraction, { total: 3, done: 1, started: 1, todo: 1 });
  assert.match(C.renderReviewNote(config, C.computeFlow(recs, config)), /5 fields · 1 of 3 included reports done, 1 started/);

  // survives a save/load round trip; junk is dropped
  const back = C.normalizeConfig(JSON.parse(JSON.stringify(Object.assign({}, config, {
    extraction: Object.assign({}, ex, { fields: [...ex.fields, { id: "X1", name: "bad", type: "text" }, { id: "D9", name: "bad", type: "color" }], values: Object.assign({}, ex.values, { K9: { D1: { nested: 1 } } }) }),
  }))));
  assert.deepEqual(back.extraction.fields.map((f) => f.id), ["D1", "D2", "D3", "D4", "D5"]);
  assert.deepEqual(back.extraction.values.K1, ex.values.K1);
  assert.equal(back.extraction.values.K9, undefined);
  assert.equal(back.extraction.seq, 5);

  // CSV: one row per included report, one column per field
  const csv = C.extractionCSV(C.extractionRows(config, recs), config).split("\r\n");
  assert.equal(csv[0], "zotero_key,study_id,title,authors,year,venue,doi,sources,extraction_done,Sensor type (D1),Sample size (D2),Environments (D3),Real robot (D4),Data collected (D5)");
  assert.equal(csv[1], "K1,,T1,,2020,,,PubMed,yes,SPAD array,40,Indoor; Outdoor,Yes,2024-05");
  assert.equal(csv[2], "K2,,T2,,,,,PubMed; Scopus,no,SPAD array,,Indoor; Caves,No,");

  // deleting a field deletes its values; the next field does not reuse its ID
  assert.equal(C.removeField(ex, "D5"), 1);
  assert.equal(ex.values.K1.D5, undefined);
  assert.equal(C.addField(ex, "text", "Notes").id, "D6");
  assert.match(C.protocolMarkdown(config), /## Data extraction form \(not part of the registered protocol\)\n\n- \*\*D1\*\* Sensor type: pick one \(SPAD array \/ Single-pixel SPAD\)/);
});

test("analysis: per year, per source, answers per field", () => {
  const config = protoConfig({ sources: { PubMed: { type: "database" }, Scopus: { type: "database" } } });
  const recs = [
    rec(1, ["PubMed"], [P("sr", "ta=include"), P("sr", "ft=include")]),
    rec(2, ["PubMed", "Scopus"], [P("sr", "ta=include"), P("sr", "ft=include")]),
    rec(3, ["Scopus"], [P("sr", "ta=include"), P("sr", "ft=include")]),
    rec(4, ["Scopus"], [P("sr", "ta=exclude"), P("sr", "ta-reason=EC1")]),
  ];
  recs[0].year = 2019;
  recs[1].year = 2022;
  recs[2].year = null;
  const py = C.includedPerYear(config, recs);
  assert.deepEqual(py.bars, [{ label: "2019", n: 1 }, { label: "2020", n: 0 }, { label: "2021", n: 0 }, { label: "2022", n: 1 }], "empty years kept on the time axis");
  assert.equal(py.none, 1);

  const flow = C.computeFlow(recs, config);
  assert.deepEqual(C.includedPerSource(config, recs, flow), [
    { name: "Scopus", identified: 3, included: 2 },
    { name: "PubMed", identified: 2, included: 2 },
  ]);

  const ex = config.extraction;
  const f = C.addField(ex, "many", "Environments");
  f.options = ["Indoor", "Outdoor", "Underground"];
  const yn = C.addField(ex, "yesno", "Real robot");
  ex.values.K1 = { D1: ["Outdoor"], D2: false };
  ex.values.K2 = { D1: ["Outdoor", "Indoor", "Caves"], D2: false };
  ex.values.K4 = { D1: ["Underground"] };
  assert.deepEqual(C.fieldDistribution(f, config, recs), {
    bars: [{ label: "Outdoor", n: 2 }, { label: "Indoor", n: 1 }, { label: "Underground", n: 0 }],
    total: 3, filled: 2, stray: 1,
  }, "largest first, excluded record 4 ignored, Caves not among the options");
  assert.deepEqual(C.fieldDistribution(yn, config, recs).bars, [{ label: "Yes", n: 0 }, { label: "No", n: 2 }], "yes before no");
});

test("charts: SVG marks, labels, escaping", () => {
  assert.deepEqual(K.ticks(7), [0, 2, 4, 6, 8]);
  assert.deepEqual(K.ticks(1), [0, 1]);
  assert.deepEqual(K.ticks(40), [0, 10, 20, 30, 40]);
  const count = (svg, re) => (svg.match(re) || []).length;

  const cols = K.columnChart([{ label: "2019", n: 2 }, { label: "2020", n: 0 }, { label: "2021", n: 5 }], { width: 400 });
  assert.equal(count(cols, /class="mark"/g), 2, "a zero draws no column");
  assert.equal(count(cols, /class="hit"/g), 3, "every column has a hover target, zeros too");
  assert.match(cols, /data-tip="2021: 5 reports"/);
  assert.match(cols, /data-tip="2020: 0 reports"/);
  const many = K.columnChart(Array.from({ length: 30 }, (_, i) => ({ label: String(1990 + i), n: i % 4 })), { width: 600 });
  assert.match(many, /stroke="#e2e5ea"/, "a value axis with gridlines when the caps are not labelled");

  const bars = K.barChart([{ label: "Outdoor <field>", n: 2 }, { label: "Indoor", n: 1 }, { label: "Caves", n: 0 }], { width: 400, of: 3 });
  assert.equal(count(bars, /class="mark"/g), 2);
  assert.match(bars, /Outdoor &lt;field&gt;/, "labels are escaped");
  assert.match(bars, /data-tip="Indoor: 1 report \(33% of 3 answered\)"/);
  assert.ok(!/<field>/.test(bars));

  const meters = K.meterList([{ name: "Scopus", value: 2, total: 18 }, { name: "PubMed", value: 0, total: 5 }], { width: 400 });
  assert.equal(count(meters, /class="mark"/g), 1, "nothing included: track only");
  assert.match(meters, /data-tip="Scopus: 2 included of 18 identified \(11%\)"/);
  assert.equal(K.fitText("A very long answer label indeed", 12, 60).endsWith("…"), true);
});


test("protocol: question frameworks are normalised, switched, diffed and reported", () => {
  const config = C.normalizeConfig(C.defaultConfig({ name: "SPAD review", code: "spad", collectionKey: "ABCD1234" }));
  assert.equal(config.protocol.framework, "pico", "a systematic review starts with PICO");
  assert.deepEqual(config.protocol.elements, { population: "", intervention: "", comparison: "", outcome: "" }, "empty by default");
  const before = JSON.parse(JSON.stringify(config.protocol));
  config.protocol.elements.population = "Mobile robots in low light";
  config.protocol.elements.outcome = "Depth error";
  const p2 = C.normalizeProtocol(JSON.parse(JSON.stringify(config.protocol)));
  assert.equal(p2.elements.population, "Mobile robots in low light", "kept through a save");
  assert.deepEqual(C.protocolDiff(before, config.protocol), ["PICO P (Population / problem) added", "PICO O (Outcomes) added"]);
  const after = JSON.parse(JSON.stringify(config.protocol));
  after.elements.outcome = "";
  after.elements.population = "Ground robots";
  assert.deepEqual(C.protocolDiff(config.protocol, after), ["PICO P (Population / problem) changed", "PICO O (Outcomes) removed"]);
  assert.match(C.protocolMarkdown(config), /## Question \(PICO\)\n\n- \*\*P\*\* \(Population \/ problem\): Mobile robots in low light\n- \*\*O\*\* \(Outcomes\): Depth error/);
  assert.match(C.renderReviewNote(config, null), /<h3>PICO<\/h3><ul><li><b>P<\/b> \(Population \/ problem\) Mobile robots in low light<\/li>/);

  // the stored note keeps pico { p, i, c, o } for copies of the plugin older than 1.2.0
  const stored = JSON.parse(C.unescapeHTML(C.renderReviewNote(config, null).match(/<pre>PRISMA-REVIEW-CONFIG v1 (.*)<\/pre>/s)[1]));
  assert.deepEqual(stored.protocol.pico, { p: "Mobile robots in low light", i: "", c: "", o: "Depth error" });

  // 1.1.0 and earlier: pico only, read as a systematic review with PICO
  const old = C.normalizeProtocol({ pico: { p: "robots", i: 3, c: "", o: "err" } });
  assert.equal(old.reviewType, "systematic");
  assert.equal(old.framework, "pico");
  assert.deepEqual(old.elements, { population: "robots", intervention: "", comparison: "", outcome: "err" }, "junk dropped");
  assert.deepEqual(C.normalizeProtocol({}).elements, { population: "", intervention: "", comparison: "", outcome: "" }, "a protocol from 1.0 gets an empty PICO");
  assert.equal(C.normalizeProtocol({ reviewType: "bogus", framework: "bogus" }).reviewType, "systematic");

  // switching keeps the shared elements and drops the rest
  const p = C.normalizeProtocol(JSON.parse(JSON.stringify(config.protocol)));
  assert.deepEqual(C.setFramework(p, "picoc"), [], "PICO -> PICOC loses nothing");
  assert.deepEqual(Object.keys(p.elements), ["population", "intervention", "comparison", "outcome", "context"]);
  assert.equal(p.elements.population, "Mobile robots in low light");
  assert.deepEqual(C.setFramework(p, "pcc"), ["Outcomes"], "PCC has no outcome");
  assert.deepEqual(Object.keys(p.elements), ["population", "concept", "context"]);
  assert.equal(p.elements.population, "Mobile robots in low light");
  assert.deepEqual(p.pico, { p: "Mobile robots in low light", i: "", c: "", o: "" });
  assert.throws(() => C.setFramework(p, "nope"), /Unknown question framework/);
  const q = JSON.parse(JSON.stringify(p));
  p.elements.concept = "Single-photon depth sensing";
  assert.deepEqual(C.protocolDiff(q, p), ["PCC C (Concept) added"]);
  const r = JSON.parse(JSON.stringify(p));
  C.setFramework(r, "spider");
  assert.deepEqual(C.protocolDiff(p, r), [
    "Question framework changed from PCC to SPIDER",
    "SPIDER P (Population / participants) removed", "SPIDER C (Concept) removed",
  ]);

  // every framework: unique element keys, known elements, a letter each
  for (const [id, fw] of Object.entries(C.FRAMEWORKS)) {
    const fields = C.frameworkFields(id);
    assert.equal(new Set(fields.map((f) => f.key)).size, fields.length, id);
    for (const f of fields) assert.ok(f.letter && f.label && f.ph, `${id}.${f.key}`);
    assert.equal(fw.elements.map((e) => e[1]).join(""), { none: "", pico: "PICO", picos: "PICOS", picoc: "PICOC", pcc: "PCC", spider: "SPIDER", peo: "PEO", spice: "SPICE" }[id], id);
  }
});

test("review types: defaults, lock, type change before registration", () => {
  const make = (type) => C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "K", reviewType: type }));
  const sys = make("systematic");
  assert.equal(C.reviewTypeId(sys), "systematic");
  assert.equal(C.reviewTypeId(C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "K" }))), "systematic", "the default");
  assert.equal(sys.extraction.fields.length, 0);
  const sc = make("scoping");
  assert.equal(sc.protocol.framework, "pcc");
  assert.deepEqual(sc.protocol.include.map((x) => x.text), C.DEFAULT_CRITERIA_BY_TYPE.scoping.include);
  assert.deepEqual(sc.extraction.fields.map((f) => [f.id, f.type, f.name]), [
    ["D1", "one", "Type of evidence source"], ["D2", "text", "Country or setting"], ["D3", "text", "Key findings related to the review questions"]]);
  const mp = make("mapping");
  assert.equal(mp.protocol.framework, "picoc");
  assert.deepEqual(mp.extraction.fields.map((f) => f.options.length), [6, 5], "research type and contribution facets");
  assert.deepEqual(mp.protocol.exclude.map((x) => x.id), ["EC1", "EC2", "EC3", "EC4"]);
  const nr = make("narrative");
  assert.equal(nr.protocol.framework, "none");
  assert.deepEqual(nr.protocol.elements, {});
  for (const t of ["systematic", "scoping", "mapping", "narrative"]) {
    const c = make(t);
    assert.equal(C.unchangedDefaults(c.protocol).length, c.protocol.include.length + c.protocol.exclude.length, `${t}: all default wording`);
  }

  // screening lock: registered protocol for every type but the narrative review
  for (const c of [sys, sc, mp, nr]) c.protocol.rqs = [{ id: "RQ1", text: "Which methods…?" }];
  assert.equal(C.screeningOpen(sys), false);
  assert.equal(C.screeningOpen(sc), false);
  assert.equal(C.screeningOpen(mp), false);
  assert.equal(C.screeningOpen(nr), true, "narrative: open once the protocol has questions and criteria");
  nr.protocol.exclude = [];
  assert.equal(C.screeningOpen(nr), false, "narrative: no exclusion criterion, still locked");
  assert.match(C.computeFlow([], nr).warnings.join(" "), /needs at least one research question/);
  sys.protocol.registeredAt = "2026-12-21T10:00:00Z";
  assert.equal(C.screeningOpen(sys), true);
  assert.doesNotMatch(C.computeFlow([], sys).warnings.join(" "), /not registered/);
  assert.match(C.computeFlow([], sc).warnings.join(" "), /not registered yet/);

  // type change: untouched defaults follow the type; edited ones stay
  const a = make("systematic");
  assert.deepEqual(C.applyReviewType(a, "scoping"), ["criteria", "framework", "form"]);
  assert.equal(a.protocol.reviewType, "scoping");
  assert.equal(a.protocol.framework, "pcc");
  assert.deepEqual(a.protocol.include.map((x) => x.text), C.DEFAULT_CRITERIA_BY_TYPE.scoping.include);
  assert.deepEqual(a.protocol.include.map((x) => x.id), ["IC1", "IC2", "IC3"]);
  assert.equal(a.extraction.fields[0].name, "Type of evidence source");
  assert.deepEqual(C.applyReviewType(a, "scoping"), [], "same type: nothing to do");
  const b = make("systematic");
  b.protocol.include[0].text = "Ground robots only";
  b.protocol.elements.population = "Ground robots";
  assert.deepEqual(C.applyReviewType(b, "mapping"), ["form"], "edited criteria and a filled framework are kept; the empty form gets the facets");
  assert.equal(b.protocol.framework, "pico");
  assert.equal(b.protocol.include[0].text, "Ground robots only");
  assert.equal(b.extraction.fields[0].name, "Research type");
  const d = make("systematic");
  assert.deepEqual(C.applyReviewType(d, "narrative", ["EC2"]), ["framework"], "a cited default criterion is never replaced");
  const e = make("mapping");
  e.extraction.values.K1 = { D1: "Evaluation research" };
  assert.deepEqual(C.applyReviewType(e, "systematic"), ["criteria", "framework"], "a form with values is kept");
  assert.equal(e.extraction.fields.length, 2);
  assert.throws(() => C.applyReviewType(e, "umbrella"), /Unknown review type/);

  // amendments record a type change
  const f = make("systematic");
  const before = JSON.parse(JSON.stringify(f.protocol));
  f.protocol.reviewType = "scoping";
  assert.deepEqual(C.protocolDiff(before, f.protocol), ["Review type changed from Systematic review to Scoping review"]);

  // the note and the exported protocol name the type and its guideline
  assert.match(C.renderReviewNote(sc, null), /Scoping review, review code <b>r<\/b>.*following PRISMA-ScR\./);
  assert.match(C.renderReviewNote(nr, null), /Not registered \(not required for this review type\)/);
  assert.match(C.protocolMarkdown(mp), /Review type: Systematic mapping study \(reported with Petersen et al\. 2015\)/);
  assert.match(C.protocolMarkdown(mp), /## Classification form \(not part of the registered protocol\)/);
});

test("protocol IDs: never reused once something cites them", () => {
  const p = C.normalizeProtocol({ include: [{ id: "IC1", text: "a" }, { id: "IC3", text: "c" }], seq: { IC: 1 } });
  assert.equal(C.nextProtocolId(p, "IC"), "IC4", "above the highest ID, even when seq lags");
  assert.equal(C.nextProtocolId(p, "IC"), "IC5");
  assert.equal(C.nextProtocolId(p, "RQ"), "RQ1");
});

test("search log: imports per database, hit counts, per-source documentation", () => {
  const config = C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "ABCD1234" }));
  assert.deepEqual(config.searches, []);
  const s1 = C.addSearch(config, { source: "Scopus", query: "TITLE-ABS-KEY(spad)", date: "2026-12-01", hits: null });
  C.addSearchFile(s1, "scopus-1.bib", 2000, "2026-12-01T10:00:00Z");
  C.addSearchFile(s1, "scopus-2.bib", 312, "2026-12-01T10:05:00Z");
  assert.equal(s1.id, "S1");
  assert.equal(s1.hits, 2312, "hits from the files add up");
  const s2 = C.addSearch(config, { source: "Web of Science", query: "TS=(spad)", date: "2026-12-02", hits: 90 });
  C.addSearchFile(s2, "wos.ris", 88);
  assert.equal(s2.hits, 90, "a reported count is not changed by the files");
  const s3 = C.addSearch(config, { source: "Scopus", query: "TITLE-ABS-KEY(spad AND robot)", date: "2026-12-10", hits: 5 });
  assert.equal(s3.id, "S3");
  assert.equal(C.addSearch(config, { source: "X", date: "yesterday" }).date, "", "a bad date is not stored");
  config.searches.pop();

  assert.deepEqual(C.sourceDoc(config, "Scopus"), {
    reported: 2317, date: "2026-12-10", searches: 2,
    query: "S1: TITLE-ABS-KEY(spad)\n\nS3: TITLE-ABS-KEY(spad AND robot)",
  }, "two searches in one database: summed, latest date, both strings");
  assert.equal(C.sourceDoc(config, "Web of Science").query, "TS=(spad)");
  config.sources.PubMed = { type: "database", reported: 7, date: "2026-11-30", query: "spad[tiab]" };
  assert.deepEqual(C.sourceDoc(config, "PubMed"), { reported: 7, date: "2026-11-30", query: "spad[tiab]", searches: 0 }, "no logged search: typed values");

  assert.equal(C.syncSearchDocs(config), true);
  assert.equal(config.sources.Scopus.reported, 2317, "the diagram reads the log");
  assert.equal(config.sources["Web of Science"].type, "database");
  assert.equal(C.syncSearchDocs(config), false, "idempotent");

  // saved and read back (the note), IDs not reused
  const back = C.normalizeConfig(JSON.parse(JSON.stringify(config)));
  assert.deepEqual(back.searches, config.searches);
  back.searches = back.searches.filter((x) => x.id !== "S3");
  assert.equal(C.addSearch(back, { source: "Scopus", query: "q", hits: 1 }).id, "S5", "IDs given out before (S3 removed, S4 popped) are not reused");
  const junk = C.normalizeSearches([{ id: "S1", source: "A", hits: -3, files: [{ name: "a.bib", imported: "x" }] }, { id: "S1", source: "B" }, { id: "Q2", source: "C" }, { id: "S5", source: "" }]);
  assert.equal(junk.length, 1);
  assert.equal(junk[0].hits, null);
  assert.deepEqual(junk[0].files, [{ name: "a.bib", imported: 0, at: "" }]);

  // a database searched with no record found still gets a row, with 0 identified
  const empty = C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "K" }));
  C.addSearchFile(C.addSearch(empty, { source: "ACM Digital Library", query: "q" }), "acm.bib", 0);
  C.syncSources(empty, []);
  assert.equal(empty.sources["ACM Digital Library"].reported, 0);
  assert.match(C.protocolMarkdown(config), /### S1 · scopus-1 · Scopus\n\n- Searched on: 2026-12-01\n- Records reported by the database: 2312\n- Files imported: scopus-1.bib \(2000\), scopus-2.bib \(312\)/);
  assert.match(C.renderReviewNote(config, null), /<h3>Searches<\/h3><ul><li><b>S1<\/b> scopus-1 · Scopus, 2026-12-01: 2312 records — <code>TITLE-ABS-KEY\(spad\)<\/code>/);
});

test("search log: a search typed in Sources is kept when the first file of that database is imported", () => {
  const config = C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "K" }));
  config.sources.Scopus = { type: "database", reported: 40, date: "2026-11-20", query: "TITLE-ABS-KEY(spad)" };
  const s = C.addSearch(config, { source: "Scopus", query: "TITLE-ABS-KEY(spad AND robot)", date: "2026-12-05", hits: null });
  C.addSearchFile(s, "extra.bib", 3);
  assert.deepEqual(config.searches.map((x) => [x.id, x.query, x.hits, x.files.length]),
    [["S1", "TITLE-ABS-KEY(spad)", 40, 0], ["S2", "TITLE-ABS-KEY(spad AND robot)", 3, 1]]);
  C.syncSearchDocs(config);
  assert.equal(config.sources.Scopus.reported, 43);
  assert.equal(config.sources.Scopus.date, "2026-12-05");
  const t = C.addSearch(config, { source: "Scopus", query: "q3", hits: 1 });
  assert.equal(t.id, "S3", "only once");
  const bare = C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "K" }));
  bare.sources.PubMed = { type: "database", reported: null, date: "", query: "" };
  assert.equal(C.addSearch(bare, { source: "PubMed", query: "x" }).id, "S1", "nothing typed: no extra entry");
});

test("search log: each search has a name (the file's by default) and free-text notes", () => {
  assert.equal(C.searchNameFromFile("scopus_spad_2026-12.bib"), "scopus_spad_2026-12", "the extension goes");
  assert.equal(C.searchNameFromFile("/home/x/WoS export.txt"), "WoS export", "and the folder");
  assert.equal(C.searchNameFromFile("savedrecs"), "savedrecs", "no extension: kept as is");
  assert.equal(C.searchNameFromFile("archive.tar.gz"), "archive.tar");

  const config = C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "K" }));
  const notes = "The website reported 940 results.\r\nWe removed 100 conference abstracts, then exported 840.\n\n  ";
  const s1 = C.addSearch(config, { source: "Scopus", query: "TITLE-ABS-KEY(spad)", date: "2026-12-01", hits: 940, name: "  Scopus   main search ", notes });
  C.addSearchFile(s1, "scopus.bib", 840);
  assert.equal(s1.name, "Scopus main search", "a typed name is kept, spaces tidied");
  assert.equal(s1.notes, "The website reported 940 results.\nWe removed 100 conference abstracts, then exported 840.", "line breaks kept, ends trimmed");
  assert.equal(C.searchName(s1), "Scopus main search");
  const s2 = C.addSearch(config, { source: "Web of Science", query: "TS=(spad)" });
  C.addSearchFile(s2, "savedrecs.txt", 3);
  assert.equal(s2.name, "", "no name given");
  assert.equal(C.searchName(s2), "savedrecs", "shown as the first file's name");
  assert.equal(C.searchName(C.addSearch(config, { source: "PubMed", query: "q" })), "", "no name and no file: the caller shows the ID");
  config.searches.pop();

  // saved and read back; entries written before names existed
  const back = C.normalizeConfig(JSON.parse(JSON.stringify(config)));
  assert.deepEqual(back.searches.map((x) => [x.name, x.notes]), config.searches.map((x) => [x.name, x.notes]));
  const old = C.normalizeSearches([{ id: "S1", source: "Scopus", query: "q", files: [{ name: "export.ris", imported: 2 }] }]);
  assert.equal(old[0].name, "");
  assert.equal(old[0].notes, "");
  assert.equal(C.searchName(old[0]), "export");
  const bad = C.normalizeSearches([{ id: "S1", source: "A", name: 7, notes: { x: 1 } }]);
  assert.deepEqual([bad[0].name, bad[0].notes], ["", ""], "non-text name and notes are dropped");

  // where the notes go: review note, protocol export
  const html = C.renderReviewNote(config, null);
  assert.match(html, /<li><b>S1<\/b> Scopus main search · Scopus, 2026-12-01: 940 records — <code>TITLE-ABS-KEY\(spad\)<\/code><br><i>Notes:<\/i> The website reported 940 results\.<br>We removed 100/);
  assert.match(html, /<li><b>S2<\/b> savedrecs · Web of Science/);
  const md = C.protocolMarkdown(config);
  assert.match(md, /### S1 · Scopus main search · Scopus\n/);
  assert.match(md, /```\nTITLE-ABS-KEY\(spad\)\n```\n\nNotes:\n\nThe website reported 940 results\.\nWe removed 100 conference abstracts, then exported 840\.\n/);
  assert.doesNotMatch(md.split("### S2")[1], /Notes:/, "no notes: no Notes line");

  // a source typed in Sources (no file imported) has notes of its own
  const typed = C.normalizeConfig(Object.assign(C.defaultConfig({ name: "R", code: "r", collectionKey: "K" }), {
    sources: { IEEE: { type: "database", reported: 53, date: "2026-11-01", query: "spad", notes: "Filters: 2015-2026, journals only.\r\n" } },
  }));
  assert.equal(typed.sources.IEEE.notes, "Filters: 2015-2026, journals only.");
  assert.match(C.renderReviewNote(typed, null), /<h3>Source notes<\/h3><ul><li><b>IEEE<\/b>: Filters: 2015-2026, journals only\.<\/li>/);
  assert.match(C.protocolMarkdown(typed), /## Source notes\n\n- \*\*IEEE\*\*: Filters: 2015-2026, journals only\.\n/);
  const s = C.addSearch(typed, { source: "IEEE", query: "spad AND robot", name: "Second run" });
  assert.equal(typed.searches[0].notes, "Filters: 2015-2026, journals only.", "the typed search, notes included, becomes S1 when IEEE's first file is imported");
  assert.equal(s.id, "S2");
  assert.doesNotMatch(C.renderReviewNote(typed, null), /Source notes/, "then the log speaks for IEEE");
  // notes alone are enough to keep the typed search
  const onlyNotes = C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "K" }));
  onlyNotes.sources.arXiv = { type: "database", reported: null, date: "", query: "", notes: "Searched by hand." };
  assert.equal(C.addSearch(onlyNotes, { source: "arXiv", query: "x" }).id, "S2");
  // the "(unassigned)" placeholder keeps notes like other typed values
  const ph = C.normalizeConfig(C.defaultConfig({ name: "R", code: "r", collectionKey: "K" }));
  ph.sources[C.UNASSIGNED] = { type: "database", reported: null, date: "", query: "", notes: "From the old export." };
  C.syncSources(ph, [{ id: 1, sources: ["Scopus"], decision: C.parseDecision([], "r") }]);
  assert.equal(ph.sources.Scopus.notes, "From the old export.", "moved to the one new source");
  assert.equal(ph.sources[C.UNASSIGNED], undefined);
});

test("import progress: records are counted from each format's record marker", () => {
  assert.equal(C.countImportRecords("TY  - JOUR\nTI  - a\nER  - \n\nTY  - JOUR\nTI  - b\nER  - \n"), 2, "RIS");
  assert.equal(C.countImportRecords("PMID- 1\nTI  - a\n\nPMID- 2\nTI  - b\n"), 2, "MEDLINE / .nbib");
  assert.equal(C.countImportRecords("FN Clarivate Analytics Web of Science\nVR 1.0\nPT J\nAU Lee, M\nER\n\nPT J\nER\nEF\n"), 2, "Web of Science plain text");
  assert.equal(C.countImportRecords("@comment{x}\n@string{a = {b}}\n@article{k1,\n  title = {A}\n}\n  @InProceedings{k2, title = {B}}\n@preamble{\"x\"}\n"), 2,
    "BibTeX: entries only, not @comment, @string or @preamble");
  assert.equal(C.countImportRecords("<xml><records><record>a</record><record>b</record><record>c</record></records></xml>"), 3, "EndNote XML");
  assert.equal(C.countImportRecords("<PubmedArticleSet><PubmedArticle>a</PubmedArticle></PubmedArticleSet>"), 1, "PubMed XML");
  assert.equal(C.countImportRecords("Title,Authors\n\"A study\",\"Lee\"\n"), null, "CSV: unknown, the import falls back to the share of the file read");
  assert.equal(C.countImportRecords(""), null);
  assert.equal(C.countImportRecords(null), null);
});

test("citation: BibTeX fields are found, dropped and an empty abstract slot added", () => {
  const z = "@article{moreau_spad-based_2020,\n\ttitle = {{SPAD}-based imaging: \\{braces\\} \\& 50\\% claims},\n\tabstract = {Line one.\nLine {two} with \"quotes\".},\n"
    + "\tauthor = {Moreau, L{\\'e}a and Okafor, Jo},\n\tmonth = mar,\n\tyear = {2020},\n\tkeywords = {lidar, prisma:st:ta=include},\n\tpages = {102--107},\n}";
  assert.deepEqual(C.bibFields(z).map((f) => f.name), ["title", "abstract", "author", "month", "year", "keywords", "pages"], "braces, escapes, line breaks and bare values");
  const dropped = C.dropBibFields(z, ["keywords", "file"]);
  assert.ok(!/keywords|prisma:/.test(dropped) && /\tyear = \{2020\},\n\tpages = \{102--107\},\n\}$/.test(dropped), "the tag line goes, the lines around it stay");
  assert.equal(C.dropBibFields(z, ["abstract"]).includes("Line two"), false, "a value over several lines goes whole");
  const slot = C.withEmptyBibField(C.dropBibFields(z, ["abstract"]), "abstract");
  assert.ok(/\tpages = \{102--107\},\n\tabstract = \{\},\n\}$/.test(slot), slot);
  assert.equal(C.withEmptyBibField(z, "abstract"), z, "an abstract already there: unchanged");
  const pasted = '@InProceedings ( k2 ,\n  title = "A " # {B} # " C",\n  year = 2021,\n  pages = "1--8"\n)';
  assert.deepEqual(C.bibFields(pasted).map((f) => f.name), ["title", "year", "pages"], "quotes, # joins, parentheses, no trailing comma");
  assert.ok(/pages = "1--8",\n  abstract = \{\},\n\)$/.test(C.withEmptyBibField(pasted, "abstract")), "a comma is added after the last field when it has none");
  assert.deepEqual(C.bibFields("not bibtex"), []);
});

test("citation: values compare without false changes", () => {
  assert.equal(C.citeSameDate("2020-03-15", "2020-03"), true, "BibTeX keeps year and month: the day is not undone");
  assert.equal(C.citeSameDate("2020-03-15", "2020"), true);
  assert.equal(C.citeSameDate("2020-03-15", "2020-04"), false);
  assert.equal(C.citeSameDate("2020", "2020-03-15"), false, "a more precise date is a change");
  assert.equal(C.citeSameDate("", "2021"), false);
  assert.equal(C.citeNorm("pages", "102–107"), C.citeNorm("pages", "102 - 107"));
  assert.equal(C.citeNorm("DOI", "https://doi.org/10.1000/ABC"), C.citeNorm("DOI", "10.1000/abc"));
  assert.equal(C.citeNorm("title", " A  title\n"), "A title");
  assert.notEqual(C.citeNorm("title", "A Title"), C.citeNorm("title", "A title"), "case is a real correction");
  assert.equal(C.setExtraLine("", "PMID", "1"), "PMID: 1");
  assert.equal(C.setExtraLine("Note: x\npmid: 2", "PMID", "3"), "Note: x\nPMID: 3");
  assert.equal(C.setExtraLine("Note: x", "PMID", "3"), "Note: x\nPMID: 3");
  const a = [{ firstName: "Léa", lastName: "Moreau", creatorType: "author" }, { name: "Ørsted", creatorType: "author" }];
  assert.equal(C.creatorsKey(a), C.creatorsKey([{ firstName: " Léa ", lastName: "Moreau", creatorType: "author" }, { lastName: "Ørsted", fieldMode: 1, creatorType: "author" }]));
  assert.notEqual(C.creatorsKey(a), C.creatorsKey(a.slice(0, 1)));
  assert.equal(C.creatorsText([...a, { firstName: "Kim", lastName: "Ng", creatorType: "editor" }]), "Moreau, Léa; Ørsted; Ng, Kim (editor)");
  assert.equal(C.creatorsText(Array.from({ length: 8 }, (_, i) => ({ lastName: `A${i}` }))), "A0; A1; A2; A3; A4; A5; +2 more");
});
