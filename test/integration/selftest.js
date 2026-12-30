/* Integration self-test for zotero-prisma. Runs once in a throwaway profile, writes result.json, quits. */
var OUT = "@OUT@";
var PLUGIN = "@PLUGIN@";
var consoleErrors = [];
var listener;

function install() {}
function uninstall() {}
function shutdown() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}

function startup() {
  listener = {
    observe(m) {
      try {
        const s = (m.message || String(m));
        if (/zotero-prisma[@/-]|\[PRISMA\]/.test(s + " " + (m.sourceName || ""))) {
          consoleErrors.push(`${m.sourceName || ""}:${m.lineNumber || ""} ${s}`.slice(0, 600));
        }
      } catch (e) {}
    },
  };
  Services.console.registerListener(listener);
  run()
    .catch((e) => write({ fatal: `${e}\n${e && e.stack}`, consoleErrors }))
    .finally(() => setTimeout(() => Services.startup.quit(Services.startup.eForceQuit), 800));
}

async function write(obj) {
  await IOUtils.writeUTF8(OUT, JSON.stringify(obj, null, 2));
}

async function waitFor(fn, ms = 20000, label = "") {
  const t = Date.now();
  while (Date.now() - t < ms) {
    let v;
    try { v = fn(); } catch (e) {}
    if (v) return v;
    await Zotero.Promise.delay(100);
  }
  throw new Error(`timeout waiting for ${label || fn}`);
}

