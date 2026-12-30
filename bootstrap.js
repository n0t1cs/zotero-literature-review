/* Literature Review (zotero-literature-review) — bootstrap (Zotero 10). */
/* global Zotero, Services, PrismaCore, createPrismaAdapter */
"use strict";

var PLUGIN_ID;
var ROOT_URI;
var chromeHandle = null;
var columnKey = null;
var menuIDs = [];
var Adapter = null;
var reviewCache = new Map(); // libraryID -> { at, reviews: [{ config, note }] }
var noteWriter = null;

const FTL = "zotero-prisma.ftl";
const WINDOW_TYPE = "zotero:prisma-review";
let REVIEW_URL = null; // set in startup(): the chrome package name carries the version

function log(msg) {
  Zotero.debug(`[PRISMA] ${msg}`);
}

function install() {}
function uninstall() {}

/**
 * The plugin's review-note writer. It lives here, not in a review window, so a save started as the
 * window closes still finishes.
 * - One write at a time, in order: a later save never lands before an earlier one.
 * - Each write is read back from the database and repeated if it did not land (adapter.writeNote).
 * - Zotero's note editor, when it shows the review note, saves its own copy of the note after each
 *   change. A copy it took before the plugin's last write can land after it and put back older
 *   settings. For a short while after each write, a note-editor save that brings back settings the
 *   plugin wrote or replaced earlier is undone (at most three times, then it is logged). A note-editor
 *   save that keeps the settings (an edit of the readable text) is left alone, and so are settings the
 *   plugin has not seen (a sync, another plugin): the guard then stops.
 */
function createNoteWriter(adapter) {
  const GUARD_MS = 30000;
  const guards = new Map(); // noteID -> { html, key, older: Set of keys, until, restores }
  let queue = Promise.resolve();
  const run = (job) => {
    const p = queue.then(job);
    queue = p.catch(() => {});
    return p;
  };
  const keyOf = (html) => {
    const config = PrismaCore.parseReviewNote(html);
    return config ? PrismaCore.configKey(config) : null;
  };
  const arm = (id, html, before) => {
    const old = guards.get(id);
    const live = old && Date.now() <= old.until ? old : null;
    const key = keyOf(html);
    const older = live ? live.older : new Set();
    if (live) older.add(live.key);
    if (before) older.add(before);
    older.delete(key);
    while (older.size > 20) older.delete(older.values().next().value);
    guards.set(id, { html, key, older, until: Date.now() + GUARD_MS, restores: live && live.key === key ? live.restores : 0 });
  };
  const write = (libraryID, noteID, html, collectionKey) => run(async () => {
    const before = noteID ? await adapter.storedReviewKey(noteID) : null;
    const note = await adapter.writeNote(libraryID, noteID, html, collectionKey);
    arm(note.id, html, before);
    return note;
  });
  const restore = (id) => run(async () => {
    const g = guards.get(id);
    if (!g || Date.now() > g.until) return;
    const stored = await adapter.storedReviewKey(id);
    if (!stored || stored === g.key) return;
    if (!g.older.has(stored)) {
      log(`review note ${id} now holds settings from elsewhere; leaving them`);
      guards.delete(id);
      return;
    }
    if (g.restores >= 3) {
      Zotero.logError(new Error(`Literature Review: Zotero's note editor keeps putting older settings back into review note ${id}; leaving it.`));
      guards.delete(id);
      return;
    }
    g.restores++;
    log(`the note editor put older settings back into review note ${id}; writing the current ones again`);
    const item = await Zotero.Items.getAsync(id);
    if (!item || item.deleted) return;
    await adapter.writeNote(item.libraryID, id, g.html, null);
    g.until = Date.now() + GUARD_MS;
  });
  const observerID = Zotero.Notifier.registerObserver({
    notify(event, type, ids, extraData) {
      if (event !== "modify" || type !== "item") return;
      for (const id of ids) {
        const g = guards.get(id);
        if (!g) continue;
        if (Date.now() > g.until) {
          guards.delete(id);
          continue;
        }
        const extra = extraData && extraData[id];
        if (!extra || !extra.noteEditorID) continue;
        restore(id).catch((e) => Zotero.logError(e));
      }
    },
  }, ["item"], "literatureReviewNoteWriter");
  return {
    write,
    stop() {
      Zotero.Notifier.unregisterObserver(observerID);
      guards.clear();
    },
  };
}

