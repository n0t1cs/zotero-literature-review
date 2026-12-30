/*
 * Zotero adapter: everything that touches the Zotero data model.
 * createPrismaAdapter(Zotero, PrismaCore) -> API. Used by bootstrap.js and the review window.
 */
(function (root) {
  "use strict";

  root.createPrismaAdapter = function createPrismaAdapter(Zotero, Core) {
    // ------------------------------------------------------------ scope

    function getLibrary(libraryID) {
      const lib = Zotero.Libraries.get(libraryID);
      if (!lib) throw new Error(`Library ${libraryID} not found`);
      return lib;
    }

    function getCollection(libraryID, collectionKey) {
      if (!collectionKey) return null;
      const c = Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey);
      if (!c || c.deleted) throw new Error("The review collection no longer exists (deleted or in the trash).");
      return c;
    }

    function scopeLabel(libraryID, collectionKey) {
      const lib = getLibrary(libraryID);
      if (!collectionKey) return lib.name;
      const c = getCollection(libraryID, collectionKey);
      const path = [];
      let cur = c;
      while (cur) {
        path.unshift(cur.name);
        cur = cur.parentKey ? Zotero.Collections.getByLibraryAndKey(libraryID, cur.parentKey) : null;
      }
      return `${lib.name} › ${path.join(" › ")}`;
    }

    /** Returns Map(itemID -> { item, memberships:Set<sourceName> }) of regular, non-trashed items. */
    /**
     * Collections that make up the review, mapped to the source they stand for: the review collection itself
     * -> null, a collection under a source subcollection -> that subcollection's name. null when the review
     * covers the whole library.
     */
    function scopeCollections(config, libraryID) {
      if (!config.collectionKey) return null;
      const map = new Map();
      const rootColl = getCollection(libraryID, config.collectionKey);
      map.set(rootColl.id, null);
      const walk = (coll, srcName) => {
        map.set(coll.id, srcName);
        for (const child of coll.getChildCollections(false, false)) walk(child, srcName);
      };
      if (config.sourceMode === "subcollection" || config.includeSubcollections) {
        for (const child of rootColl.getChildCollections(false, false)) walk(child, child.name);
      }
      return map;
    }

    async function collectScope(config, libraryID) {
      const out = new Map();
      const add = (item, src) => {
        if (!item || !item.isRegularItem() || item.deleted) return;
        let e = out.get(item.id);
        if (!e) out.set(item.id, (e = { item, memberships: new Set() }));
        if (src) e.memberships.add(src);
      };
      if (!config.collectionKey) {
        const items = await Zotero.Items.getAll(libraryID, true, false);
        for (const it of items) add(it, null);
        return out;
      }
      const rootColl = getCollection(libraryID, config.collectionKey);
      for (const it of rootColl.getChildItems(false, false)) add(it, null);
      const walk = (coll, srcName) => {
        for (const it of coll.getChildItems(false, false)) add(it, srcName);
        for (const child of coll.getChildCollections(false, false)) walk(child, srcName);
      };
      if (config.sourceMode === "subcollection" || config.includeSubcollections) {
        for (const child of rootColl.getChildCollections(false, false)) walk(child, child.name);
      }
      return out;
    }

    function field(item, name) {
      try {
        return item.getField(name) || "";
      } catch (e) {
        return "";
      }
    }

    function formatCreators(item) {
      const cs = item.getCreators();
      const names = cs.map((c) => (c.fieldMode === 1 || !c.firstName
        ? c.lastName
        : `${c.lastName} ${c.firstName.split(/[\s-]+/).filter(Boolean).map((p) => p[0]).join("")}`));
      return names.join("; ");
    }

    function attachmentInfo(item) {
      let pdf = 0;
      let files = 0;
      for (const id of item.getAttachments(false)) {
        const a = Zotero.Items.get(id);
        if (!a || a.deleted) continue;
        if (a.isFileAttachment && a.isFileAttachment()) files++;
        if (a.attachmentContentType === "application/pdf") pdf++;
      }
      return { pdf, files };
    }

    /** Load every record in scope as a plain object the core understands. */
    async function loadRecords(config, libraryID) {
      const scope = await collectScope(config, libraryID);
      const items = [...scope.values()].map((e) => e.item);
      if (items.length && Zotero.Items.loadDataTypes) {
        await Zotero.Items.loadDataTypes(items, ["primaryData", "itemData", "creators", "tags", "childItems"]);
      }
      const records = [];
      for (const { item, memberships } of scope.values()) {
        const catalog = field(item, "libraryCatalog");
        const tags = item.getTags().map((t) => t.tag);
        const att = attachmentInfo(item);
        const replaces = [];
        for (const uri of item.getRelationsByPredicate(Zotero.Relations.replacedItemPredicate)) {
          const o = Zotero.URI.getURIItemLibraryKey(uri);
          if (o && o.libraryID === item.libraryID) replaces.push(o.key);
        }
        const sources = config.sourceMode === "subcollection"
          ? [...memberships].sort()
          : config.sourceMode === "single"
            ? [config.singleSource || "Database search"]
            : [catalog.trim() || Core.UNASSIGNED];
        const rec = {
          id: item.id,
          key: item.key,
          dateAdded: item.dateAdded,
          sources,
          memberships: [...memberships].sort(),
          catalog: catalog.trim(),
          replaces,
          tags,
          decision: Core.parseDecision(tags, config.code),
          pdf: att.pdf,
          files: att.files,
        };
        records.push(Object.assign(rec, recordMeta(item, att)));
      }
      return records;
    }

    /** The bibliographic part of a record (what a citation update can change). */
    function recordMeta(item, att) {
      const extra = field(item, "extra");
      const abstract = field(item, "abstractNote");
      const doi = Core.normDOI(field(item, "DOI")) || Core.extractDOIFromExtra(extra);
      const pmid = Core.extractPMID(extra);
      const venue = field(item, "publicationTitle") || field(item, "proceedingsTitle")
        || field(item, "bookTitle") || field(item, "conferenceName") || field(item, "publisher")
        || field(item, "university") || field(item, "repository");
      return {
        title: field(item, "title").replace(/<[^>]+>/g, ""),
        creators: formatCreators(item),
        year: Core.parseYear(field(item, "date")),
        venue,
        doi,
        pmid,
        abstract,
        url: field(item, "url"),
        itemType: Zotero.ItemTypes.getLocalizedString(item.itemTypeID),
        itemTypeID: item.itemTypeID,
        score: (doi ? 2 : 0) + (abstract ? 2 : 0) + (att.pdf ? 3 : att.files ? 2 : 0) + (pmid ? 1 : 0)
          + (venue ? 1 : 0) + Math.min(item.getCreators().length, 3) / 3,
      };
    }

    /**
     * Look up merged-away copies (by key) that are still in the Zotero trash: whether they belonged to the
     * review, under which source subcollections, their Library Catalog and tags. Purged ones are left out.
     */
    async function resolveMerged(config, libraryID, keys) {
      const scope = scopeCollections(config, libraryID);
      const out = {};
      for (const key of keys) {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
        if (!item) continue;
        const colls = item.getCollections();
        const inScope = scope ? colls.some((id) => scope.has(id)) : true;
        const names = scope ? [...new Set(colls.map((id) => scope.get(id)).filter(Boolean))].sort() : [];
        out[key] = { inScope, colls: names, catalog: field(item, "libraryCatalog").trim(), tags: item.getTags().map((t) => t.tag) };
      }
      return out;
    }

    /**
     * Duplicate sets among the given items, from Zotero's own detection (the engine behind "Duplicate
     * Items": DOI, ISBN, or normalised title with years within one and a shared author).
     */
    async function zoteroDuplicateSets(libraryID, ids, onProgress) {
      const report = (o) => { if (onProgress) try { onProgress(o); } catch (e) { Zotero.logError(e); } };
      report({ phase: "zotero" });
      const dups = new Zotero.Duplicates(libraryID);
      const search = await dups.getSearchObject();
      // getSearchObject() leaves a temporary table for the items view; drop it
      try {
        const cond = Object.values(search.getConditions()).find((c) => c.condition === "tempTable");
        if (cond && /^tmpDuplicates_\w+$/.test(cond.value)) await Zotero.DB.queryAsync(`DROP TABLE IF EXISTS ${cond.value}`);
      } catch (e) {
        Zotero.debug(`PRISMA: could not drop duplicates temp table: ${e}`);
      }
      const want = new Set(ids);
      const seen = new Set();
      const sets = [];
      for (const [i, id] of ids.entries()) {
        if (i % 250 === 0) {
          report({ phase: "match", done: i, total: ids.length });
          await Zotero.Promise.delay(0); // let the window repaint the progress bar
        }
        if (seen.has(id)) continue;
        const set = dups.getSetItemsByItemID(id).filter((x) => want.has(x));
        for (const x of set) seen.add(x);
        if (set.length > 1) sets.push(set);
      }
      report({ phase: "match", done: ids.length, total: ids.length });
      return sets;
    }

    /**
     * Merge items with Zotero's own merge (as in Duplicate Items -> Merge): notes, attachments, tags,
     * collections and relations move to the kept item, the others go to the trash (undoable). The review's
     * own "dup" tag is removed first, so the kept item cannot inherit it.
     */
    async function mergeRecords(code, keepId, otherIds) {
      const keep = await Zotero.Items.getAsync(keepId);
      const others = (await Zotero.Items.getAsync(otherIds)).filter(Boolean);
      if (!keep || !others.length) throw new Error("Nothing to merge.");
      if (!getLibrary(keep.libraryID).editable) throw new Error("This library is read-only.");
      if (others.some((o) => o.itemTypeID !== keep.itemTypeID)) {
        throw new Error("Zotero merges only items of the same type. Change the item type in Zotero first, or tag the copy as a duplicate.");
      }
      await applyFields([keepId, ...others.map((o) => o.id)], code, { dup: false });
      await Zotero.Items.merge(keep, others);
    }

    /** Show and select the library's "Duplicate Items" view in the main window. */
    function openZoteroDuplicates(win, libraryID) {
      const zp = win && win.ZoteroPane;
      if (!zp) return false;
      zp.setVirtual(libraryID, "duplicates", true, true);
      return true;
    }

    function refreshRecord(rec, config) {
      const item = Zotero.Items.get(rec.id);
      if (!item) return rec;
      rec.tags = item.getTags().map((t) => t.tag);
      rec.decision = Core.parseDecision(rec.tags, config.code);
      const att = attachmentInfo(item);
      rec.pdf = att.pdf;
      rec.files = att.files;
      return Object.assign(rec, recordMeta(item, att));
    }

    // ------------------------------------------------------------ citation (BibTeX) and files

    const BIBTEX = "9cb70025-a888-4a29-a210-93ec52da40d4"; // Zotero's own BibTeX translator
    const CITE_SKIP = new Set(["itemType", "creators", "notes", "tags", "seeAlso", "attachments", "itemID", "key", "version",
      "dateAdded", "dateModified", "collections", "relations", "deleted", "accessDate", "libraryCatalog", "extra"]);

    async function translatorsReady() {
      try {
        if (Zotero.Translators.get(BIBTEX)) return;
      } catch (e) {
        // not loaded yet (early in a session)
      }
      await Zotero.Translators.init();
    }

    /**
     * The item as Zotero's BibTeX export writes it, without its tags (keywords: they hold the review's
     * decisions) or file paths, and with an empty abstract slot when there is no abstract.
     */
    async function exportBibTeX(itemID) {
      await translatorsReady();
      const tr = new Zotero.Translate.Export();
      tr.setItems([Zotero.Items.get(itemID)]);
      tr.setTranslator(BIBTEX);
      tr.setDisplayOptions({ exportCharset: "UTF-8", exportNotes: false, exportFileData: false, useJournalAbbreviation: false });
      await tr.translate();
      const text = Core.dropBibFields(String(tr.string || "").trim(), ["keywords", "file"]);
      return Core.withEmptyBibField(text, "abstract");
    }

    /** BibTeX text → the entries Zotero reads from it (plain objects, nothing saved). */
    async function parseBibTeX(text) {
      if (!/@\s*[A-Za-z]+\s*[{(]/.test(text || "")) return [];
      await translatorsReady();
      const tr = new Zotero.Translate.Import();
      tr.setString(text);
      tr.setTranslator(BIBTEX);
      let items;
      try {
        items = await tr.translate({ libraryID: false, saveAttachments: false });
      } catch (e) {
        return [];
      }
      return (items || []).filter((x) => x && x.itemType && !["note", "attachment", "annotation"].includes(x.itemType));
    }

    /** Field name in toType for a field read as fromType (same field, or its equivalent through the base field). */
    function fieldFor(name, fromTypeID, toTypeID) {
      const id = Zotero.ItemFields.getID(name);
      if (!id) return null;
      if (Zotero.ItemFields.isValidForType(id, toTypeID)) return Zotero.ItemFields.getName(id);
      const base = Zotero.ItemFields.isBaseField(id) ? id : Zotero.ItemFields.getBaseIDFromTypeAndField(fromTypeID, id);
      if (!base) return null;
      const t = Zotero.ItemFields.getFieldIDFromTypeAndBase(toTypeID, base);
      return t ? Zotero.ItemFields.getName(t) : null;
    }

    /** Creators as the API JSON Zotero saves, with types the item type accepts (else its primary type). */
    function fitCreators(list, typeID) {
      const primary = Zotero.CreatorTypes.getName(Zotero.CreatorTypes.getPrimaryIDForType(typeID));
      return (list || []).map((c) => {
        const tid = Zotero.CreatorTypes.getID(c.creatorType || "author");
        const creatorType = tid && Zotero.CreatorTypes.isValidForItemType(tid, typeID) ? Zotero.CreatorTypes.getName(tid) : primary;
        const single = c.fieldMode === 1 || (c.name && !c.lastName);
        return single ? { name: String(c.name || c.lastName || "").trim(), creatorType }
          : { firstName: String(c.firstName || "").trim(), lastName: String(c.lastName || "").trim(), creatorType };
      }).filter((c) => c.name || c.lastName || c.firstName);
    }

    function zDateParts(s) {
      if (!String(s || "").trim()) return null;
      const d = Zotero.Date.strToDate(String(s));
      return d && d.year ? { year: Number(d.year), month: d.month != null ? Number(d.month) + 1 : undefined, day: d.day ? Number(d.day) : undefined } : null;
    }

    /**
     * What a BibTeX entry would change on the item: [{ key, label, from, to, ... }]. Only fields the entry
     * has (and not empty) count; everything else is kept. changeType: compare as the entry's item type.
     */
    function citationDiff(itemID, entry, { changeType = false } = {}) {
      const item = Zotero.Items.get(itemID);
      const curTypeID = item.itemTypeID;
      const entryTypeID = Zotero.ItemTypes.getID(entry.itemType) || curTypeID;
      const typeDiffers = entryTypeID !== curTypeID;
      const toTypeID = changeType && typeDiffers ? entryTypeID : curTypeID;
      const rows = [];
      if (typeDiffers) {
        const lost = (item.getFieldsNotInType(entryTypeID, true) || []).map((f) => Zotero.ItemFields.getLocalizedString(Zotero.ItemFields.getName(f)));
        rows.push({ key: "itemType", kind: "type", label: "Item type", typeID: entryTypeID, lost,
          from: Zotero.ItemTypes.getLocalizedString(curTypeID), to: Zotero.ItemTypes.getLocalizedString(entryTypeID) });
      }
      if (entry.creators && entry.creators.length) {
        const now = item.getCreatorsJSON();
        const next = fitCreators(entry.creators, toTypeID);
        if (next.length && Core.creatorsKey(next) !== Core.creatorsKey(now)) {
          rows.push({ key: "creators", label: "Authors", from: Core.creatorsText(now), to: Core.creatorsText(next), value: next });
        }
      }
      // the value the item will have in a field once its type is toTypeID (Zotero moves base-mapped fields)
      const valueAs = (name) => {
        const id = Zotero.ItemFields.getID(name);
        if (Zotero.ItemFields.isValidForType(id, curTypeID)) return item.getField(name);
        const base = Zotero.ItemFields.isBaseField(id) ? id : Zotero.ItemFields.getBaseIDFromTypeAndField(toTypeID, id);
        const cur = base && Zotero.ItemFields.getFieldIDFromTypeAndBase(curTypeID, base);
        return cur ? item.getField(Zotero.ItemFields.getName(cur)) : "";
      };
      const skipped = [];
      const seen = new Set();
      for (const [k, raw] of Object.entries(entry)) {
        if (CITE_SKIP.has(k) || typeof raw !== "string" || !raw.trim()) continue;
        const target = fieldFor(k, entryTypeID, toTypeID);
        if (!target) {
          skipped.push(Zotero.ItemFields.getID(k) ? Zotero.ItemFields.getLocalizedString(k) : k);
          continue;
        }
        if (seen.has(target)) continue;
        seen.add(target);
        const now = valueAs(target);
        const next = raw.trim();
        const same = target === "date" ? Core.citeSameDate(now, next, zDateParts) : Core.citeNorm(target, now) === Core.citeNorm(target, next);
        if (!same) rows.push({ key: `field:${target}`, field: target, label: Zotero.ItemFields.getLocalizedString(target), from: now, to: next, value: next });
      }
      const pmid = Core.extractPMID(entry.extra || "");
      const curPmid = Core.extractPMID(item.getField("extra"));
      if (pmid && pmid !== curPmid) rows.push({ key: "pmid", label: "PMID", from: curPmid, to: pmid, value: pmid });
      return {
        rows, skipped, typeDiffers,
        typeLabel: Zotero.ItemTypes.getLocalizedString(toTypeID),
        entryTypeLabel: Zotero.ItemTypes.getLocalizedString(entryTypeID),
      };
    }

    /** Every field, the type and the creators, to put back with restoreCitation. */
    function citationSnapshot(item) {
      const fields = {};
      for (const id of Zotero.ItemFields.getItemTypeFields(item.itemTypeID)) {
        const n = Zotero.ItemFields.getName(id);
        fields[n] = item.getField(n);
      }
      return { itemTypeID: item.itemTypeID, fields, creators: item.getCreatorsJSON() };
    }

    /** Apply the picked rows of citationDiff (computed with the type they assume). Returns an undo snapshot. */
    async function applyCitation(itemID, rows) {
      const item = Zotero.Items.get(itemID);
      if (!getLibrary(item.libraryID).editable) throw new Error("This library is read-only.");
      const snap = citationSnapshot(item);
      const type = rows.find((r) => r.kind === "type");
      if (type) item.setType(type.typeID);
      for (const r of rows) {
        if (r.key === "creators") item.setCreators(r.value);
        else if (r.key === "pmid") item.setField("extra", Core.setExtraLine(item.getField("extra"), "PMID", r.value));
        else if (r.field) item.setField(r.field, r.value);
      }
      await item.saveTx();
      return snap;
    }

    async function restoreCitation(itemID, snap) {
      const item = Zotero.Items.get(itemID);
      if (!item) return false;
      if (item.itemTypeID !== snap.itemTypeID) item.setType(snap.itemTypeID);
      for (const [n, v] of Object.entries(snap.fields)) item.setField(n, v || "");
      item.setCreators(snap.creators);
      await item.saveTx();
      return true;
    }

    /** Attach a file (the full text) to an item, copied into Zotero's storage. */
    async function attachFile(itemID, path) {
      const item = Zotero.Items.get(itemID);
      if (!getLibrary(item.libraryID).editable) throw new Error("This library is read-only.");
      return Zotero.Attachments.importFromFile({ file: path, parentItemID: item.id });
    }

    // ------------------------------------------------------------ decisions (tags)

    /**
     * Set several PRISMA fields on several items in one transaction.
     * fields: { ta: 'include', 'ta-reason': null, ... } (see Core.tagEdits)
     */
    async function applyFields(itemIDs, code, fields) {
      const lib = new Set();
      const items = (await Zotero.Items.getAsync(itemIDs)).filter(Boolean);
      for (const it of items) lib.add(it.libraryID);
      for (const id of lib) {
        if (!getLibrary(id).editable) throw new Error("This library is read-only.");
      }
      let changed = 0;
      await Zotero.DB.executeTransaction(async () => {
        for (const item of items) {
          let names = item.getTags().map((t) => t.tag);
          let dirty = false;
          for (const [f, v] of Object.entries(fields)) {
            const { remove, add } = Core.tagEdits(names, code, f, v);
            for (const t of remove) { item.removeTag(t); dirty = true; }
            for (const t of add) { item.addTag(t, 0); dirty = true; }
            names = names.filter((n) => !remove.includes(n)).concat(add);
          }
          if (dirty) {
            await item.save();
            changed++;
          }
        }
      });
      return changed;
    }

    /** Remove every prisma:<code>: tag from the given items. */
    async function clearAll(itemIDs, code) {
      const p = Core.tagPrefix(code);
      const items = (await Zotero.Items.getAsync(itemIDs)).filter(Boolean);
      await Zotero.DB.executeTransaction(async () => {
        for (const item of items) {
          const doomed = item.getTags().map((t) => t.tag).filter((t) => t.startsWith(p));
          if (!doomed.length) continue;
          for (const t of doomed) item.removeTag(t);
          await item.save();
        }
      });
    }

    // ------------------------------------------------------------ review config note

    async function findReviews(libraryID) {
      const ids = await Zotero.DB.columnQueryAsync(
        "SELECT itemID FROM itemNotes JOIN items USING (itemID) WHERE libraryID=? AND note LIKE ?",
        [libraryID, `%${Core.NOTE_MARKER}%`]
      );
      const notes = ids && ids.length ? await Zotero.Items.getAsync(ids) : [];
      const out = [];
      for (const note of notes) {
        if (!note || note.deleted || !note.isNote()) continue;
        const config = Core.parseReviewNote(note.getNote());
        if (config) out.push({ note, config, libraryID });
      }
      out.sort((a, b) => String(b.note.dateModified).localeCompare(String(a.note.dateModified)));
      return out;
    }

    async function findReview(libraryID, collectionKey) {
      const all = await findReviews(libraryID);
      const hits = all.filter((r) => (r.config.collectionKey || null) === (collectionKey || null));
      return { review: hits[0] || null, duplicates: hits.length - 1, all };
    }

    /**
     * Save the review settings in the review note. With the plugin running, the write goes through its
     * queue (Zotero.PrismaPipeline.writeReviewNote): one write at a time, checked, guarded against
     * Zotero's note editor, and finished even if the review window closes meanwhile.
     */
    async function saveReview(libraryID, config, flow, note) {
      if (!getLibrary(libraryID).editable) throw new Error("This library is read-only.");
      config.modified = new Date().toISOString();
      const html = Core.renderReviewNote(config, flow);
      const P = Zotero.PrismaPipeline;
      if (P && P.writeReviewNote) return P.writeReviewNote(libraryID, note ? note.id : null, html, config.collectionKey || null);
      return writeNote(libraryID, note, html, config.collectionKey || null);
    }

    /** A note's text as stored in the database, without Zotero's wrapper; Zotero's cached copy can differ. */
    async function storedNote(id) {
      const text = String((await Zotero.DB.valueQueryAsync("SELECT note FROM itemNotes WHERE itemID=?", [id])) || "");
      const m = /^<div class="zotero-note znv\d+">([\s\S]*)<\/div>$/.exec(text);
      return m ? m[1] : text;
    }

    /** The review settings stored in a note, as Core.configKey; null if it holds none. */
    async function storedReviewKey(id) {
      const config = Core.parseReviewNote(await storedNote(id));
      return config ? Core.configKey(config) : null;
    }

    /** Whether the stored note holds the review settings of html. */
    async function reviewNoteHolds(id, html) {
      return Core.sameReviewNote(await storedNote(id), html);
    }

    /**
     * Write a review note and check that the database took it. Zotero's note editor, when it shows the
     * note, saves its own copy in a transaction; a write made meanwhile can be cleared by that save and
     * never reach the database, while Zotero's cached copy already holds it (so a plain retry would see
     * "no change"). After each write the stored note is read back; if the review settings are not
     * there, the cached copy is reloaded and the write repeated.
     */
    async function writeNote(libraryID, noteOrID, html, collectionKey) {
      let note = typeof noteOrID === "number" ? await Zotero.Items.getAsync(noteOrID) : noteOrID;
      if (!note) {
        note = new Zotero.Item("note");
        note.libraryID = libraryID;
        if (collectionKey) note.setCollections([getCollection(libraryID, collectionKey).id]);
        note.setNote(html);
        await note.saveTx();
        return note;
      }
      if (await storedNote(note.id) === html) return note;
      const tries = 4;
      for (let attempt = 1; attempt <= tries; attempt++) {
        if (attempt > 1) await Zotero.Promise.delay(100 * attempt);
        // the cached copy may already hold html although the database does not
        if (attempt > 1 || note.getNote() === html) await note.reload(["note"], true);
        note.setNote(html);
        await note.saveTx();
        if (await reviewNoteHolds(note.id, html)) return note;
        Zotero.debug(`Literature Review: the review note ${note.id} did not take the write (attempt ${attempt} of ${tries})`, 2);
      }
      throw new Error("The review could not be saved: Zotero kept another version of its review note. If the note is open in Zotero, select another item, then make the change again.");
    }

    /** Collection keys from the given collection up to the root, then null (library). */
    function ancestry(libraryID, collectionKey) {
      const keys = [];
      let c = collectionKey ? Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey) : null;
      while (c) {
        keys.push(c.key);
        c = c.parentKey ? Zotero.Collections.getByLibraryAndKey(libraryID, c.parentKey) : null;
      }
      keys.push(null);
      return keys;
    }

    /**
     * What a collection already holds, to propose its sources when a review is started on it: the
     * records directly in it (loose), and per subcollection (with its own subcollections) the number of
     * records, the most common "Library Catalog" value and the day the first record was added.
     */
    async function describeCollection(libraryID, collectionKey) {
      const root = getCollection(libraryID, collectionKey);
      const regular = (coll) => coll.getChildItems(false, false).filter((it) => it.isRegularItem() && !it.deleted);
      const subs = [];
      for (const child of root.getChildCollections(false, false)) {
        const items = new Map();
        const walk = (c) => {
          for (const it of regular(c)) items.set(it.id, it);
          for (const cc of c.getChildCollections(false, false)) walk(cc);
        };
        walk(child);
        const list = [...items.values()];
        if (list.length && Zotero.Items.loadDataTypes) await Zotero.Items.loadDataTypes(list, ["primaryData", "itemData"]);
        const catalogs = new Map();
        let first = null;
        for (const it of list) {
          const cat = field(it, "libraryCatalog").trim();
          if (cat) catalogs.set(cat, (catalogs.get(cat) || 0) + 1);
          const added = String(it.dateAdded || "").slice(0, 10);
          if (added && (!first || added < first)) first = added;
        }
        const top = [...catalogs.entries()].sort((a, b) => b[1] - a[1])[0] || null;
        subs.push({ name: child.name, n: list.length, catalog: top ? { value: top[0], n: top[1] } : null, firstAdded: first });
      }
      subs.sort((a, b) => a.name.localeCompare(b.name));
      return { loose: regular(root).length, subcollections: subs };
    }

    // ------------------------------------------------------------ importing search results

    /** The subcollection named `name` directly under the review collection; created if missing. */
    async function ensureSubcollection(libraryID, parentKey, name) {
      const parent = getCollection(libraryID, parentKey);
      const hit = parent.getChildCollections(false, false).find((c) => c.name === name);
      if (hit) return hit;
      const c = new Zotero.Collection();
      c.libraryID = libraryID;
      c.name = name;
      c.parentID = parent.id;
      await c.saveTx();
      return c;
    }

    /**
     * Import a file (BibTeX, RIS, … any format Zotero reads) into a collection with Zotero's own
     * importer, as File → Import does. Returns the new regular items and the format used.
     */
    async function importFile(libraryID, collectionID, path, onProgress) {
      const report = (o) => { if (onProgress) try { onProgress(o); } catch (e) { Zotero.logError(e); } };
      report({ phase: "detect" });
      const translation = new Zotero.Translate.Import();
      translation.setLocation(Zotero.File.pathToFile(path));
      const translators = await translation.getTranslators();
      if (!translators.length) {
        throw new Error("Zotero cannot read this file. Export the results as BibTeX (.bib) or RIS (.ris) and try again.");
      }
      translation.setTranslator(translators[0]);
      // Progress: records saved against the records counted in the file; for a format without a known
      // record marker, the share of the file Zotero has read.
      let expected = null;
      try {
        expected = Core.countImportRecords(await Zotero.File.getContentsAsync(path));
      } catch (e) {
        Zotero.debug(`PRISMA: could not count the records in ${path}: ${e}`);
      }
      let saved = 0;
      const readShare = () => {
        try {
          const p = translation.getProgress();
          return typeof p === "number" && isFinite(p) ? Math.min(1, Math.max(0, p / 100)) : null;
        } catch (e) {
          return null;
        }
      };
      report({ phase: "save", saved, expected, read: readShare(), format: translators[0].label });
      translation.setHandler("itemDone", () => {
        saved++;
        report({ phase: "save", saved, expected, read: readShare(), format: translators[0].label });
      });
      const notifierQueue = new Zotero.Notifier.Queue();
      try {
        await translation.translate({ libraryID, collections: [collectionID], linkFiles: false, saveOptions: { notifierQueue } });
      } finally {
        await Zotero.Notifier.commit(notifierQueue);
      }
      return { items: translation.newItems.filter((it) => it.isRegularItem()), format: translators[0].label };
    }

    /**
     * Move the items sitting directly in the review collection into a subcollection `name` (used when a
     * review that treated the whole collection as one search switches to one subcollection per database).
     * Returns the number moved.
     */
    async function moveLooseItems(libraryID, collectionKey, name) {
      const parent = getCollection(libraryID, collectionKey);
      const loose = parent.getChildItems(false, false).filter((it) => it.isRegularItem());
      if (!loose.length) return 0;
      const target = await ensureSubcollection(libraryID, collectionKey, name);
      await Zotero.DB.executeTransaction(async () => {
        for (const it of loose) {
          it.addToCollection(target.id);
          it.removeFromCollection(parent.id);
          await it.save();
        }
      });
      return loose.length;
    }

    // ------------------------------------------------------------ files / UI helpers

    async function bestAttachment(itemID) {
      const item = Zotero.Items.get(itemID);
      return item ? item.getBestAttachment() : null;
    }

    return {
      getLibrary, getCollection, scopeLabel, collectScope, loadRecords, refreshRecord,
      applyFields, clearAll, findReviews, findReview, saveReview, writeNote, reviewNoteHolds, storedReviewKey, ancestry, bestAttachment,
      resolveMerged, zoteroDuplicateSets, mergeRecords, openZoteroDuplicates,
      exportBibTeX, parseBibTeX, citationDiff, applyCitation, restoreCitation, attachFile,
      ensureSubcollection, importFile, moveLooseItems, describeCollection,
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