async function run() {
  const R = { checks: [] };
  const ok = (name, cond, extra) => R.checks.push({ name, pass: !!cond, extra: cond ? undefined : extra });
  // Records each progress panel a review window shows: its title, every update, the percentage it
  // displayed after each update, and whether it was closed.
  const spyProgress = (w) => {
    const log = [];
    const orig = w.progressPanel;
    w.progressPanel = function (title, opts) {
      const p = orig(title, opts);
      const e = { title, updates: [], pct: [], closed: false };
      log.push(e);
      return {
        el: p.el,
        update(o) {
          p.update(o);
          e.updates.push(Object.assign({}, o));
          e.pct.push(p.el.querySelector(".pbar-pct").textContent);
        },
        close() {
          p.close();
          e.closed = true;
        },
      };
    };
    return log;
  };
  const progressDone = (e) => !!e && e.closed && e.pct[e.pct.length - 1] === "100%"
    && e.pct.every((x, i) => i === 0 || parseInt(x) >= parseInt(e.pct[i - 1]));
  const steps = (e) => (e ? e.updates.map((u) => u.step).filter(Boolean) : []);
  await Zotero.uiReadyPromise;
  await waitFor(() => Zotero.PrismaPipeline, 20000, "PrismaPipeline");
  ok("plugin started (Zotero.PrismaPipeline)", true);
  R.zoteroVersion = Zotero.version;

  Services.scriptloader.loadSubScript(PLUGIN + "content/core.js");
  Services.scriptloader.loadSubScript(PLUGIN + "content/adapter.js");
  const Core = PrismaCore;
  const A = createPrismaAdapter(Zotero, Core);
  const libraryID = Zotero.Libraries.userLibraryID;

  const mkColl = async (name, parentID) => {
    const c = new Zotero.Collection();
    c.libraryID = libraryID;
    c.name = name;
    if (parentID) c.parentID = parentID;
    await c.saveTx();
    return c;
  };
  const root = await mkColl("SR Test");
  const pub = await mkColl("PubMed", root.id);
  const sco = await mkColl("Scopus", root.id);
  const cit = await mkColl("Citation searching", root.id);
  const mkItem = async (title, o) => {
    const it = new Zotero.Item("journalArticle");
    it.libraryID = libraryID;
    it.setField("title", title);
    if (o.doi) it.setField("DOI", o.doi);
    it.setField("date", String(o.year || 2020));
    it.setField("abstractNote", "Exercise and depression in older adults: a randomised trial.");
    it.setCreators([{ firstName: "Ann", lastName: "Smith", creatorType: "author" }]);
    it.setCollections(o.colls.map((c) => c.id));
    await it.saveTx();
    return it;
  };
  const I = {};
  I.A = await mkItem("Merged item present in two databases", { doi: "10.1000/a", colls: [pub, sco] });
  I.B = await mkItem("Unmerged duplicate by DOI", { doi: "10.1000/b", colls: [pub] });
  I.C = await mkItem("UNMERGED DUPLICATE BY DOI", { doi: "https://doi.org/10.1000/B", colls: [sco] });
  I.D = await mkItem("Title only duplicate for the deduplication test", { year: 2020, colls: [pub] });
  I.E = await mkItem("Title-only duplicate for the deduplication test.", { year: 2021, colls: [sco] });
  I.F = await mkItem("Randomised trial of something relevant", { doi: "10.1000/f", colls: [pub] });
  I.G = await mkItem("Irrelevant paper on another topic", { doi: "10.1000/g", colls: [sco] });
  I.H = await mkItem("Paper that will not be retrieved", { doi: "10.1000/h", colls: [pub] });
  I.I = await mkItem("Paper found by citation searching", { doi: "10.1000/i", colls: [cit] });
  const stray = new Zotero.Item("note");
  stray.libraryID = libraryID;
  stray.setNote("<p>unrelated standalone note</p>");
  stray.setCollections([root.id]);
  await stray.saveTx();

  const config = Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "Self test <&>", code: "st", collectionKey: root.key }), {
    protocol: {
      objective: "Self test",
      rqs: [{ id: "RQ1", text: "Does it work?" }],
      include: [{ id: "IC1", text: "Primary study" }, { id: "IC2", text: "Relevant outcome" }],
      exclude: [{ id: "EC1", text: "Not primary" }, { id: "EC2", text: "Wrong population" }],
      registeredAt: new Date().toISOString(),
    },
  }));
  let note = await A.saveReview(libraryID, config, null, null);
  const found = await A.findReview(libraryID, root.key);
  ok("config note round-trip", found.review && found.review.config.name === "Self test <&>" && found.review.note.id === note.id, found.review && found.review.config);
  ok("config note stored in review collection", note.getCollections().includes(root.id));

  let recs = await A.loadRecords(config, libraryID);
  ok("9 regular records in scope (notes ignored)", recs.length === 9, recs.length);
  const rA = recs.find((r) => r.id === I.A.id);
  ok("merged item has 2 sources", rA && rA.sources.join() === "PubMed,Scopus", rA && rA.sources);
  const rC = recs.find((r) => r.id === I.C.id);
  ok("DOI normalised from URL form", rC && rC.doi === "10.1000/b", rC && rC.doi);
  for (const r of recs) for (const s of Core.effectiveSources(r)) if (!config.sources[s]) config.sources[s] = { type: Core.guessSourceType(s), reported: null };
  ok("citation source type guessed", config.sources["Citation searching"].type === "citation", config.sources);

  const groups = Core.findDuplicateGroups(recs.filter((r) => Core.classify(r, config).origin === "main"));
  const key = (a) => JSON.stringify(a.slice().sort((x, y) => x - y));
  const gs = groups.map((g) => key(g.ids));
  ok("dedup finds B/C (DOI) and D/E (title+year)", groups.length === 2 && gs.includes(key([I.B.id, I.C.id])) && gs.includes(key([I.D.id, I.E.id])), groups);
  await A.applyFields(groups.flatMap((g) => g.ids.filter((id) => id !== g.keepId)), "st", { dup: true });
  await A.applyFields([I.A.id, I.F.id, I.H.id], "st", { ta: "include", "ta-reason": "IC1" });
  await A.applyFields([I.G.id], "st", { ta: "exclude", "ta-reason": "EC1" });
  await A.applyFields(groups.map((g) => g.keepId), "st", { ta: "exclude", "ta-reason": "EC1,EC2" });
  await A.applyFields([I.A.id], "st", { ft: "include", "ft-reason": "IC1,IC2", study: "S1" });
  await A.applyFields([I.F.id], "st", { ft: "exclude", "ft-reason": "EC2" });
  await A.applyFields([I.H.id], "st", { ft: "not-retrieved" });
  await A.applyFields([I.I.id], "st", { ft: "include", "ft-reason": "IC2" });

  recs = await A.loadRecords(config, libraryID);
  const flow = Core.computeFlow(recs, config);
  const m = flow.main;
  ok("flow numbers match hand count",
    m.identified === 9 && m.duplicates === 3 && m.screened === 6 && m.taExcluded === 3 && m.sought === 3
    && m.notRetrieved === 1 && m.assessed === 2 && m.excluded === 1 && flow.other.identified === 1
    && flow.included.reports === 2 && flow.included.studies === 2 && flow.complete, flow);
  ok("FT exclusion counted under its criterion", flow.main.excludedReasons.length === 1 && flow.main.excludedReasons[0].reason === "EC2: Wrong population", flow.main.excludedReasons);
  ok("tags written on item", I.F.getTags().map((t) => t.tag).sort().join("|") === "prisma:st:ft-reason=EC2|prisma:st:ft=exclude|prisma:st:ta-reason=IC1|prisma:st:ta=include", I.F.getTags());

  note = await A.saveReview(libraryID, config, flow, note);
  const again = await A.findReview(libraryID, root.key);
  ok("note re-read after summary write", again.review && again.review.config.sources["Citation searching"].type === "citation" && again.duplicates === 0);
  ok("protocol survives the note round-trip", again.review && Core.isRegistered(again.review.config) && again.review.config.protocol.exclude[1].text === "Wrong population");
  ok("review note shows the protocol", /Research questions/.test(note.getNote()) && /<b>EC2<\/b> Wrong population/.test(note.getNote()), note.getNote().slice(0, 800));

  const win = Zotero.getMainWindow();
  const msgs = await win.document.l10n.formatMessages([{ id: "zprisma-menu-tools" }, { id: "zprisma-menu-ft-exclude" }]);
  ok("FTL strings resolve in main window", msgs.every((x) => x && x.attributes && x.attributes.some((a) => /Literature Review|Full text/.test(a.value))), msgs);

  const cols = Zotero.ItemTreeManager.getCustomColumns();
  const col = cols.find((c) => /prisma-status/.test(c.dataKey));
  ok("item tree column registered", !!col, cols.map((c) => c.dataKey));
  if (col) {
    const cell = Zotero.ItemTreeManager.getCustomCellData(I.F, col.dataKey);
    ok("column cell value: sort rank, colour, label, criteria", /^6\u001fexclude\u001fExcluded FT\u001fEC2\u001fst\u001f/.test(cell), cell);
  }

  // collection context menu: build it and look for our item
  await waitFor(() => win.ZoteroPane && win.ZoteroPane.collectionsView, 10000, "collectionsView");
  await win.ZoteroPane.collectionsView.selectCollection(root.id);
  await Zotero.Promise.delay(500);
  const rows = win.ZoteroPane.getCollectionTreeRows();
  ok("collection selected", rows.length === 1 && rows[0].isCollection() && rows[0].ref.key === root.key, rows.length);
  const cmenu = win.document.getElementById("zotero-collectionmenu");
  try {
    await win.ZoteroPane.buildCollectionContextMenu();
  } catch (e) {
    R.buildMenuError = String(e);
  }
  const ours = cmenu ? [...cmenu.querySelectorAll(".zotero-custom-menu, [data-l10n-id^='zprisma']")] : [];
  R.collectionMenu = ours.map((e) => ({ id: e.dataset.l10nId, hidden: e.hidden }));
  ok("collection context menu has 'Open PRISMA Review…'", ours.some((e) => e.dataset.l10nId === "zprisma-menu-open-review" && !e.hidden), R.collectionMenu);

  // Item submenu needs the review cache: invalidate + warm
  Zotero.PrismaPipeline.invalidate();
  await A.findReviews(libraryID);

  // leave G undecided to test keyboard screening in the window
  await A.applyFields([I.G.id], "st", { ta: null });

  const rw = Zotero.PrismaPipeline.openReview(win, libraryID, root.key);
  await waitFor(() => rw.document && rw.document.readyState === "complete", 15000, "review window load");
  await waitFor(() => (rw.document.getElementById("pipeline").textContent || "").length > 0, 15000, "pipeline text");
  R.pipeline = rw.document.getElementById("pipeline").textContent;
  ok("review window loaded existing review", /Identified 10/.test(R.pipeline) && /included 2 studies/.test(R.pipeline), R.pipeline);
  ok("window title", /Self test/.test(rw.document.title), rw.document.title);

  R.tabs = {};
  const step = (tab) => rw.document.querySelector(`#steps button[data-tab="${tab}"]`).click();
  for (const tab of ["protocol", "sources", "dedup", "ta", "ft", "extract", "report"]) {
    step(tab);
    await Zotero.Promise.delay(400);
    R.tabs[tab] = { status: rw.document.getElementById("status").textContent, statusClass: rw.document.getElementById("status").className, chars: rw.document.getElementById("main").textContent.length };
  }
  ok("no step rendered an error", Object.values(R.tabs).every((t) => t.statusClass !== "err" && t.chars > 50), R.tabs);
  ok("report step shows an SVG diagram", !!rw.document.querySelector(".diagram-wrap svg"));
  ok("no native <select> left in the window", rw.document.querySelectorAll("select").length === 0);

  // full-window layout: the window opens at the screen's working area (headless Zotero ignores maximize());
  // wide windows get a side rail and a two-column record pane, narrow ones fall back to one column
  ok("window opens at the screen's working area", rw.outerWidth >= rw.screen.availWidth - 2 && rw.outerHeight >= rw.screen.availHeight - 2,
    `${rw.outerWidth}x${rw.outerHeight} of ${rw.screen.availWidth}x${rw.screen.availHeight}`);
  {
    const box = (sel) => rw.document.querySelector(sel).getBoundingClientRect();
    const layout = {};
    const at = async (w, hh, tab) => { rw.resizeTo(w, hh); await Zotero.Promise.delay(400); step(tab); await Zotero.Promise.delay(400); };
    await at(1916, 1040, "protocol");
    layout.wideRail = box(".page-rail").left >= box(".page-main").right;
    await at(1916, 1040, "ta");
    const det = rw.document.getElementById("detail-ta");
    layout.wideSplit = box("#detail-ta .dside").left >= box("#detail-ta .dmain").right;
    layout.noSidewaysScroll = det.scrollWidth <= det.clientWidth;
    await at(1100, 760, "protocol");
    layout.narrowRail = box(".page-rail").top >= box(".page-main").bottom;
    await at(1100, 760, "ta");
    {
      // The panes scroll on their own; the page itself must not (1.2.1 scrolled into empty space).
      const main = rw.document.getElementById("main"), side = rw.document.querySelector(".screen .side");
      layout.sideOverflows = side.scrollHeight > side.clientHeight;
      layout.taPage = [main.scrollHeight, main.clientHeight];
      step("ft"); await Zotero.Promise.delay(400);
      layout.ftPage = [main.scrollHeight, main.clientHeight];
      step("ta"); await Zotero.Promise.delay(400);
    }
    layout.narrowOrder = box("#detail-ta .d-tags").top > box("#detail-ta .d-head").top && box("#detail-ta .d-abstract").top > box("#detail-ta .d-tags").top;
    ok("wide window: side rail, record pane in two columns, no sideways scroll", layout.wideRail && layout.wideSplit && layout.noSidewaysScroll, layout);
    ok("screening: a long side rail scrolls inside its pane, the page has no empty space below",
      layout.sideOverflows && layout.taPage[0] <= layout.taPage[1] + 1 && layout.ftPage[0] <= layout.ftPage[1] + 1, layout);
    ok("narrow window: rail under the main column, record pane in one column", layout.narrowRail && layout.narrowOrder, layout);
    rw.resizeTo(rw.screen.availWidth, rw.screen.availHeight);
    await Zotero.Promise.delay(300);
  }

  // PRISMA guidance: a strip or sidebar block on every step, and the top-bar menu opens official pages
  const launched = [];
  const realLaunch = Zotero.launchURL;
  Zotero.launchURL = (u) => launched.push(u);
  try {
    const guided = [];
    for (const tab of ["protocol", "sources", "dedup", "ta", "ft", "extract", "report"]) {
      step(tab);
      await Zotero.Promise.delay(250);
      guided.push(!!rw.document.querySelector(`[data-step="${tab}"] .guidance-links .chip`));
    }
    ok("every step shows guidance links", guided.every(Boolean), guided);
    ok("a systematic review's guidance is PRISMA 2020", /Guidance · PRISMA 2020/.test(rw.document.querySelector(".guidance-card").textContent));
    rw.document.querySelector('[data-step="report"] .chip[data-guide="flowDiagram"]').click();
    rw.document.querySelector(".guide-btn").click();
    await Zotero.Promise.delay(250);
    const menuItems = [...rw.document.querySelectorAll(".pop .pop-item")];
    const expected = rw.guidanceMenuItems().filter((x) => x && x.label);
    ok("guidance menu lists the review type's guideline first, then frameworks, registration, other types", menuItems.length === expected.length
      && /PRISMA 2020 statement/.test(menuItems[0].textContent) && menuItems.some((b) => /Scoping review: PRISMA-ScR/.test(b.textContent)), menuItems.map((b) => b.textContent.slice(0, 40)));
    const checklistItem = menuItems.find((b) => /PRISMA 2020 checklist/.test(b.textContent));
    if (checklistItem) checklistItem.click();
    await Zotero.Promise.delay(150);
    ok("guidance links open the official pages", launched[0] === Core.GUIDE_LINKS.flowDiagram.url && launched[1] === Core.GUIDE_LINKS.checklist.url, launched);
  } finally {
    Zotero.launchURL = realLaunch;
  }

  // dedup tab: scan button works on live data (all dups already tagged -> 0 groups)
  step("dedup");
  await Zotero.Promise.delay(200);
  const findBtn = [...rw.document.querySelectorAll("button")].find((b) => b.textContent === "Find duplicates");
  findBtn.click();
  await Zotero.Promise.delay(300);
  ok("dedup scan runs in window", /Duplicate scan: 0 groups/.test(rw.document.getElementById("status").textContent), rw.document.getElementById("status").textContent);

  // TA keyboard: G is the only undecided record. E opens the criteria picker and writes nothing yet.
  step("ta");
  await Zotero.Promise.delay(300);
  const listRows = rw.document.querySelectorAll("#list-ta .rec");
  ok("TA list shows the one undecided record", listRows.length === 1 && Number(listRows[0].dataset.id) === I.G.id, listRows.length);
  const press = (k) => rw.document.dispatchEvent(new rw.KeyboardEvent("keydown", { key: k, bubbles: true }));
  press("e");
  await Zotero.Promise.delay(400);
  ok("'e' opens the exclusion criteria picker without writing", !!rw.document.querySelector(".picker.exclude") && !I.G.getTags().some((t) => /prisma:st:ta=/.test(t.tag)));
  press("Enter");
  await Zotero.Promise.delay(400);
  ok("Enter with no criterion picked writes nothing", !I.G.getTags().some((t) => /prisma:st:ta=/.test(t.tag)));
  press("2");
  press("1");
  await Zotero.Promise.delay(200);
  press("Enter");
  await waitFor(() => I.G.getTags().some((t) => t.tag === "prisma:st:ta=exclude"), 5000, "keyboard decision");
  ok("e, 2, 1, Enter excludes G citing EC2 (primary) and EC1", I.G.getTags().some((t) => t.tag === "prisma:st:ta-reason=EC2,EC1"), I.G.getTags());

  // custom dropdown: the popup has its own opaque surface
  rw.document.querySelector(".list-tools .dd").click();
  await Zotero.Promise.delay(200);
  const pop = rw.document.querySelector(".pop");
  const bg = pop && rw.getComputedStyle(pop).backgroundColor;
  ok("dropdown popup renders with an opaque background", !!pop && bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg), bg);
  press("Escape");

  step("ft");
  await Zotero.Promise.delay(300);
  [...rw.document.querySelectorAll("#side-ft .facet")].find((b) => b.querySelector(".facet-label").textContent === "All").click();
  await Zotero.Promise.delay(300);
  const ftCount = rw.document.querySelectorAll("#list-ft .rec").length;
  ok("FT list (all) has 4 reports", ftCount === 4, ftCount);

  // labels: mark A as answering RQ1 and give it a new label typed on the record
  const tagsOf = (it) => it.getTags().map((t) => t.tag);
  rw.document.querySelector(`#list-ft .rec[data-id="${I.A.id}"]`).click();
  await Zotero.Promise.delay(300);
  rw.document.querySelector("#detail-ft .tg.rq").click();
  await waitFor(() => tagsOf(I.A).includes("prisma:st:rq=RQ1"), 5000, "RQ toggle");
  ok("RQ toggle on a record writes prisma:st:rq=RQ1", true);
  press("l");
  await Zotero.Promise.delay(100);
  const labIn = rw.document.activeElement;
  ok("'l' focuses the label field of the current record", labIn && labIn.id === "label-add-ft", labIn && labIn.id);
  labIn.value = "  Field   trials ";
  // a change to a record from elsewhere (sync, Zotero's item pane) redraws the window: the field being typed stays
  const fx = Zotero.Items.get(I.F.id);
  fx.setField("extra", "Touched by the test");
  await fx.saveTx();
  await Zotero.Promise.delay(500);
  ok("a background redraw keeps the label being typed", labIn.isConnected && rw.document.activeElement === labIn && labIn.value === "  Field   trials ",
    { connected: labIn.isConnected, focused: rw.document.activeElement && rw.document.activeElement.id, value: labIn.value });
  labIn.dispatchEvent(new rw.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await waitFor(() => tagsOf(I.A).includes("prisma:st:label=Field trials"), 5000, "label typed on record");
  ok("typed label is created and applied (prisma:st:label=Field trials)", true);
  await Zotero.Promise.delay(300);
  ok("list row shows the RQ and label", rw.document.querySelector(`#list-ft .rec[data-id="${I.A.id}"] .rec-tags`)?.textContent === "RQ1Field trials",
    rw.document.querySelector(`#list-ft .rec[data-id="${I.A.id}"] .rec-tags`)?.textContent);
  const labFacet = [...rw.document.querySelectorAll("#side-ft .facet")].find((b) => b.querySelector(".facet-label")?.textContent === "Field trials");
  ok("sidebar lists the label with its count", !!labFacet && labFacet.querySelector(".facet-n").textContent === "1");
  labFacet.click();
  await Zotero.Promise.delay(300);
  const labRows = [...rw.document.querySelectorAll("#list-ft .rec")].map((n) => Number(n.dataset.id));
  ok("label filter shows only the labelled record", labRows.length === 1 && labRows[0] === I.A.id, labRows);
  rw.document.querySelector("#meta-ft .fchip button").click();
  await Zotero.Promise.delay(300);
  // external change -> notifier refresh: mark I (citation) excluded with reason key 2 via menu-equivalent call
  await A.applyFields([I.I.id], "st", { ft: "exclude", "ft-reason": "EC2" });
  await Zotero.Promise.delay(800);
  R.pipelineAfterExternal = rw.document.getElementById("pipeline").textContent;
  ok("window picks up external tag change via notifier", /included 1 studies/.test(R.pipelineAfterExternal), R.pipelineAfterExternal);

  // report: included reports per RQ and label (I was just excluded, so A is the only included report)
  step("report");
  await Zotero.Promise.delay(400);
  const labCard = [...rw.document.querySelectorAll(".card")].find((c) => /Included reports by research question and label/.test(c.querySelector("h3")?.textContent || ""));
  const labCells = labCard ? [...labCard.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.textContent.trim()).join("|")) : [];
  ok("report counts included reports per RQ and label", labCells.join(" / ") === "RQ1 Does it work?|1|1 / Field trials|1|1", labCells);
  ok("report says every included report answers an RQ", /Every included report is marked/.test(labCard?.textContent || ""));

  // data extraction: design a form, fill it in for the included report, mark it done, chart and export it
  {
    const q = (sel) => rw.document.querySelector(sel);
    const fire = (el, type) => el.dispatchEvent(new rw.Event(type, { bubbles: true }));
    step("extract");
    await Zotero.Promise.delay(300);
    ok("extraction opens on the form designer while the form is empty", !!q(".xf-list") && !!q("#xf-add") && /No form yet/.test(q('#steps button[data-tab="extract"]').textContent));
    q("#xf-add").click();
    await Zotero.Promise.delay(200);
    [...rw.document.querySelectorAll(".pop .pop-item")].find((b) => /^Pick one/.test(b.textContent)).click();
    await Zotero.Promise.delay(300);
    const nameIn = q('input[data-field-name="D1"]');
    ok("'Add field' adds D1 and focuses its name", !!nameIn && rw.document.activeElement === nameIn);
    nameIn.value = "Sensor type";
    fire(nameIn, "input");
    fire(nameIn, "change");
    const optsIn = q('textarea[data-field-options="D1"]');
    optsIn.value = "SPAD array\n single-pixel SPAD \nspad ARRAY\n";
    fire(optsIn, "change");
    await Zotero.Promise.delay(200);
    rw.addExField("number");
    await Zotero.Promise.delay(200);
    const numName = q('input[data-field-name="D2"]');
    numName.value = "Sample size";
    fire(numName, "change");
    ok("options are cleaned (trimmed, case-insensitive duplicates dropped)", q('textarea[data-field-options="D1"]').value === "SPAD array\nsingle-pixel SPAD", q('textarea[data-field-options="D1"]').value);
    [...rw.document.querySelectorAll(".page-head .btn")].find((b) => /Extract data/.test(b.textContent)).click();
    await Zotero.Promise.delay(300);
    const exRows = [...rw.document.querySelectorAll("#list-ex .rec")].map((n) => Number(n.dataset.id));
    ok("extraction lists the included report only", exRows.length === 1 && exRows[0] === I.A.id, exRows);
    [...rw.document.querySelectorAll('#detail-ex .xf[data-field="D1"] .opt-chip')].find((b) => b.textContent === "SPAD array").click();
    await Zotero.Promise.delay(100);
    let num = q('#detail-ex .xf[data-field="D2"] input');
    num.value = "abc";
    fire(num, "change");
    await Zotero.Promise.delay(100);
    const numErr = q('#detail-ex .xf[data-field="D2"] .xf-err');
    await Zotero.Promise.delay(300);
    ok("a number field rejects text with a message and stores nothing", !numErr.hidden && /Not a number/.test(numErr.textContent)
      && q(`#list-ex .rec[data-id="${I.A.id}"] .codes`)?.textContent === "1/2", q(`#list-ex .rec[data-id="${I.A.id}"] .codes`)?.textContent);
    num.value = "3,5";
    fire(num, "change");
    await Zotero.Promise.delay(400);
    ok("list row counts the filled fields", q(`#list-ex .rec[data-id="${I.A.id}"] .codes`)?.textContent === "2/2");
    press("d");
    await Zotero.Promise.delay(1200);
    ok("'d' marks the report done; the step shows 1/1 done", /1\/1 done/.test(q('#steps button[data-tab="extract"]').textContent) && !!q(`#list-ex .rec[data-id="${I.A.id}"] .tag-dec.include`),
      q('#steps button[data-tab="extract"]').textContent);
    const savedEx = (await A.findReview(libraryID, root.key)).review.config.extraction;
    ok("values are saved per report (pick one, decimal comma)", JSON.stringify(savedEx.values[I.A.key]) === '{"D1":"SPAD array","D2":3.5}' && !!savedEx.done[I.A.key], savedEx.values);
    step("report");
    await Zotero.Promise.delay(500);
    const charts = [...rw.document.querySelectorAll(".analysis [data-chart]")].map((c) => c.dataset.chart);
    ok("report charts: per year, per source and the pick-one field (not the number field)", charts.join() === "per-year,per-source,field-D1", charts);
    const d1 = q('.analysis [data-chart="field-D1"]');
    const tips = [...d1.querySelectorAll("[data-tip]")].map((t) => t.getAttribute("data-tip"));
    ok("field chart draws one bar with a tooltip per answer", d1.querySelectorAll("svg .mark").length === 1 && tips[0] === "SPAD array: 1 report (100% of 1 answered)", tips);
    d1.querySelector(".switch input").click();
    await Zotero.Promise.delay(200);
    ok("chart table view lists the answers", [...d1.querySelectorAll("tbody tr")].map((tr) => tr.textContent).join("|") === "SPAD array1100%|single-pixel SPAD00%");
    const csvRow = [...rw.document.querySelectorAll(".export b")].some((b) => b.textContent === "Data extraction (CSV)");
    ok("exports offer the extraction table", csvRow);
    const saved = [];
    const realSave = rw.saveFile;
    rw.saveFile = async (name, title, mask, data) => { saved.push({ name, data }); return null; };
    try {
      [...rw.document.querySelectorAll(".export")].find((b) => /Data extraction \(CSV\)/.test(b.textContent)).click();
      await Zotero.Promise.delay(300);
    } finally {
      rw.saveFile = realSave;
    }
    const csv = saved.length ? String(saved[0].data).split("\r\n") : [];
    ok("extraction CSV export: one column per field", saved.length === 1 && /-extraction\.csv$/.test(saved[0].name)
      && csv[0].endsWith("extraction_done,Sensor type (D1),Sample size (D2)") && csv[1].endsWith(",yes,SPAD array,3.5"), csv.slice(0, 2));
  }

  // protocol: the label card renames the label on every record
  step("protocol");
  await Zotero.Promise.delay(300);
  const chip = [...rw.document.querySelectorAll(".lab-chip")].find((c) => /Field trials/.test(c.textContent));
  ok("protocol shows the label with its record count", !!chip && chip.querySelector(".lab-n").textContent === "1");
  chip.querySelector('button[title="Rename label"]').click();
  await Zotero.Promise.delay(200);
  const renameIn = rw.document.querySelector(".modal input");
  renameIn.value = "Field studies";
  [...rw.document.querySelectorAll(".modal .btn")].find((b) => b.textContent === "Rename").click();
  await waitFor(() => tagsOf(I.A).includes("prisma:st:label=Field studies"), 5000, "label rename");
  ok("renaming a label retags its records", !tagsOf(I.A).includes("prisma:st:label=Field trials"), tagsOf(I.A));

  // PNG rasterisation path
  try {
    const png = await rw.svgToPNG(rw.currentSVG(), 1);
    ok("PNG rasterisation produces a PNG", png && png.length > 1000 && png[0] === 0x89 && png[1] === 0x50, png && png.length);
  } catch (e) {
    ok("PNG rasterisation produces a PNG", false, String(e));
  }

  rw.close();
  await Zotero.Promise.delay(300);
  const labelled = await A.findReview(libraryID, root.key);
  ok("labels saved in the review note", labelled.review && labelled.review.config.labels.join() === "Field studies" && /Included reports by research question and label/.test(labelled.review.note.getNote()),
    labelled.review && labelled.review.config.labels);
  const exSaved = labelled.review && labelled.review.config.extraction;
  ok("extraction form, values and done mark saved in the review note", exSaved && exSaved.fields.map((f) => f.name).join() === "Sensor type,Sample size"
    && exSaved.values[I.A.key].D2 === 3.5 && !!exSaved.done[I.A.key] && /2 fields · 1 of 1 included reports done/.test(labelled.review.note.getNote()), exSaved);

  // a review whose protocol is not registered keeps screening locked
  const locked = new Zotero.Collection();
  locked.libraryID = libraryID;
  locked.name = "Locked review";
  await locked.saveTx();
  // an empty protocol, as a review created before 0.2 has
  await A.saveReview(libraryID, Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "Locked", code: "lk", collectionKey: locked.key }), { protocol: Core.emptyProtocol() })), null, null);
  // records directly in the collection, which has no subcollections: they start as "(unassigned)"
  for (const t of ["Loose record one", "Loose record two"]) {
    const it = new Zotero.Item("journalArticle");
    it.libraryID = libraryID;
    it.setField("title", t);
    it.setCollections([locked.id]);
    await it.saveTx();
  }
  const lw = Zotero.PrismaPipeline.openReview(win, libraryID, locked.key);
  await waitFor(() => lw.document && lw.document.readyState === "complete" && lw.document.querySelector("#steps .step"), 15000, "locked window");
  await Zotero.Promise.delay(300);
  ok("unregistered review opens on the protocol step", lw.document.querySelector("#steps .step.active").dataset.tab === "protocol");
  const addDefaults = [...lw.document.querySelectorAll("button")].find((b) => /Add default criteria/.test(b.textContent));
  ok("empty protocol offers the default criteria", !!addDefaults);
  if (addDefaults) {
    addDefaults.click();
    await Zotero.Promise.delay(300);
    const ids = [...lw.document.querySelectorAll(".crit-id:not(.pico-id)")].map((e) => e.textContent).join(",");
    ok("default criteria added as IC1-IC4 and EC1-EC4, no research question", ids === "IC1,IC2,IC3,IC4,EC1,EC2,EC3,EC4", ids);
  }
  lw.document.querySelector('#steps button[data-tab="ta"]').click();
  await Zotero.Promise.delay(300);
  ok("title/abstract step is locked until registration", !!lw.document.querySelector(".locked-view") && lw.document.querySelector('#steps button[data-tab="ta"]').classList.contains("locked"));

  // the loose records stay "(unassigned)" until the collection is treated as one search; after that
  // no stale "(unassigned)" row may remain
  const sourceRows = () => [...lw.document.querySelectorAll("table.data tbody tr")].map((tr) => tr.querySelector("td").textContent);
  lw.document.querySelector('#steps button[data-tab="sources"]').click();
  await waitFor(() => sourceRows().some((n) => n.startsWith("(unassigned)")), 8000, "unassigned row");
  const oneSearch = [...lw.document.querySelectorAll("button")].find((b) => /one search/i.test(b.textContent));
  ok("loose records offer 'Treat collection as one search'", !!oneSearch);
  if (oneSearch) {
    oneSearch.click();
    await waitFor(() => sourceRows().some((n) => n.startsWith("Database search")), 8000, "single source row");
    await Zotero.Promise.delay(300);
    ok("no stale '(unassigned)' source row after switching to one search", !sourceRows().some((n) => n.startsWith("(unassigned)")), sourceRows());
  }
  lw.close();
  await Zotero.Promise.delay(300);
  const lockedSaved = (await A.findReview(libraryID, locked.key)).review;
  ok("saved source list drops the placeholder", lockedSaved && !(Core.UNASSIGNED in lockedSaved.config.sources) && "Database search" in lockedSaved.config.sources, lockedSaved && lockedSaved.config.sources);
  const finalNote = (await A.findReview(libraryID, root.key)).review;
  ok("note summary saved on window close", finalNote && /Studies included: 1/.test(finalNote.note.getNote()), finalNote && finalNote.note.getNote().slice(0, 600));

  // ---- deduplication with Zotero's own detection and merge, in a one-search review
  const mt = await mkColl("Merge test");
  const mkM = async (title, o) => {
    const it = new Zotero.Item(o.type || "journalArticle");
    it.libraryID = libraryID;
    it.setField("title", title);
    if (o.doi) it.setField("DOI", o.doi);
    it.setField("date", String(o.year));
    if (o.abstract) it.setField("abstractNote", o.abstract);
    it.setCreators([{ firstName: o.first || "Jo", lastName: o.last || "Okafor", creatorType: "author" }]);
    it.setCollections([mt.id]);
    await it.saveTx();
    return it;
  };
  const M = {};
  // Zotero matches these on normalised title + year within one + shared author (the plugin's own title match would too)
  M.a1 = await mkM("Deep learning for single-photon depth imaging", { year: 2020, doi: "10.2000/m", abstract: "x" });
  M.a2 = await mkM("Deep-learning for single photon depth imaging.", { year: 2021 });
  // same DOI, different titles
  M.b1 = await mkM("Photon counting lidar for mobile robots", { year: 2019, doi: "10.2000/n", abstract: "y" });
  M.b2 = await mkM("Mobile robot navigation with photon-counting lidar", { year: 2019, doi: "10.2000/N", last: "Lee" });
  // same work as a book and an article: Zotero cannot merge different item types
  M.c1 = await mkM("Single photon sensing in field robotics", { year: 2022, type: "book" });
  M.c2 = await mkM("Single photon sensing in field robotics", { year: 2022 });
  M.d = await mkM("An unrelated paper about grasping", { year: 2020, doi: "10.2000/z" });
  const mtCfg = Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "Merge test", code: "mt", collectionKey: mt.key }), {
    sourceMode: "single", singleSource: "Scopus",
  }));
  mtCfg.protocol.rqs = [{ id: "RQ1", text: "q" }];
  mtCfg.protocol.registeredAt = new Date().toISOString();
  await A.saveReview(libraryID, mtCfg, null, null);
  const mw = Zotero.PrismaPipeline.openReview(win, libraryID, mt.key);
  await waitFor(() => mw.document && mw.document.querySelector("#steps .step") && /Identified 7/.test(mw.document.getElementById("pipeline").textContent), 15000, "merge review");
  const mstep = (tab) => mw.document.querySelector(`#steps button[data-tab="${tab}"]`).click();
  const mbtn = (re, root = mw.document) => [...root.querySelectorAll("button")].find((b) => re.test(b.textContent));
  const groupsShown = () => [...mw.document.querySelectorAll(".dgroup")].map((g) => ({
    el: g,
    ids: [...g.querySelectorAll(".dmember")].map((x) => x.querySelector(".d-title").textContent),
    pills: [...g.querySelectorAll(".dhead .pill")].map((x) => x.textContent),
  }));
  mstep("dedup");
  await Zotero.Promise.delay(300);
  const dupLog = spyProgress(mw);
  mbtn(/^Find duplicates$/).click();
  await waitFor(() => /Duplicate scan: 3 groups/.test(mw.document.getElementById("status").textContent), 10000, "dedup scan");
  ok("the duplicate scan shows a progress bar through its three steps, ending at 100%", progressDone(dupLog[0]) && dupLog[0].title === "Finding duplicates"
    && ["Step 1 of 3", "Step 2 of 3", "Step 3 of 3"].every((s) => steps(dupLog[0]).some((x) => x.startsWith(s)))
    && dupLog[0].updates.some((u) => u.working) && !mw.document.querySelector(".progress-back"), dupLog[0]);
  const gs1 = groupsShown();
  const gA = gs1.find((g) => g.ids.some((t) => /Deep learning/.test(t)));
  const gB = gs1.find((g) => g.ids.some((t) => /Photon counting lidar/.test(t)));
  const gC = gs1.find((g) => g.ids.some((t) => /field robotics/.test(t)));
  ok("Zotero's detection finds the near-identical titles", gA && gA.pills.includes("Zotero match"), gs1.map((g) => g.pills));
  ok("the same DOI with different titles is grouped", gB && gB.pills.includes("Same DOI"), gB && gB.pills);
  ok("a book and an article are offered 'Tag as duplicate', not merge", gC && !mbtn(/^Merge$/, gC.el) && !!mbtn(/Tag as duplicate/, gC.el));
  mbtn(/Not duplicates/, gC.el).click();
  await Zotero.Promise.delay(300);
  ok("'Not duplicates' hides the group", groupsShown().length === 2, groupsShown().length);
  mbtn(/^Merge 2 groups$/).click();
  await waitFor(() => mw.document.querySelector(".modal"), 5000, "merge modal");
  mw.document.querySelector(".modal .btn.primary").click();
  await waitFor(() => M.a2.deleted && M.b2.deleted, 15000, "merged copies in the trash");
  await waitFor(() => dupLog[1] && dupLog[1].closed, 15000, "merge progress closed").catch(() => {});
  ok("merging shows a progress bar group by group, ending at 100%", progressDone(dupLog[1]) && dupLog[1].title === "Merging 2 groups"
    && steps(dupLog[1]).includes("Merging group 1 of 2") && steps(dupLog[1]).includes("Merging group 2 of 2")
    && steps(dupLog[1]).includes("Updating the review") && !mw.document.querySelector(".progress-back"), dupLog[1]);
  ok("merge keeps the most complete record and trashes the copies", !M.a1.deleted && !M.b1.deleted);
  ok("Zotero records the merge on the kept item", M.a1.getRelationsByPredicate(Zotero.Relations.replacedItemPredicate).length === 1);
  await waitFor(() => /Identified 7/.test(mw.document.getElementById("pipeline").textContent) && /duplicates 2/.test(mw.document.getElementById("pipeline").textContent), 8000, "merged counts").catch(() => {});
  ok("merged copies still count: identified 7, duplicates 2", /Identified 7 · duplicates 2/.test(mw.document.getElementById("pipeline").textContent), mw.document.getElementById("pipeline").textContent);
  mw.close();
  await Zotero.Promise.delay(300);
  let mtSaved = (await A.findReview(libraryID, mt.key)).review.config;
  ok("the merges and the 'not duplicates' set are saved in the review note",
    Object.values(mtSaved.merged).flat().length === 2 && mtSaved.notDuplicates.length === 1, { merged: mtSaved.merged, notDuplicates: mtSaved.notDuplicates });

  // Edit -> Undo in Zotero: the copy comes back and is not counted twice
  const canUndo = Zotero.UndoHistory && Zotero.UndoHistory.canUndo();
  if (canUndo) {
    await Zotero.UndoHistory.undo();
    await Zotero.Promise.delay(500);
  }
  ok("Zotero can undo the merge", canUndo && !M.b2.deleted, { canUndo, b2deleted: M.b2.deleted });
  let recs2 = await A.loadRecords(mtSaved, libraryID);
  Core.syncMerged(mtSaved, recs2, {});
  let f2 = Core.computeFlow(recs2, mtSaved);
  ok("after the undo: identified 7, duplicates 1 (no double count)", f2.main.identified === 7 && f2.main.duplicates === 1, [f2.main.identified, f2.main.duplicates]);

  // a merge done in Zotero after the copy was tagged as a duplicate: the kept item inherits the tag
  await A.applyFields([M.b2.id], "mt", { dup: true });
  await Zotero.Items.merge(M.b1, [M.b2]);
  const mw2 = Zotero.PrismaPipeline.openReview(win, libraryID, mt.key);
  await waitFor(() => mw2.document && mw2.document.querySelector("#steps .step") && /Identified/.test(mw2.document.getElementById("pipeline").textContent), 15000, "merge review 2");
  mw2.document.querySelector('#steps button[data-tab="dedup"]').click();
  await Zotero.Promise.delay(400);
  const clearBtn = [...mw2.document.querySelectorAll("button")].find((b) => b.textContent === "Clear the tag");
  ok("a merged record that inherited the duplicate tag is flagged", !!clearBtn && M.b1.getTags().some((t) => t.tag === "prisma:mt:dup"));
  clearBtn.click();
  await waitFor(() => !M.b1.getTags().some((t) => t.tag === "prisma:mt:dup"), 5000, "clear dup tag");
  await Zotero.Promise.delay(400);
  ok("a merge done in Zotero is counted from the trash: identified 7, duplicates 2", /Identified 7 · duplicates 2/.test(mw2.document.getElementById("pipeline").textContent), mw2.document.getElementById("pipeline").textContent);
  mw2.close();
  await Zotero.Promise.delay(300);

  // a merge whose copy was purged before the plugin saw it: reported, counted on request
  const e1 = await mkM("Event cameras versus SPAD arrays for drones", { year: 2023, doi: "10.2000/e" });
  const e2 = await mkM("Event cameras versus SPAD arrays for drones", { year: 2023, doi: "10.2000/e" });
  await Zotero.Items.merge(e1, [e2]);
  await e2.eraseTx();
  const mw3 = Zotero.PrismaPipeline.openReview(win, libraryID, mt.key);
  await waitFor(() => mw3.document && mw3.document.querySelector("#steps .step") && /Identified/.test(mw3.document.getElementById("pipeline").textContent), 15000, "merge review 3");
  mw3.document.querySelector('#steps button[data-tab="dedup"]').click();
  await Zotero.Promise.delay(400);
  ok("a purged merge is reported as not counted", /Identified 8 · duplicates 2/.test(mw3.document.getElementById("pipeline").textContent)
    && !!mw3.document.querySelector(".callout.warn") && /1 merge not counted/.test(mw3.document.querySelector(".callout.warn").textContent), mw3.document.getElementById("pipeline").textContent);
  [...mw3.document.querySelectorAll("button")].find((b) => /Count them as duplicates/.test(b.textContent)).click();
  await waitFor(() => /Identified 9 · duplicates 3/.test(mw3.document.getElementById("pipeline").textContent), 5000, "count purged").catch(() => {});
  ok("'Count them' adds it: identified 9, duplicates 3", /Identified 9 · duplicates 3/.test(mw3.document.getElementById("pipeline").textContent), mw3.document.getElementById("pipeline").textContent);
  mw3.close();
  await Zotero.Promise.delay(300);

  // ---- a review started on an empty collection; searches imported in the window, each with its query
  const ec = await mkColl("Empty start");
  const ew = Zotero.PrismaPipeline.openReview(win, libraryID, ec.key);
  await waitFor(() => ew.document && ew.document.querySelector(".create"), 15000, "create form");
  const ecText = ew.document.querySelector(".create").textContent;
  ok("an empty collection is welcomed, not refused", /This collection is empty/.test(ecText), ecText.slice(0, 300));
  ok("an empty collection defaults to one subcollection per database",
    /One subcollection per database/.test(ew.document.querySelector("#create-mode").textContent), ew.document.querySelector("#create-mode").textContent);
  const typeCards = [...ew.document.querySelectorAll(".create .type-card")];
  ok("the create form offers four review types, a systematic review by default", typeCards.length === 4
    && typeCards[0].dataset.type === "systematic" && typeCards[0].getAttribute("aria-checked") === "true", typeCards.map((c) => c.dataset.type));
  ok("a systematic review starts with PICO", /PICO/.test(ew.document.querySelector(".create .fw-pick .dd").textContent)
    && ew.document.querySelectorAll(".create textarea[data-element]").length === 4, ew.document.querySelector(".create .fw-pick .dd").textContent);
  const createBtn = () => [...ew.document.querySelectorAll(".create button")].find((b) => b.textContent === "Confirm and create review");
  ok("a review cannot be created without a research question", createBtn() && createBtn().disabled);
  const rq0 = ew.document.querySelector('.create textarea[data-rq="0"]');
  rq0.value = "Which SPAD sensors are used for robot depth perception?";
  rq0.dispatchEvent(new ew.Event("input"));
  ok("writing one enables it", !createBtn().disabled);
  createBtn().click();
  await waitFor(() => ew.document.querySelector("#proto-question"), 15000, "protocol with PICO");
  const picoP = ew.document.querySelector('#proto-question textarea[data-element="population"]');
  ok("the protocol has PICO fields", !!picoP && ew.document.querySelectorAll("#proto-question textarea[data-element]").length === 4);
  ok("the research question written on creation is in the protocol", ew.document.querySelector('#proto-rqs textarea[data-crit="RQ1"]') && /SPAD sensors/.test(ew.document.querySelector('#proto-rqs textarea[data-crit="RQ1"]').value));
  picoP.value = "Mobile robots in low light";
  picoP.dispatchEvent(new ew.Event("input"));
  picoP.dispatchEvent(new ew.Event("change"));
  ew.document.querySelector('#steps button[data-tab="sources"]').click();
  await waitFor(() => [...ew.document.querySelectorAll(".card-head h3")].some((x) => x.textContent === "Import search results"), 8000, "import card");
  ok("Sources offers the import form", !!ew.document.querySelector(".imp-grid"));
  const regNote = () => [...ew.document.querySelectorAll(".callout b")].some((b) => /protocol is not registered/.test(b.textContent));
  ok("an unregistered protocol is pointed out on import", regNote());

  const tmp = PathUtils.join(PathUtils.tempDir, `zprisma-${Date.now()}`);
  await IOUtils.makeDirectory(tmp);
  const bib = (keys) => keys.map((k, i) => `@article{${k},\n  title = {SPAD depth imaging study ${k}},\n  author = {Moreau, Lea and Okafor, Jo},\n  journal = {Sensors},\n  year = {${2019 + i}},\n  doi = {10.3000/${k}}\n}\n`).join("\n");
  const ris = (n) => Array.from({ length: n }, (_, i) => `TY  - JOUR\nTI  - Photon counting lidar paper ${i}\nAU  - Lee, Min\nPY  - 2022\nDO  - 10.4000/w${i}\nER  - \n`).join("\n");
  const bf1 = PathUtils.join(tmp, "scopus-part1.bib");
  const bf2 = PathUtils.join(tmp, "wos.ris");
  const bf3 = PathUtils.join(tmp, "scopus-part2.bib");
  const bf4 = PathUtils.join(tmp, "notes.txt");
  await IOUtils.writeUTF8(bf1, bib(["a1", "a2", "a3"]));
  await IOUtils.writeUTF8(bf2, ris(2));
  await IOUtils.writeUTF8(bf3, bib(["b1"]));
  await IOUtils.writeUTF8(bf4, "not a reference file at all");
  const q1 = 'TITLE-ABS-KEY ( spad AND ( lidar OR "depth sensing" ) )';
  // the search name starts as the chosen file's name, until the reviewer types one
  const impIn = (k) => ew.document.querySelector(`[data-imp="${k}"]`);
  const chooseFile = async (p) => {
    ew.pickImportFile = async () => p;
    [...ew.document.querySelectorAll(".imp-pick button")].find((b) => /Choose file/.test(b.textContent)).click();
    await waitFor(() => ew.document.querySelector(".imp-file").textContent === PathUtils.filename(p), 5000, `file ${p} chosen`);
  };
  ok("the import form has a search name and a notes box", !!impIn("name") && !!impIn("notes") && impIn("name").value === "");
  await chooseFile(bf1);
  ok("choosing a file names the search after it", impIn("name").value === "scopus-part1", impIn("name").value);
  impIn("name").value = "Scopus, main search";
  impIn("name").dispatchEvent(new ew.Event("input"));
  await chooseFile(bf3);
  ok("a name the reviewer typed is kept when another file is chosen", impIn("name").value === "Scopus, main search", impIn("name").value);
  impIn("name").value = "";
  impIn("name").dispatchEvent(new ew.Event("input"));
  await chooseFile(bf2);
  ok("emptied, the name follows the file again", impIn("name").value === "wos", impIn("name").value);
  const impLog = spyProgress(ew);
  const r1 = await ew.importSearch({ path: bf1, source: "Scopus", query: q1, date: "2026-12-01", hits: null });
  ok("importing shows a progress bar that counts the file's records and ends at 100%", progressDone(impLog[0]) && impLog[0].title === "Importing scopus-part1.bib"
    && ["1 of 3 records saved", "2 of 3 records saved", "3 of 3 records saved"].every((d) => impLog[0].updates.some((u) => u.detail === d))
    && steps(impLog[0]).includes("Updating the review") && !ew.document.querySelector(".progress-back"), impLog[0]);
  ok("a BibTeX file is imported into the database's subcollection", r1 && r1.items.length === 3
    && ec.getChildCollections(false, false).some((c) => c.name === "Scopus" && c.getChildItems(false, false).length === 3), r1 && r1.items.length);
  await waitFor(() => /Identified 3/.test(ew.document.getElementById("pipeline").textContent), 8000, "identified 3").catch(() => {});
  ok("the imported records are identified", /Identified 3/.test(ew.document.getElementById("pipeline").textContent), ew.document.getElementById("pipeline").textContent);
  ok("a search imported without a name is named after its file", r1.search.name === "scopus-part1", r1.search);
  const wosNotes = "The website reported 5 results.\nWe dropped 3 conference abstracts before exporting.";
  const r2 = await ew.importSearch({ path: bf2, source: "Web of Science", query: "TS=(spad AND lidar)", date: "2026-12-02", hits: 5, name: "WoS topic search", notes: wosNotes });
  ok("a RIS file goes to its own database", r2 && r2.items.length === 2 && ec.getChildCollections(false, false).some((c) => c.name === "Web of Science"));
  const r3 = await ew.importSearch({ path: bf3, source: "Scopus", searchId: "S1" });
  ok("a second file of the same search joins its log entry", r3 && r3.search.id === "S1" && r3.search.files.length === 2 && r3.search.hits === 4, r3 && r3.search);
  let badErr = null;
  await ew.importSearch({ path: bf4, source: "PubMed", query: "x" }).catch((e) => { badErr = String(e.message || e); });
  ok("a file Zotero cannot read is refused with a hint", /BibTeX/.test(badErr || ""), badErr);
  ok("a failed import closes its progress panel and frees the window", impLog.length === 4 && impLog[3].closed && !ew.document.querySelector(".progress-back")
, impLog.map((e) => [e.title, e.closed]));
  await Zotero.Promise.delay(400);
  const logItems = [...ew.document.querySelectorAll(".slog-item")];
  ok("the search log shows each search with its string and files", logItems.length === 2
    && logItems[0].querySelector(".slog-query").textContent === q1 && logItems[0].querySelectorAll(".file-chip").length === 2, logItems.map((x) => x.textContent));
  ok("the search log shows each search's name, and its notes with their line breaks", logItems[0].querySelector(".slog-name").textContent === "scopus-part1"
    && !logItems[0].querySelector(".slog-notes") && logItems[1].querySelector(".slog-name").textContent === "WoS topic search"
    && logItems[1].querySelector(".slog-notes p").textContent === wosNotes, logItems.map((x) => x.textContent));
  // rename a search and add notes to it from the log
  logItems[0].querySelector('button[title="Edit name, notes and search details"]').click();
  await waitFor(() => ew.document.querySelector(".slog-edit"), 5000, "search entry opened");
  const slogEdit = ew.document.querySelector(".slog-edit");
  const nmIn = slogEdit.querySelector('input[type="text"]');
  ok("editing a search shows its name", nmIn.value === "scopus-part1", nmIn.value);
  nmIn.value = "Scopus main search";
  nmIn.dispatchEvent(new ew.Event("change"));
  await waitFor(() => ew.document.querySelector(".slog-edit textarea.slog-notes-in"), 5000, "notes box after rename");
  const ntIn = ew.document.querySelector(".slog-edit textarea.slog-notes-in");
  ntIn.value = "  Exported in two files of up to 2,000 records.\r\n";
  ntIn.dispatchEvent(new ew.Event("change"));
  await waitFor(() => ew.document.querySelector(".slog-edit"), 5000, "still editing");
  ew.document.querySelector('.slog-item button[title="Done"]').click();
  await waitFor(() => !ew.document.querySelector(".slog-edit"), 5000, "editing done");
  const slog0 = ew.document.querySelector(".slog-item");
  ok("a renamed search with notes shows both in the log", slog0.querySelector(".slog-name").textContent === "Scopus main search"
    && slog0.querySelector(".slog-notes p").textContent === "Exported in two files of up to 2,000 records.", slog0.textContent);
  const rowOf = (name) => [...ew.document.querySelectorAll("table.data tbody tr")].find((tr) => tr.querySelector(".source-name") && tr.querySelector(".source-name").textContent === name);
  const wosRow = rowOf("Web of Science");
  ok("the sources table takes hits and date from the log (read-only there)", wosRow && wosRow.querySelector("input.input-num").value === "5" && wosRow.querySelector("input.input-num").disabled
    && wosRow.querySelector("input.input-date").value === "2026-12-02", wosRow && wosRow.textContent);
  ew.close();
  await Zotero.Promise.delay(400);
  const ecSaved = (await A.findReview(libraryID, ec.key)).review;
  ok("PICO and the search log are saved in the review note", ecSaved && ecSaved.config.protocol.elements.population === "Mobile robots in low light"
    && ecSaved.config.protocol.pico.p === "Mobile robots in low light"
    && ecSaved.config.searches.length === 2 && ecSaved.config.sources.Scopus.query === q1 && ecSaved.config.sources.Scopus.reported === 4
    && /<h3>Searches<\/h3>/.test(ecSaved.note.getNote()), ecSaved && { searches: ecSaved.config.searches, sources: ecSaved.config.sources });
  ok("the review note keeps the imported files and the file names", ecSaved && ecSaved.config.searches[0].files.map((f) => f.name).join() === "scopus-part1.bib,scopus-part2.bib");
  ok("search names and notes are saved in the review note, notes readable there too", ecSaved
    && ecSaved.config.searches.map((x) => [x.name, x.notes]).join("|") === `Scopus main search,Exported in two files of up to 2,000 records.|WoS topic search,${wosNotes}`
    && /<(b|strong)>S2<\/\1> WoS topic search · Web of Science, 2026-12-02: 5 records — <code>TS=\(spad AND lidar\)<\/code><br\/?><(i|em)>Notes:<\/\2> The website reported 5 results\.<br\/?>We dropped 3/.test(ecSaved.note.getNote()),
    ecSaved && (ecSaved.note.getNote().match(/<h3>Searches<\/h3>[^]*?<\/ul>/) || [""])[0]);

  // a collection that already has one subcollection per database: its sources are proposed for checking
  const ex = await mkColl("Existing searches");
  const exSco = await mkColl("Scopus export", ex.id);
  const exCit = await mkColl("Citation searching", ex.id);
  const mkIn = async (title, coll, catalog) => {
    const it = new Zotero.Item("journalArticle");
    it.libraryID = libraryID;
    it.setField("title", title);
    if (catalog) it.setField("libraryCatalog", catalog);
    it.setCollections([coll.id]);
    await it.saveTx();
    return it;
  };
  await mkIn("Existing one", exSco, "Scopus");
  await mkIn("Existing two", exSco, "Scopus");
  await mkIn("Snowballed paper", exCit, null);
  await mkIn("A loose record", ex, null);
  const xw = Zotero.PrismaPipeline.openReview(win, libraryID, ex.key);
  await waitFor(() => xw.document && xw.document.querySelector(".create .src-confirm"), 15000, "proposed sources");
  const xcards = [...xw.document.querySelectorAll(".src-confirm")];
  const xcardOf = (n) => xcards.find((c) => c.querySelector(".src-name") && c.querySelector(".src-name").textContent === n);
  ok("each subcollection is proposed as a source with its record count", xcards.length === 2 && /2 records/.test(xcardOf("Scopus export").textContent) && /1 record/.test(xcardOf("Citation searching").textContent), xcards.map((c) => c.textContent));
  ok("the records' Library Catalog is shown as a hint", /Library Catalog: Scopus/.test(xcardOf("Scopus export").textContent), xcardOf("Scopus export").textContent);
  ok("the source type is guessed (citation searching)", /Citation searching/.test(xcardOf("Citation searching").querySelector(".dd").textContent), xcardOf("Citation searching").querySelector(".dd").textContent);
  ok("records outside every subcollection are pointed out", [...xw.document.querySelectorAll(".create .callout b")].some((b) => /1 record directly in/.test(b.textContent)));
  const xsetIn = (el, v) => { el.value = v; el.dispatchEvent(new xw.Event("input")); };
  xsetIn(xcardOf("Scopus export").querySelector("textarea"), "TITLE-ABS-KEY(spad)");
  xsetIn(xcardOf("Scopus export").querySelector("input.input-num"), "2");
  xsetIn(xcardOf("Scopus export").querySelector("textarea.slog-notes-in"), "Exported by a colleague in 2025.");
  [...xcardOf("Scopus export").querySelectorAll("button.linkish")][0].click();
  xsetIn(xw.document.querySelector('.create textarea[data-rq="0"]'), "Does it find existing searches?");
  [...xw.document.querySelectorAll(".create button")].find((b) => b.textContent === "Confirm and create review").click();
  await waitFor(() => xw.document.querySelector("#proto-rqs"), 15000, "created from existing");
  xw.close();
  await Zotero.Promise.delay(400);
  const exsSaved = (await A.findReview(libraryID, ex.key)).review.config;
  const xtoday = new Date().toISOString().slice(0, 10);
  ok("the checked sources are saved with the review", exsSaved.sources["Scopus export"] && exsSaved.sources["Scopus export"].query === "TITLE-ABS-KEY(spad)"
    && exsSaved.sources["Scopus export"].reported === 2 && exsSaved.sources["Scopus export"].date === xtoday && exsSaved.sources["Citation searching"].type === "citation"
    && exsSaved.protocol.rqs.length === 1 && exsSaved.sourceMode === "subcollection", { sources: exsSaved.sources, rqs: exsSaved.protocol.rqs });
  ok("notes written while checking a source are saved with it", exsSaved.sources["Scopus export"].notes === "Exported by a colleague in 2025." && exsSaved.sources["Citation searching"].notes === "",
    exsSaved.sources);

  // a review that treated the whole collection as one search switches to subcollections on import
  const sc = await mkColl("One search start");
  const loose = new Zotero.Item("journalArticle");
  loose.libraryID = libraryID;
  loose.setField("title", "A record already in the collection");
  loose.setCollections([sc.id]);
  await loose.saveTx();
  const scCfg = Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "One search", code: "os", collectionKey: sc.key }), { sourceMode: "single", singleSource: "IEEE Xplore" }));
  scCfg.sources["IEEE Xplore"] = { type: "database", reported: 1, date: "2026-11-01", query: "spad" };
  scCfg.protocol.rqs = [{ id: "RQ1", text: "q" }];
  scCfg.protocol.registeredAt = new Date().toISOString();
  await A.saveReview(libraryID, scCfg, null, null);
  const sw = Zotero.PrismaPipeline.openReview(win, libraryID, sc.key);
  await waitFor(() => sw.document && sw.document.querySelector("#steps .step") && /Identified 1/.test(sw.document.getElementById("pipeline").textContent), 15000, "one-search review");
  sw.document.querySelector('#steps button[data-tab="sources"]').click();
  await waitFor(() => sw.document.querySelector(".imp-grid"), 8000, "import form (registered)");
  ok("a registered protocol is not reported as unregistered", ![...sw.document.querySelectorAll(".callout b")].some((b) => /protocol is not registered/.test(b.textContent)));
  const swLog = spyProgress(sw);
  const pending = sw.importSearch({ path: bf2, source: "Web of Science", query: "TS=(spad)", date: "2026-12-03", hits: null });
  await waitFor(() => sw.document.querySelector(".modal"), 5000, "switch modal");
  ok("switching to subcollections asks first", /Switch to one subcollection per database/.test(sw.document.querySelector(".modal").textContent));
  sw.document.querySelector(".modal .btn.primary").click();
  await pending;
  ok("the progress bar shows the records moving into their subcollection first", progressDone(swLog[0]) && /^Moving 1 record into /.test(steps(swLog[0])[0] || ""), swLog[0]);
  await waitFor(() => /Identified 3/.test(sw.document.getElementById("pipeline").textContent), 8000, "identified 3 after switch").catch(() => {});
  const subs = Object.fromEntries(sc.getChildCollections(false, false).map((c) => [c.name, c.getChildItems(false, false).length]));
  ok("the loose record moves to a subcollection named after the one search", subs["IEEE Xplore"] === 1 && subs["Web of Science"] === 2 && !sc.getChildItems(false, false).some((it) => it.isRegularItem()), subs);
  ok("both sources are counted after the switch", /Identified 3/.test(sw.document.getElementById("pipeline").textContent), sw.document.getElementById("pipeline").textContent);
  // a source typed by hand (no file imported) takes notes in the Sources table
  const ieeeRow = () => [...sw.document.querySelectorAll("table.data tbody tr")].find((tr) => tr.querySelector(".source-name") && tr.querySelector(".source-name").textContent === "IEEE Xplore");
  const ieeeBtn = ieeeRow() && [...ieeeRow().querySelectorAll("button")].find((b) => /Search and notes/.test(b.textContent));
  ok("a typed source offers its search string and notes", !!ieeeBtn, ieeeRow() && ieeeRow().textContent);
  ieeeBtn.click();
  await waitFor(() => sw.document.querySelector("tr.query-row textarea.slog-notes-in"), 5000, "source notes box");
  const srcNotes = sw.document.querySelector("tr.query-row textarea.slog-notes-in");
  ok("the typed source's search string is shown beside the notes box", sw.document.querySelector("tr.query-row textarea.mono").value === "spad");
  srcNotes.value = "The website reported 61 results; 8 were patents, removed before exporting.";
  srcNotes.dispatchEvent(new sw.Event("change"));
  const swState = [srcNotes.isConnected, sw.document.getElementById("save-state").textContent];
  sw.close();
  await Zotero.Promise.delay(300);
  const scSaved = (await A.findReview(libraryID, sc.key)).review.config;
  ok("the typed search details of the one search are kept", scSaved.sourceMode === "subcollection" && scSaved.sources["IEEE Xplore"].query === "spad", scSaved.sources);
  ok("notes on a typed source are saved", scSaved.sources["IEEE Xplore"].notes === "The website reported 61 results; 8 were patents, removed before exporting.", [scSaved.sources["IEEE Xplore"], swState]);
  ok("an imported search with no name typed is named after its file", scSaved.searches.length === 1 && scSaved.searches[0].name === "wos", scSaved.searches);

  // ---- review types: a scoping review with PCC chosen on creation, then changed to a narrative review
  const tc = await mkColl("Scoping start");
  const tw = Zotero.PrismaPipeline.openReview(win, libraryID, tc.key);
  await waitFor(() => tw.document && tw.document.querySelector(".create .type-card"), 15000, "create form with review types");
  const tcards = () => [...tw.document.querySelectorAll(".create .type-card")];
  const fwText = () => tw.document.querySelector(".create .fw-pick .dd").textContent;
  tcards().find((c) => c.dataset.type === "scoping").click();
  await Zotero.Promise.delay(200);
  const tflow = tw.document.querySelector(".create .flow-preview").textContent;
  ok("choosing a scoping review selects PCC and renames the review and its steps", /PCC/.test(fwText())
    && tcards().find((c) => c.dataset.type === "scoping").getAttribute("aria-checked") === "true"
    && tw.document.querySelectorAll(".create textarea[data-element]").length === 3
    && / scoping review$/.test(tw.document.querySelector(".create .grid2 input[type=text]").value)
    && /Data charting/.test(tflow) && /PRISMA-ScR report/.test(tflow), [fwText(), tflow, tw.document.querySelector(".create .grid2 input[type=text]").value]);
  const tconcept = tw.document.querySelector('.create textarea[data-element="concept"]');
  tconcept.value = "Single-photon depth sensing";
  tconcept.dispatchEvent(new tw.Event("input"));
  const trq = tw.document.querySelector('.create textarea[data-rq="0"]');
  trq.value = "How is single-photon depth sensing evaluated on mobile robots?";
  trq.dispatchEvent(new tw.Event("input"));
  [...tw.document.querySelectorAll(".create button")].find((b) => b.textContent === "Confirm and create review").click();
  await waitFor(() => tw.document.querySelector("#proto-question"), 15000, "scoping protocol");
  await Zotero.Promise.delay(300);
  const stepNames = () => [...tw.document.querySelectorAll("#steps .step-label")].map((x) => x.textContent);
  ok("the steps carry the scoping review's names", stepNames()[5] === "Data charting" && stepNames()[6] === "PRISMA-ScR report", stepNames());
  ok("the protocol shows the type and the PCC elements, with the concept written on creation",
    /Scoping review/.test(tw.document.querySelector("#proto-type").textContent)
    && tw.document.querySelectorAll("#proto-question textarea[data-element]").length === 3
    && tw.document.querySelector('#proto-question textarea[data-element="concept"]').value === "Single-photon depth sensing");
  ok("the guidance follows PRISMA-ScR and links the JBI protocol guidance", /Guidance · PRISMA-ScR/.test(tw.document.querySelector(".guidance-card").textContent)
    && !!tw.document.querySelector('.guidance-card .chip[data-guide="jbiProtocol"]') && !!tw.document.querySelector('#proto-question .chip[data-guide="jbiScoping"]'));
  ok("the registration checklist counts the PCC elements", /PCC\s*1 of 3/.test(tw.document.querySelector("#reg-card").textContent), tw.document.querySelector("#reg-card").textContent);
  ok("the scoping defaults are in place", [...tw.document.querySelectorAll("#proto-ic .crit-id")].map((e) => e.textContent).join() === "IC1,IC2,IC3"
    && /Any type of evidence/.test(tw.document.querySelector("#proto-ic").textContent));
  ok("the guidance menu starts with PRISMA-ScR", tw.guidanceMenuItems()[0].head === "Scoping review · PRISMA-ScR", tw.guidanceMenuItems()[0]);
  tw.document.querySelector('#steps button[data-tab="ta"]').click();
  await Zotero.Promise.delay(300);
  ok("a scoping review screens only after registering", !!tw.document.querySelector(".locked-view") && /registers its protocol/.test(tw.document.querySelector(".locked-view").textContent)
    && tw.document.querySelector('#steps button[data-tab="ta"]').classList.contains("locked"));
  tw.document.querySelector('#steps button[data-tab="extract"]').click();
  await Zotero.Promise.delay(300);
  ok("data charting starts with the charting fields", /Data charting form/.test(tw.document.querySelector(".page-head h2").textContent)
    && [...tw.document.querySelectorAll(".xf-list input[data-field-name]")].map((i) => i.value).join("|") === "Type of evidence source|Country or setting|Key findings related to the review questions",
    [...tw.document.querySelectorAll(".xf-list input[data-field-name]")].map((i) => i.value));
  tw.document.querySelector('#steps button[data-tab="report"]').click();
  await Zotero.Promise.delay(300);
  ok("the report is the PRISMA-ScR report", tw.document.querySelector(".page-head h2").textContent === "PRISMA-ScR report");

  // the type changes until registration: untouched defaults follow it, a filled framework stays
  tw.document.querySelector('#steps button[data-tab="protocol"]').click();
  await Zotero.Promise.delay(300);
  await tw.changeReviewType("narrative");
  await Zotero.Promise.delay(300);
  ok("a narrative review gets its own default criteria; the filled PCC stays", [...tw.document.querySelectorAll("#proto-ic .crit-id")].map((e) => e.textContent).join() === "IC1,IC2"
    && /PCC/.test(tw.document.querySelector("#proto-framework").textContent), [...tw.document.querySelectorAll("#proto-ic .crit-id")].map((e) => e.textContent));
  ok("a narrative review screens without registering", !tw.document.querySelector('#steps button[data-tab="ta"]').classList.contains("locked")
    && /registration optional/.test(tw.document.querySelector('#steps button[data-tab="protocol"]').textContent)
    && /Screening is open/.test(tw.document.querySelector("#reg-card").textContent), tw.document.querySelector('#steps button[data-tab="protocol"]').textContent);
  ok("its steps and guidance follow the type", stepNames()[5] === "Data extraction" && stepNames()[6] === "Report"
    && /Guidance · SANRA/.test(tw.document.querySelector(".guidance-card").textContent), stepNames());
  // switching the framework drops an element with text, after asking
  const fwSwitch = tw.changeFramework("pico");
  await waitFor(() => tw.document.querySelector(".modal"), 5000, "framework modal");
  ok("switching to a framework without the concept asks first", /Concept has text/.test(tw.document.querySelector(".modal").textContent), tw.document.querySelector(".modal").textContent);
  tw.document.querySelector(".modal .btn.primary").click();
  await fwSwitch;
  await Zotero.Promise.delay(300);
  ok("PICO replaces PCC; the population is kept", tw.document.querySelectorAll("#proto-question textarea[data-element]").length === 4
    && /PICO/.test(tw.document.querySelector("#proto-framework").textContent));
  tw.document.querySelector('#steps button[data-tab="ta"]').click();
  await Zotero.Promise.delay(300);
  ok("title/abstract screening opens without a registered protocol", !tw.document.querySelector(".locked-view") && !!tw.document.querySelector("#search-ta"));
  tw.close();
  await Zotero.Promise.delay(400);
  const tSaved = (await A.findReview(libraryID, tc.key)).review;
  ok("the type and the framework are saved in the review note", tSaved && tSaved.config.protocol.reviewType === "narrative" && tSaved.config.protocol.framework === "pico"
    && tSaved.config.extraction.fields.length === 0 && /Literature review \(narrative\), review code/.test(tSaved.note.getNote()) && /following SANRA/.test(tSaved.note.getNote()),
    tSaved && { type: tSaved.config.protocol.reviewType, fw: tSaved.config.protocol.framework, fields: tSaved.config.extraction.fields.length });

  // a review saved by 1.1.0 (PICO only, no review type) opens as a systematic review with its PICO
  const lc = await mkColl("Saved by 1.1.0");
  const legacy = JSON.parse(JSON.stringify(Core.defaultConfig({ name: "Old review", code: "old", collectionKey: lc.key })));
  delete legacy.protocol.reviewType;
  delete legacy.protocol.framework;
  delete legacy.protocol.elements;
  legacy.protocol.pico = { p: "Legged robots", i: "SPAD lidar", c: "", o: "Depth error" };
  legacy.protocol.rqs = [{ id: "RQ1", text: "q" }];
  legacy.protocol.registeredAt = "2026-12-01T10:00:00.000Z";
  ok("the 1.1.0 note has no review type or framework", !/"reviewType"|"framework"/.test(Core.renderReviewNote(legacy, null)));
  await A.saveReview(libraryID, legacy, null, null);
  const lw2 = Zotero.PrismaPipeline.openReview(win, libraryID, lc.key);
  await waitFor(() => lw2.document && lw2.document.querySelector("#steps .step"), 15000, "1.1.0 review");
  lw2.document.querySelector('#steps button[data-tab="protocol"]').click();
  await waitFor(() => lw2.document.querySelector("#proto-question"), 8000, "1.1.0 protocol");
  const statics = [...lw2.document.querySelectorAll("#proto-question .crit-static")].map((x) => x.textContent);
  ok("a 1.1.0 review opens as a systematic review with its PICO", statics[0] === "Systematic review" && statics[1] === "PICO"
    && statics[2] === "Legged robots" && statics[5] === "Depth error" && lw2.document.querySelector(".page-head h2").textContent === "Review protocol", statics);
  ok("its screening stays open (registered)", !lw2.document.querySelector('#steps button[data-tab="ta"]').classList.contains("locked"));
  lw2.close();
  await Zotero.Promise.delay(300);

  // ---- the PRISMA column in Zotero's item list: colour, label and cited criteria
  const pcol = Zotero.ItemTreeManager.getCustomColumns().find((c) => c.pluginID === "zotero-prisma@n0t1cs.github.io");
  ok("the PRISMA column is registered", !!pcol);
  if (pcol) {
    // the column shows the review of the collection in view
    Zotero.PrismaPipeline.invalidate(libraryID);
    await win.ZoteroPane.collectionsView.selectCollection(root.id);
    await Zotero.Promise.delay(600);
    const cellFor = (item) => pcol.renderCell(0, pcol.dataProvider(item, pcol.dataKey), { className: "test" }, false, win.document);
    const inc = cellFor(I.A); // st: ft include IC1,IC2
    const badge = inc.firstElementChild;
    ok("an included record: green badge and its criteria", badge && /Included/.test(badge.textContent) && /22, 163, 74/.test(badge.style.background)
      && inc.children[1] && inc.children[1].textContent === "IC1 IC2", inc.outerHTML);
    const exc = cellFor(I.F); // st: ft exclude EC2
    ok("an excluded record: red badge and its criterion", /220, 38, 38/.test(exc.firstElementChild.style.background) && exc.children[1].textContent === "EC2", exc.outerHTML);
    await A.applyFields([I.G.id], "st", { ta: "maybe", "ta-reason": null });
    ok("a maybe: yellow badge", /234, 179, 8/.test(cellFor(I.G).firstElementChild.style.background), cellFor(I.G).outerHTML);
    await A.applyFields([I.G.id], "st", { ta: null, "ta-reason": null, label: ["Indoor"] });
    const und = cellFor(I.G);
    ok("an undecided record of the review: no colour", und.firstElementChild && /Undecided/.test(und.textContent) && !und.firstElementChild.style.background, und.outerHTML);
    ok("with a review in view, a record with no decision in it: undecided", /Undecided/.test(cellFor(loose).textContent), cellFor(loose).outerHTML);
    // the review list is cached per library; a cold cache fills in the background, then the tooltip has the texts
    cellFor(I.A);
    await Zotero.Promise.delay(800);
    const inc2 = cellFor(I.A);
    ok("the tooltip spells out each criterion", /IC2: Relevant outcome/.test(inc2.title), inc2.title);
    await win.ZoteroPane.collectionsView.selectCollection(ec.id);
    await Zotero.Promise.delay(600);
    ok("in another review's collection, that review's decision is shown, not this one's", /Undecided/.test(cellFor(I.A).textContent) && !cellFor(I.A).firstElementChild.style.background, cellFor(I.A).outerHTML);
    await win.ZoteroPane.collectionsView.selectLibrary(libraryID);
    await Zotero.Promise.delay(600);
    ok("in the library, with no review in view: an untagged item is empty, a tagged one shows its review", cellFor(loose).childElementCount === 0 && /Included/.test(cellFor(I.A).textContent), [cellFor(loose).outerHTML, cellFor(I.A).textContent]);
    const view = win.ZoteroPane.itemsView;
    const shown = view && view._getColumns ? view._getColumns().find((c) => c.dataKey === pcol.dataKey) : null;
    ok("the column is shown by default in a collection", shown && !shown.hidden, shown && { hidden: shown.hidden });
  }

  // Menus, as a click runs them: Zotero renders plugin menus through MenuManager when the popup
  // opens, and Zotero 11 (Firefox 153) renamed Node.ownerGlobal, which the commands used.
  {
    for (const w of Services.wm.getEnumerator("zotero:prisma-review")) w.close();
    await Zotero.Promise.delay(300);
    await win.ZoteroPane.collectionsView.selectCollection(root.id);
    await Zotero.Promise.delay(600);
    const popup = win.document.getElementById("menu_ToolsPopup");
    popup.dispatchEvent(new win.Event("popupshowing"));
    const mi = await waitFor(() => popup.querySelector('menuitem[data-l10n-id="zprisma-menu-tools"]'), 5000, "Tools menu item").catch(() => null);
    ok("the Tools menu shows the plugin's items", !!mi && !!popup.querySelector('menuitem[data-l10n-id="zprisma-menu-new-review"]'));
    if (mi) {
      ok("a menu item finds its window (documentGlobal on Zotero 11, ownerGlobal before)",
        (mi.documentGlobal || mi.ownerGlobal) === win, { documentGlobal: typeof mi.documentGlobal, ownerGlobal: typeof mi.ownerGlobal });
      mi.doCommand();
      const key = `${libraryID}/${root.key}`;
      const opened = await waitFor(() => [...Services.wm.getEnumerator("zotero:prisma-review")].find((w) => w.prismaScopeKey === key), 10000, "review window").catch(() => null);
      ok('Tools → "Literature Review for Selected Collection…" opens its review', !!opened);
      if (opened) {
        opened.close();
        const again = Zotero.PrismaPipeline.openReview(win, libraryID, root.key);
        ok("reopening a review while its window closes opens a new window", again && again !== opened && !again.closed);
        await waitFor(() => again.document && again.document.readyState === "complete", 15000, "reopened window").catch(() => {});
        again.close();
      }
    }
    popup.dispatchEvent(new win.Event("popuphidden"));
  }

  // Finding PDFs: the bar follows Zotero's "findFile" progress queue. Zotero's finder is replaced by one
  // that works through the same queue without the network.
  {
    const fw = Zotero.PrismaPipeline.openReview(win, libraryID, root.key);
    await waitFor(() => fw.document && fw.document.querySelector('#steps button[data-tab="ft"]'), 15000, "review window (PDFs)");
    fw.document.querySelector('#steps button[data-tab="ft"]').click();
    const findBtn = await waitFor(() => [...fw.document.querySelectorAll("button")].find((b) => b.textContent === "Find available PDFs" && !b.disabled), 8000, "Find available PDFs").catch(() => null);
    const realFind = Zotero.Attachments.addAvailableFiles;
    let asked = 0;
    Zotero.Attachments.addAvailableFiles = async (items) => {
      asked = items.length;
      const q = Zotero.ProgressQueues.get("findFile") || Zotero.ProgressQueues.create({ id: "findFile", title: "pane.items.menu.findAvailableFile", columns: ["general.item", "attachment.fullText"] });
      for (const it of items) q.addRow(it);
      for (const it of items) {
        await Zotero.Promise.delay(400);
        q.updateRow(it.id, Zotero.ProgressQueue.ROW_FAILED, "");
      }
    };
    const pdfLog = spyProgress(fw);
    try {
      if (findBtn) {
        findBtn.click();
        await waitFor(() => pdfLog[0] && pdfLog[0].closed, 20000, "PDF progress closed").catch(() => {});
      }
    } finally {
      Zotero.Attachments.addAvailableFiles = realFind;
    }
    const counts = pdfLog[0] ? pdfLog[0].updates.map((u) => /^(\d+) of (\d+) records? checked/.exec(u.detail || "")).filter(Boolean).map((m) => [+m[1], +m[2]]) : [];
    ok("finding PDFs shows a progress bar that counts the records checked, ending at 100%", !!findBtn && asked >= 2 && progressDone(pdfLog[0])
      && counts.some(([a, b]) => a > 0 && a < b) && counts.some(([a, b]) => a === b && b === asked) && !fw.document.querySelector(".progress-back"),
      { asked, log: pdfLog[0] });
    fw.close();
  }

  // R + 1–9: the number keys tick the research questions the record answers
  {
    const kc = await mkColl("Keys test");
    const kItems = [];
    for (const t of ["Keys record A", "Keys record B", "Keys record C"]) kItems.push(await mkItem(t, { colls: [kc] }));
    const kCfg = Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "Keys test", code: "kt", collectionKey: kc.key }), {
      sourceMode: "single", singleSource: "Scopus",
      protocol: {
        objective: "Keys",
        rqs: [{ id: "RQ1", text: "First question" }, { id: "RQ2", text: "Second question" }, { id: "RQ3", text: "Third question" }],
        include: [{ id: "IC1", text: "Primary study" }, { id: "IC2", text: "Relevant outcome" }],
        exclude: [{ id: "EC1", text: "Not primary" }],
        registeredAt: new Date().toISOString(),
      },
    }));
    await A.saveReview(libraryID, kCfg, null, null);
    const kw = Zotero.PrismaPipeline.openReview(win, libraryID, kc.key);
    await waitFor(() => kw.document && kw.document.querySelector('#steps button[data-tab="ta"]'), 15000, "keys review");
    kw.document.querySelector('#steps button[data-tab="ta"]').click();
    await waitFor(() => kw.document.querySelector("#detail-ta .tagbox"), 8000, "keys detail");
    const kpress = (k) => kw.document.dispatchEvent(new kw.KeyboardEvent("keydown", { key: k, bubbles: true }));
    const tagsOfK = (it) => it.getTags().map((t) => t.tag).filter((t) => t.startsWith("prisma:kt:")).sort();
    const first = Number(kw.document.querySelector("#list-ta .rec.current").dataset.id);
    const itA = Zotero.Items.get(first);
    // I, 1, R, 1, 3, Enter
    kpress("i");
    await Zotero.Promise.delay(200);
    kpress("1");
    await Zotero.Promise.delay(150);
    kpress("r");
    await Zotero.Promise.delay(200);
    const modeOn = kw.document.querySelector("#detail-ta .tagbox.rq-keys");
    const numbers = modeOn ? [...modeOn.querySelectorAll(".tg.rq kbd")].map((x) => x.textContent).join() : "";
    ok("R numbers the research questions and dims the open criteria picker", !!modeOn && numbers === "1,2,3"
      && !!kw.document.querySelector(".picker.include.dimmed"), { numbers });
    kpress("1");
    kpress("3");
    kpress("Enter");
    await waitFor(() => tagsOfK(itA).includes("prisma:kt:ta=include"), 8000, "include after R").catch(() => {});
    await Zotero.Promise.delay(400);
    ok("I 1 R 1 3 Enter: included citing IC1, answering RQ1 and RQ3",
      JSON.stringify(tagsOfK(itA)) === JSON.stringify(["prisma:kt:rq=RQ1", "prisma:kt:rq=RQ3", "prisma:kt:ta-reason=IC1", "prisma:kt:ta=include"]), tagsOfK(itA));
    const second = Number((kw.document.querySelector("#list-ta .rec.current") || { dataset: {} }).dataset.id);
    ok("…then the next record opens, with the number keys back on the criteria", second && second !== first
      && !kw.document.querySelector("#detail-ta .tagbox.rq-keys"), { first, second });
    // R, 2, Esc without a decision: only the research question; R no longer excludes
    const itB = Zotero.Items.get(second);
    kpress("r");
    await Zotero.Promise.delay(150);
    kpress("2");
    await waitFor(() => tagsOfK(itB).includes("prisma:kt:rq=RQ2"), 5000, "RQ2 by key").catch(() => {});
    kpress("Escape");
    await Zotero.Promise.delay(300);
    ok("R 2 Esc ticks RQ2 and decides nothing", JSON.stringify(tagsOfK(itB)) === JSON.stringify(["prisma:kt:rq=RQ2"])
      && !kw.document.querySelector("#detail-ta .tagbox.rq-keys") && !kw.document.querySelector(".picker"), tagsOfK(itB));
    // with the include picker open: R 2 R back to criteria, 2 ticks IC2; the same key again unticks
    kpress("i");
    await Zotero.Promise.delay(200);
    kpress("r");
    await Zotero.Promise.delay(150);
    kpress("2");
    await waitFor(() => !tagsOfK(itB).includes("prisma:kt:rq=RQ2"), 5000, "RQ2 untick").catch(() => {});
    kpress("r");
    await Zotero.Promise.delay(150);
    kpress("2");
    await Zotero.Promise.delay(200);
    const picked = [...kw.document.querySelectorAll(".picker .opt.on .opt-id")].map((x) => x.textContent).join();
    ok("in the picker, R 2 unticks RQ2 and R goes back: 2 then ticks IC2", picked === "IC2" && !tagsOfK(itB).some((t) => /rq=/.test(t))
      && !tagsOfK(itB).some((t) => /ta=/.test(t)), { picked, tags: tagsOfK(itB) });
    kpress("Escape");
    kw.close();
  }

  // C: the record's citation as BibTeX in a popup; corrections update the Zotero item, Undo puts it back
  {
    const cc = await mkColl("Citation test");
    const ci = new Zotero.Item("journalArticle");
    ci.libraryID = libraryID;
    for (const [k, val] of Object.entries({ title: "Drone-based thermal inspection of turbine blades", date: "2016-05-12", publicationTitle: "Wind Energy",
      volume: "19", issue: "4", pages: "611-620", DOI: "10.1002/we.0001", ISSN: "1095-4244", journalAbbreviation: "Wind Energ." })) ci.setField(k, val);
    ci.setCreators([{ firstName: "Ana", lastName: "Silva", creatorType: "author" }, { firstName: "Tom", lastName: "Berg", creatorType: "author" }]);
    ci.setCollections([cc.id]);
    for (const t of ["lidar", "prisma:ct:ta=include", "prisma:ct:ta-reason=IC1"]) ci.addTag(t);
    await ci.saveTx();
    const cCfg = Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "Citation test", code: "ct", collectionKey: cc.key }), {
      sourceMode: "single", singleSource: "Scopus",
      protocol: {
        objective: "Citations", rqs: [{ id: "RQ1", text: "Question" }],
        include: [{ id: "IC1", text: "Primary study" }], exclude: [{ id: "EC1", text: "Not primary" }],
        registeredAt: new Date().toISOString(),
      },
    }));
    await A.saveReview(libraryID, cCfg, null, null);
    const cw = Zotero.PrismaPipeline.openReview(win, libraryID, cc.key);
    await waitFor(() => cw.document && cw.document.querySelector('#steps button[data-tab="ta"]'), 15000, "citation review");
    cw.document.querySelector('#steps button[data-tab="ta"]').click();
    await waitFor(() => cw.document.querySelector("#side-ta .facet"), 8000, "citation TA");
    [...cw.document.querySelectorAll("#side-ta .facet")].find((b) => b.querySelector(".facet-label").textContent === "All").click();
    await waitFor(() => cw.document.querySelector(`#list-ta .rec[data-id="${ci.id}"]`), 5000, "citation record");
    cw.document.querySelector(`#list-ta .rec[data-id="${ci.id}"]`).click();
    await Zotero.Promise.delay(300);
    ok("the record shows a Citation button, and a link to add the missing abstract",
      !!cw.document.querySelector("#detail-ta .cite-chip") && /Add it in the citation/.test(cw.document.querySelector("#detail-ta .d-abstract").textContent));
    const cpress = (k, o = {}) => cw.document.dispatchEvent(new cw.KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true }, o)));
    const settled = () => waitFor(() => { const b = cw.document.querySelector(".cite-changes"); return b && !b.classList.contains("stale") && b.textContent; }, 8000, "citation check");
    const okBtn = () => cw.document.querySelector(".cite-modal .modal-actions .btn.primary");
    const ctext = () => cw.document.querySelector(".cite-modal textarea.bibtex");
    const paste = async (text) => {
      ctext().value = text;
      ctext().dispatchEvent(new cw.Event("input", { bubbles: true }));
      await Zotero.Promise.delay(450);
      await settled();
    };
    const rowKeys = () => [...cw.document.querySelectorAll(".cite-diff tr")].map((t) => t.dataset.key);
    cpress("c");
    await waitFor(() => ctext(), 8000, "citation popup");
    await settled();
    const bib = ctext().value;
    ok("C opens the record as BibTeX: Zotero's export, an empty abstract slot, no tags (they hold the decisions)",
      /^@article\{/.test(bib) && /author = \{Silva, Ana and Berg, Tom\}/.test(bib) && /abstract = \{\}/.test(bib) && !/keywords|prisma:|lidar/.test(bib), bib);
    ok("…unchanged, it matches the record and Update is off (no change from the date or page dashes)",
      /already matches/.test(cw.document.querySelector(".cite-changes").textContent) && okBtn().disabled, cw.document.querySelector(".cite-changes").textContent);
    await paste("@article{silva2016,\n author = {Silva, Ana and Berg, Tom and Okafor, Jo},\n title = {Drone-based thermal inspection of turbine blades},\n"
      + " journal = {Wind Energy},\n year = {2016},\n month = may,\n pages = {611--620},\n doi = {10.1002/we.1888},\n"
      + " abstract = {Thermal cameras on drones find blade defects. We report 41 inspections, with 95\\% detection.}\n}");
    ok("a pasted publisher entry lists only what differs: authors, DOI, abstract", JSON.stringify(rowKeys()) === JSON.stringify(["creators", "field:DOI", "field:abstractNote"])
      && okBtn().textContent === "Update record (3)", { rows: rowKeys(), ok: okBtn().textContent });
    cw.document.querySelector('.cite-diff tr[data-key="field:DOI"] input').click();
    await Zotero.Promise.delay(100);
    ok("unticking a row leaves it out", okBtn().textContent === "Update record (2)", okBtn().textContent);
    okBtn().click();
    await waitFor(() => Zotero.Items.get(ci.id).getField("abstractNote"), 8000, "citation update").catch(() => {});
    const after = Zotero.Items.get(ci.id);
    ok("Update writes the ticked fields to Zotero; the DOI and every tag are kept",
      after.getField("abstractNote") === "Thermal cameras on drones find blade defects. We report 41 inspections, with 95% detection."
      && after.getCreators().length === 3 && after.getField("DOI") === "10.1002/we.0001"
      && JSON.stringify(after.getTags().map((t) => t.tag).sort()) === JSON.stringify(["lidar", "prisma:ct:ta-reason=IC1", "prisma:ct:ta=include"]),
      { abstract: after.getField("abstractNote"), creators: after.getCreators().length, doi: after.getField("DOI"), tags: after.getTags() });
    await Zotero.Promise.delay(300);
    ok("…and the record on screen shows the new abstract and authors", /Thermal cameras/.test(cw.document.querySelector("#detail-ta .d-abstract").textContent)
      && /Okafor/.test(cw.document.querySelector("#detail-ta .art-authors").textContent), cw.document.querySelector("#detail-ta .art-authors")?.textContent);
    cpress("z", { ctrlKey: true });
    await waitFor(() => !Zotero.Items.get(ci.id).getField("abstractNote"), 8000, "citation undo").catch(() => {});
    ok("Ctrl+Z puts the record back", !Zotero.Items.get(ci.id).getField("abstractNote") && Zotero.Items.get(ci.id).getCreators().length === 2);
    // a conference paper: the type change is offered, off by default; ticked, the fields follow the new type
    cpress("c");
    await waitFor(() => ctext(), 8000, "citation popup 2");
    await settled();
    await paste("@inproceedings{silva2016c,\n author = {Silva, Ana and Berg, Tom},\n title = {Drone-based thermal inspection of turbine blades},\n"
      + " booktitle = {Proceedings of Wind Europe 2016},\n year = {2016}\n}");
    const typeRow = cw.document.querySelector('.cite-diff tr[data-key="itemType"]');
    ok("another entry type is offered as a type change, off by default, naming the fields it drops",
      !!typeRow && !typeRow.querySelector("input").checked && /Drops Journal Abbr/.test(typeRow.textContent) && okBtn().textContent === "Update record (1)", { rows: rowKeys(), type: typeRow?.textContent });
    typeRow.querySelector("input").click();
    await Zotero.Promise.delay(200);
    await settled();
    ok("ticked, the venue maps to the conference paper's Proceedings Title", rowKeys().includes("field:proceedingsTitle") && okBtn().textContent === "Update record (2)", rowKeys());
    okBtn().click();
    await waitFor(() => Zotero.Items.get(ci.id).itemTypeID === Zotero.ItemTypes.getID("conferencePaper"), 8000, "type change").catch(() => {});
    ok("Update changes the type", Zotero.Items.get(ci.id).itemTypeID === Zotero.ItemTypes.getID("conferencePaper")
      && Zotero.Items.get(ci.id).getField("proceedingsTitle") === "Proceedings of Wind Europe 2016");
    cpress("z", { ctrlKey: true });
    await waitFor(() => Zotero.Items.get(ci.id).itemTypeID === Zotero.ItemTypes.getID("journalArticle"), 8000, "type undo").catch(() => {});
    const back = Zotero.Items.get(ci.id);
    ok("…and Undo restores the journal article with every field", back.itemTypeID === Zotero.ItemTypes.getID("journalArticle")
      && back.getField("issue") === "4" && back.getField("journalAbbreviation") === "Wind Energ." && back.getField("publicationTitle") === "Wind Energy",
      { type: back.itemType, issue: back.getField("issue"), abbr: back.getField("journalAbbreviation"), pub: back.getField("publicationTitle") });
    // not BibTeX
    cpress("c");
    await waitFor(() => ctext(), 8000, "citation popup 3");
    await settled();
    await paste("Silva A, Berg T. Drone-based thermal inspection. Wind Energy 2016.");
    ok("text that is not BibTeX: says so, Update stays off", /No BibTeX entry found/.test(cw.document.querySelector(".cite-changes").textContent) && okBtn().disabled);
    cpress("Escape");
    await Zotero.Promise.delay(200);
    // full text: Attach file… puts the picked file on the record
    cw.document.querySelector('#steps button[data-tab="ft"]').click();
    await waitFor(() => cw.document.querySelector(`#list-ft .rec[data-id="${ci.id}"]`), 8000, "citation FT record");
    cw.document.querySelector(`#list-ft .rec[data-id="${ci.id}"]`).click();
    await Zotero.Promise.delay(300);
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"];
    let pdf = "%PDF-1.4\n";
    const offs = [];
    objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const pdfPath = PathUtils.join(Zotero.getTempDirectory().path, `lr-fulltext-${Date.now()}.pdf`);
    await IOUtils.writeUTF8(pdfPath, pdf);
    cw.pickFullTextFile = async () => pdfPath;
    const attachBtn = [...cw.document.querySelectorAll("#detail-ft .filecard button")].find((b) => /Attach file/.test(b.textContent));
    ok("full text: the empty file card offers Attach file…", !!attachBtn);
    if (attachBtn) attachBtn.click();
    await waitFor(() => Zotero.Items.get(ci.id).getAttachments().length === 1, 10000, "attach").catch(() => {});
    await Zotero.Promise.delay(400);
    ok("Attach file… adds the PDF to the record and the card says so", Zotero.Items.get(ci.id).getAttachments().length === 1
      && /PDF attached/.test(cw.document.querySelector("#detail-ft .filecard").textContent), cw.document.querySelector("#detail-ft .filecard")?.textContent);
    cw.close();
  }

  // ---- the review note survives Zotero's note editor, which saves its own copy of a note it shows
  {
    const gc = await mkColl("Note editor race");
    const objective = async (id) => {
      const cfg = Core.parseReviewNote(await Zotero.DB.valueQueryAsync("SELECT note FROM itemNotes WHERE itemID=?", [id]));
      return cfg ? cfg.protocol.objective : null;
    };
    const settle = async (id, want, ms = 4000) => {
      const t = Date.now();
      let v;
      while (Date.now() - t < ms) {
        v = await objective(id);
        if (v === want) return v;
        await Zotero.Promise.delay(100);
      }
      return v;
    };
    const editorSave = (note, html) => Zotero.DB.executeTransaction(async () => {
      note.setNote(html);
      await note.save({ notifierData: { noteEditorID: "selftest-editor" } });
    });
    const gCfg = Core.normalizeConfig(Core.defaultConfig({ name: "Race", code: "race", collectionKey: gc.key }));
    gCfg.protocol.objective = "v1";
    const gNote = await A.saveReview(libraryID, gCfg, null, null);
    const html1 = gNote.getNote();
    ok("a review note is written and read back", await objective(gNote.id) === "v1");

    // 1. a write Zotero's cache took but the database did not: a note-editor save running at the
    //    same time clears the pending change (seen in a real run), so this save writes nothing
    gNote.saveTx = async function () {
      delete this.saveTx;
      this._clearChanged("note");
      return false;
    };
    gCfg.protocol.objective = "v2";
    let err = null;
    await A.saveReview(libraryID, gCfg, null, gNote).catch((e) => { err = e; });
    ok("a write cleared by a concurrent note-editor save is detected and written again", !err && await objective(gNote.id) === "v2", [err && String(err), await objective(gNote.id)]);
    delete gNote.saveTx;

    // 2. the note editor, still holding an older copy, writes it back after the review's save
    gCfg.protocol.objective = "v3";
    await A.saveReview(libraryID, gCfg, null, gNote);
    await editorSave(gNote, html1.replace(/<(\/?)b>/g, "<$1strong>"));
    ok("an older copy written back by the note editor is replaced by the review's", await settle(gNote.id, "v3") === "v3", await objective(gNote.id));

    // 3. the note editor rewriting the note's readable part keeps it: the review settings are the same
    await Zotero.Promise.delay(300);
    await editorSave(gNote, gNote.getNote().replace("<h1>", "<p>My comment</p><h1>"));
    await Zotero.Promise.delay(1000);
    const withComment = await Zotero.DB.valueQueryAsync("SELECT note FROM itemNotes WHERE itemID=?", [gNote.id]);
    ok("an edit of the note's readable text in the note editor is kept", /My comment/.test(withComment) && await objective(gNote.id) === "v3");

    // 4. a change from elsewhere (a sync, another plugin), not the note editor, is not undone
    const other = Core.normalizeConfig(JSON.parse(JSON.stringify(gCfg)));
    other.protocol.objective = "from another computer";
    gNote.setNote(Core.renderReviewNote(other, null));
    await gNote.saveTx();
    await Zotero.Promise.delay(1000);
    ok("a change that is not the note editor's is left alone", await objective(gNote.id) === "from another computer", await objective(gNote.id));
  }
  await IOUtils.remove(tmp, { recursive: true }).catch(() => {});

  R.consoleErrors = consoleErrors;
  R.passed = R.checks.filter((c) => c.pass).length;
  R.failed = R.checks.filter((c) => !c.pass).length;
  await write(R);
}