async function startup({ id, version, rootURI }) {
  PLUGIN_ID = id;
  ROOT_URI = rootURI;

  const aomStartup = Components.classes["@mozilla.org/addons/addon-manager-startup;1"]
    .getService(Components.interfaces.amIAddonManagerStartup);
  // One chrome package per version. Zotero caches chrome:// stylesheets by URL until it restarts, and
  // plugin updates are applied without a restart: with a fixed package name, an updated plugin would
  // render with the previous version's CSS. Content files use relative paths, never chrome://zotero-prisma.
  const chromePackage = "zotero-prisma-" + version.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  chromeHandle = aomStartup.registerChrome(Services.io.newURI(rootURI + "manifest.json"), [
    ["content", chromePackage, "content/"],
  ]);
  REVIEW_URL = `chrome://${chromePackage}/content/review.xhtml`;

  // Installed plugins live in jar:file: URIs, which Firefox 153 (Zotero 11) refuses to load as
  // subscripts unless allowUnsafeURL is set: Zotero only permits them today through a pref it plans
  // to remove. The option is ignored by older platforms.
  for (const file of ["content/core.js", "content/adapter.js"]) {
    Services.scriptloader.loadSubScriptWithOptions(rootURI + file, { allowUnsafeURL: true });
  }
  Adapter = createPrismaAdapter(Zotero, PrismaCore);
  noteWriter = createNoteWriter(Adapter);

  Zotero.PrismaPipeline = {
    version,
    openReview,
    newReview,
    // Every review-note write, from any review window: see createNoteWriter.
    writeReviewNote: (libraryID, noteID, html, collectionKey) => noteWriter.write(libraryID, noteID, html, collectionKey),
    // Mark the review list stale (kept, so the next load can tell whether the column must be redrawn)
    // and reload it now.
    invalidate(libraryID) {
      for (const [id, hit] of reviewCache) {
        if (libraryID == null || id === libraryID) hit.at = 0;
      }
      if (libraryID != null) refreshReviews(libraryID);
    },
  };

  registerColumn();
  registerMenus();

  for (const win of Zotero.getMainWindows()) {
    if (win.ZoteroPane) onMainWindowLoad({ window: win });
  }
  // Warm the review cache so the item context submenu is available on first right-click.
  Zotero.uiReadyPromise.then(async () => {
    for (const lib of Zotero.Libraries.getAll()) {
      if (lib.libraryType === "feed") continue;
      try { await reviewsFor(lib.libraryID, 0); } catch (e) { Zotero.logError(e); }
    }
  });
  log(`started ${version}`);
}

function shutdown(data, reason) {
  if (reason === APP_SHUTDOWN) return;

  for (const win of Services.wm.getEnumerator(WINDOW_TYPE)) {
    try { win.close(); } catch (e) {}
  }
  for (const win of Zotero.getMainWindows()) onMainWindowUnload({ window: win });

  for (const id of menuIDs) {
    try { Zotero.MenuManager.unregisterMenu(id); } catch (e) {}
  }
  menuIDs = [];
  if (columnKey) {
    try { Zotero.ItemTreeManager.unregisterColumn(columnKey); } catch (e) {}
    columnKey = null;
  }
  delete Zotero.PrismaPipeline;
  // writes already queued (a review window's last save) still finish: the writer keeps its adapter
  if (noteWriter) noteWriter.stop();
  noteWriter = null;
  reviewCache.clear();
  Adapter = null;

  if (chromeHandle) {
    chromeHandle.destruct();
    chromeHandle = null;
  }
}

function onMainWindowLoad({ window }) {
  window.MozXULElement.insertFTLIfNeeded(FTL);
}

function onMainWindowUnload({ window }) {
  const link = window.document.querySelector(`link[href="${FTL}"]`);
  if (link) link.remove();
}

// ------------------------------------------------------------------ item tree column

// Cell colours: a tinted pill (readable on light, dark and selected rows) with a solid edge in the
// decision's colour; the text keeps the row's own colour.
const CELL_COLORS = {
  include: ["rgba(22, 163, 74, .20)", "#16a34a"],
  exclude: ["rgba(220, 38, 38, .18)", "#dc2626"],
  maybe: ["rgba(234, 179, 8, .26)", "#ca8a04"],
  nr: ["rgba(100, 116, 139, .20)", "#64748b"],
  removed: ["rgba(100, 116, 139, .14)", "#94a3b8"],
};
const SEP = "\u001f";
let viewCode = { at: 0, code: null };

/** The review covering the collection in view, so the column shows that review's decisions. */
function currentViewCode() {
  if (Date.now() - viewCode.at < 400) return viewCode.code;
  let code = null;
  try {
    const zp = Zotero.getActiveZoteroPane();
    const rows = zp && (zp.getCollectionTreeRows ? zp.getCollectionTreeRows() : [zp.getCollectionTreeRow()]);
    const r = cachedReviewForRows(rows);
    code = r ? r.config.code : null;
  } catch (e) {
    code = null;
  }
  viewCode = { at: Date.now(), code };
  return code;
}

/** A review's config from the cache (for the criteria texts); a missing or old cache is refreshed in the background. */
function configByCode(libraryID, code) {
  const hit = reviewCache.get(libraryID);
  const r = hit && hit.reviews.find((x) => x.config.code === code);
  // a code with no review (deleted, or not loaded yet): refresh at most every 2 s, one scan at a time
  if (!hit || Date.now() - hit.at > (r ? 5000 : 2000)) refreshReviews(libraryID);
  return r ? r.config : null;
}

const refreshing = new Set();
function refreshReviews(libraryID) {
  if (refreshing.has(libraryID)) return;
  refreshing.add(libraryID);
  reviewsFor(libraryID, 0).catch((e) => Zotero.logError(e)).finally(() => refreshing.delete(libraryID));
}

function registerColumn() {
  const opts = {
    dataKey: "prisma-status",
    label: "Review",
    pluginID: PLUGIN_ID,
    width: "190",
    // Shown by default in library and collection views (plugin columns are hidden otherwise); the
    // user's own choice in the column picker is kept.
    defaultIn: ["default"],
    zoteroPersist: ["width", "hidden", "sortDirection"],
    // The sort key leads with the decision's rank: included first, undecided last.
    dataProvider: (item) => {
      try {
        if (!item.isRegularItem()) return "";
        const cell = PrismaCore.columnCell(item.getTags().map((t) => t.tag), currentViewCode());
        if (!cell) return "";
        return [cell.rank, cell.kind, cell.label, cell.reasons.join(" "), cell.code, cell.others, cell.stage || "", item.libraryID].join(SEP);
      } catch (e) {
        return "";
      }
    },
    renderCell: (index, data, column, isFirstColumn, doc) => {
      const cell = doc.createElement("span");
      cell.className = `cell ${column.className}`;
      if (!data) return cell;
      const [, kind, label, reasons, code, others, stage, libraryID] = data.split(SEP);
      const badge = doc.createElement("span");
      badge.textContent = label;
      badge.style.cssText = "display:inline-block;padding:0 6px;border-radius:4px;line-height:1.5;font-size:.92em;white-space:nowrap;";
      if (CELL_COLORS[kind]) {
        const [bg, edge] = CELL_COLORS[kind];
        badge.style.background = bg;
        badge.style.boxShadow = `inset 3px 0 0 ${edge}`;
        badge.style.paddingLeft = "8px";
      } else {
        badge.style.opacity = ".6";
      }
      cell.append(badge);
      if (reasons) {
        const r = doc.createElement("span");
        r.textContent = reasons;
        r.style.cssText = "margin-left:6px;font-size:.88em;font-weight:600;opacity:.85;white-space:nowrap;";
        cell.append(r);
      }
      // Tooltip: the stage and each cited criterion in full.
      const config = configByCode(Number(libraryID), code);
      const lines = [`${stage ? `${stage}: ` : ""}${label}${Number(others) ? ` (review ${code}; the item is in ${Number(others) + 1} reviews)` : ""}`];
      for (const id of reasons ? reasons.split(" ") : []) {
        const crit = config && PrismaCore.criterion(config, id);
        lines.push(crit ? `${id}: ${crit.text}` : id);
      }
      cell.title = lines.join("\n");
      cell.style.overflow = "hidden";
      cell.style.textOverflow = "ellipsis";
      return cell;
    },
  };
  const M = Zotero.ItemTreeManager;
  const res = M.registerColumn ? M.registerColumn(opts) : M.registerColumns(opts);
  columnKey = Array.isArray(res) ? res[0] : res;
}

// ------------------------------------------------------------------ menus

function singleScopeRow(rows) {
  if (!rows || rows.length !== 1) return null;
  const row = rows[0];
  if (row.isCollection()) return { libraryID: row.ref.libraryID, collectionKey: row.ref.key };
  if (row.isLibrary(true) && !row.isFeed()) return { libraryID: row.ref.libraryID, collectionKey: null };
  return null;
}

async function reviewsFor(libraryID, maxAgeMs = 5000) {
  const hit = reviewCache.get(libraryID);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.reviews;
  const reviews = await Adapter.findReviews(libraryID);
  const sig = (list) => (list || []).map((r) => `${r.config.code}@${r.config.collectionKey || ""}`).sort().join();
  const changed = sig(hit && hit.reviews) !== sig(reviews);
  reviewCache.set(libraryID, { at: Date.now(), reviews });
  // A review was created, deleted or moved: the column's cells may name the wrong review; redraw them.
  if (hit ? changed : reviews.length > 0) {
    viewCode.at = 0;
    try { Zotero.ItemTreeManager.refreshColumns(); } catch (e) { Zotero.logError(e); }
  }
  return reviews;
}

/** Nearest review covering the selected collection (walking up to the library). Cached, may be stale. */
function cachedReviewForRows(rows) {
  if (!rows || rows.length !== 1) return null;
  const row = rows[0];
  const libraryID = row.ref && row.ref.libraryID;
  if (libraryID == null) return null;
  const hit = reviewCache.get(libraryID);
  if (!hit) {
    reviewsFor(libraryID).catch((e) => Zotero.logError(e));
    return null;
  }
  if (Date.now() - hit.at > 5000) reviewsFor(libraryID, 0).catch((e) => Zotero.logError(e));
  const keys = Adapter.ancestry(libraryID, row.isCollection() ? row.ref.key : null);
  for (const k of keys) {
    const r = hit.reviews.find((x) => (x.config.collectionKey || null) === k);
    if (r) return { libraryID, config: r.config };
  }
  return null;
}

function openReview(window, libraryID, collectionKey) {
  const scopeKey = `${libraryID}/${collectionKey || ""}`;
  for (const w of Services.wm.getEnumerator(WINDOW_TYPE)) {
    // a window that is closing still enumerates for a moment: open a new one instead of reusing it
    if (w.prismaScopeKey === scopeKey && !w.closed) {
      w.focus();
      return w;
    }
  }
  const win = window || Zotero.getMainWindow();
  // Open at the screen's working area; the window maximizes itself on load (review.js).
  const width = Math.max(1100, win.screen.availWidth || 1280);
  const height = Math.max(700, win.screen.availHeight || 860);
  return win.openDialog(REVIEW_URL, "", `chrome,resizable,centerscreen,dialog=no,width=${width},height=${height}`,
    { libraryID, collectionKey: collectionKey || null });
}

/**
 * Start a review from nothing: a new, empty collection (inside the selected collection, or at the top
 * of the selected library), then the review window, where each database's export is imported.
 */
async function newReview(window, rows) {
  const zp = Zotero.getActiveZoteroPane();
  let libraryID = Zotero.Libraries.userLibraryID;
  let parent = null;
  try {
    const row = rows && rows.length === 1 ? rows[0] : zp && zp.getCollectionTreeRow();
    if (row && row.ref && row.ref.libraryID != null && !row.isFeed()) {
      libraryID = row.ref.libraryID;
      if (row.isCollection()) parent = row.ref;
    }
  } catch (e) {
    Zotero.logError(e);
  }
  if (!Zotero.Libraries.get(libraryID).editable) {
    Services.prompt.alert(window, "New literature review", "This library is read-only.");
    return;
  }
  const input = { value: "" };
  const where = parent ? `inside “${parent.name}”` : `in ${Zotero.Libraries.get(libraryID).name}`;
  if (!Services.prompt.prompt(window, "New literature review",
    `Review name. A new, empty collection with this name is created ${where}. In the review window you then write the protocol and import each database's search results.`,
    input, null, {})) return;
  const name = input.value.replace(/\s+/g, " ").trim();
  if (!name) return;
  const coll = new Zotero.Collection();
  coll.libraryID = libraryID;
  coll.name = name;
  if (parent) coll.parentID = parent.id;
  await coll.saveTx();
  try {
    if (zp) await zp.collectionsView.selectCollection(coll.id);
  } catch (e) {
    Zotero.logError(e);
  }
  openReview(window, libraryID, coll.key);
}

/** The window a menu command came from. Firefox 153 (Zotero 11) renamed ownerGlobal to documentGlobal. */
function eventWindow(event) {
  const t = event && event.target;
  return (t && (t.documentGlobal || t.ownerGlobal || (t.ownerDocument && t.ownerDocument.defaultView)))
    || Zotero.getMainWindow();
}

function openFromRows(rows, window) {
  const scope = singleScopeRow(rows);
  if (scope) openReview(window, scope.libraryID, scope.collectionKey);
}

function openForSelection(window) {
  const zp = Zotero.getActiveZoteroPane();
  if (!zp) return;
  const rows = zp.getCollectionTreeRows ? zp.getCollectionTreeRows() : [zp.getCollectionTreeRow()];
  const scope = singleScopeRow(rows);
  if (!scope) {
    Services.prompt.alert(window, "Literature Review", "Select exactly one library or collection first.");
    return;
  }
  // If the selection is inside a reviewed collection (e.g. a source subcollection), open that review.
  const nearest = cachedReviewForRows(rows);
  if (nearest) openReview(window, nearest.libraryID, nearest.config.collectionKey);
  else openReview(window, scope.libraryID, scope.collectionKey);
}

/**
 * Apply a decision from the item context menu.
 * reasonFor: { stage: 'ta'|'ft', decision: 'include'|'exclude' } asks for the protocol criterion to cite.
 */
async function decide(context, fields, reasonFor) {
  const review = cachedReviewForRows(context.collectionTreeRows);
  if (!review) return;
  const ids = (context.items || []).filter((it) => it.isRegularItem()).map((it) => it.id);
  if (!ids.length) return;
  const win = Zotero.getMainWindow();
  const config = review.config;
  if (("ta" in fields || "ft" in fields) && !PrismaCore.screeningOpen(config)) {
    Services.prompt.alert(win, "Literature Review", PrismaCore.reviewType(config).registration
      ? "Screening is locked until the review protocol (research questions and eligibility criteria) is registered. Open the review window and register it first."
      : "Screening is locked until the protocol has at least one research question, one inclusion and one exclusion criterion. Open the review window and write them first.");
    return;
  }
  if (reasonFor) {
    const include = reasonFor.decision === "include";
    const list = config.protocol[include ? "include" : "exclude"].filter((x) => x.text);
    if (!list.length) {
      Services.prompt.alert(win, "Literature Review", `The protocol has no ${include ? "inclusion" : "exclusion"} criteria.`);
      return;
    }
    const stageName = reasonFor.stage === "ta" ? "title/abstract" : "full text";
    const sel = {};
    const ok = Services.prompt.select(win, `${stageName}: ${reasonFor.decision}`,
      `${include ? "Inclusion criterion met" : "Exclusion criterion that applies"} (${ids.length} record${ids.length === 1 ? "" : "s"}). Pick several in the review window.`,
      list.map((x) => `${x.id}: ${x.text}`), sel);
    if (!ok) return;
    fields = Object.assign({}, fields, { [`${reasonFor.stage}-reason`]: list[sel.value].id });
  }
  try {
    await Adapter.applyFields(ids, config.code, fields);
  } catch (e) {
    Zotero.logError(e);
    Services.prompt.alert(win, "Literature Review", String(e.message || e));
  }
}

function registerMenus() {
  const MM = Zotero.MenuManager;
  if (!MM) {
    log("Zotero.MenuManager missing — menus disabled (Zotero < 8)");
    return;
  }
  const push = (id) => { if (id) menuIDs.push(id); };

  push(MM.registerMenu({
    menuID: "zprisma-collection",
    pluginID: PLUGIN_ID,
    target: "main/library/collection",
    menus: [{
      menuType: "menuitem",
      l10nID: "zprisma-menu-open-review",
      onShowing: (event, context) => context.setVisible(!!singleScopeRow(context.collectionTreeRows)),
      onCommand: (event, context) => openFromRows(context.collectionTreeRows, eventWindow(event)),
    }, {
      menuType: "menuitem",
      l10nID: "zprisma-menu-new-review",
      onShowing: (event, context) => context.setVisible(!!singleScopeRow(context.collectionTreeRows)),
      onCommand: (event, context) => { newReview(eventWindow(event), context.collectionTreeRows).catch((e) => Zotero.logError(e)); },
    }],
  }));

  push(MM.registerMenu({
    menuID: "zprisma-tools",
    pluginID: PLUGIN_ID,
    target: "main/menubar/tools",
    menus: [{
      menuType: "menuitem",
      l10nID: "zprisma-menu-new-review",
      onCommand: (event) => { newReview(eventWindow(event), null).catch((e) => Zotero.logError(e)); },
    }, {
      menuType: "menuitem",
      l10nID: "zprisma-menu-tools",
      onCommand: (event) => openForSelection(eventWindow(event)),
    }],
  }));

  const item = (l10nID, fields, reasonFor) => ({
    menuType: "menuitem",
    l10nID,
    onCommand: (event, context) => { decide(context, fields, reasonFor); },
  });
  push(MM.registerMenu({
    menuID: "zprisma-item",
    pluginID: PLUGIN_ID,
    target: "main/library/item",
    menus: [{
      menuType: "submenu",
      l10nID: "zprisma-menu-item",
      onShowing: (event, context) => {
        const review = cachedReviewForRows(context.collectionTreeRows);
        const regular = (context.items || []).some((it) => it.isRegularItem());
        context.setVisible(!!review && regular);
      },
      menus: [
        item("zprisma-menu-ta-include", { ta: "include" }, { stage: "ta", decision: "include" }),
        item("zprisma-menu-ta-exclude", { ta: "exclude" }, { stage: "ta", decision: "exclude" }),
        item("zprisma-menu-ta-maybe", { ta: "maybe", "ta-reason": null }),
        { menuType: "separator" },
        // Full-text items only set the full-text decision: a record reaches full text through a
        // title/abstract include (with its own reason), or from an other-methods source.
        item("zprisma-menu-ft-include", { ft: "include" }, { stage: "ft", decision: "include" }),
        item("zprisma-menu-ft-exclude", { ft: "exclude" }, { stage: "ft", decision: "exclude" }),
        item("zprisma-menu-ft-not-retrieved", { ft: "not-retrieved", "ft-reason": null }),
        { menuType: "separator" },
        item("zprisma-menu-dup", { dup: true }),
        item("zprisma-menu-undup", { dup: false }),
        { menuType: "separator" },
        {
          menuType: "menuitem",
          l10nID: "zprisma-menu-open-review",
          onCommand: (event, context) => {
            const r = cachedReviewForRows(context.collectionTreeRows);
            if (r) openReview(eventWindow(event), r.libraryID, r.config.collectionKey);
          },
        },
      ],
    }],
  }));
}
