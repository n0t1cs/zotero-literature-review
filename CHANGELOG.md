# Changelog

All notable changes are listed here. Versions follow [Semantic Versioning](https://semver.org/).

## [1.4.0] - 2026-12-30

### Added
- **Search names.** Every search in the search log has a name, shown beside its ID (S1, S2…). On import it starts as the chosen file's name without its extension (`scopus_offshore_2026-12-28.bib` → `scopus_offshore_2026-12-28`) and follows the file until you type your own. Rename it in the import form or, later, with the pencil on its log entry. Searches imported before 1.4.0 show their first file's name.
- **Notes on each search**: free text, line breaks kept, for what a reader needs to repeat the search, e.g. "The website reported 940 results; we kept journal articles in English from 2015 on and exported 840". Written in the import form or on the log entry; shown under the search string.
- **Notes on sources typed by hand** (sources with no imported file, e.g. a collection treated as one search): *Search and notes* in the Sources table, and a Notes box when the sources found in a collection are checked at creation. They move to the search log with the source's first imported file.
- Names and notes appear in the review note, the search-log export and the protocol export.

### Fixed
- **Review settings could be lost when the review note was open in Zotero.** Zotero selects a new review note in its main window and shows it in its note editor, which saves its own copy of the note after every change. A change saved by the review window at the same moment (typically the last one, saved as the window closes) could be cleared by that copy and never reach the database, or be replaced by an older copy. Protocol, search log, notes, extraction values and other settings in the review note were at risk; screening decisions (tags) were not. Review-note saves now go one at a time through the plugin itself, so a save started as the window closes finishes; each is read back from the database and written again if it did not land; and for 30 seconds after a save, an older copy put back by the note editor is replaced by the current settings. Edits to the note's readable text, and changes from a sync, are left alone.

## [1.3.0] - 2026-12-29

### Added
- **Citation popup (`C`, or the *Citation* button on the record).** Shows the record as BibTeX, from Zotero's own BibTeX export, with the abstract; a record without an abstract gets an empty `abstract = {}` to fill in. Correct it or paste the publisher's entry: the fields that would change are listed (now → new), each with a tick box, and *Update record* writes the ticked ones to the Zotero item. Fields the BibTeX leaves out are kept; tags (the review's decisions) are neither shown nor changed. A different entry type (e.g. `@inproceedings` for a journal article) is offered as a type change, off by default, naming the fields the new type has no room for. Undo, or `Ctrl+Z`, puts the record back. In title/abstract, full text and data extraction.
- **Attach file…** in full text and data extraction (the file card, the *More* menu and the citation popup): attaches a PDF you downloaded to the record.

### Changed
- A record's title, authors, venue, year and abstract on screen now follow edits made in Zotero's own item pane, without reloading the review.

### Fixed
- A label or Study ID being typed was thrown away when the record was redrawn because of a change elsewhere (a decision just saved, sync, an edit in Zotero's item pane). The record now waits until the field is left.

## [1.2.3] - 2026-12-28

### Added
- **`R` then `1–9` marks the research questions** a record answers, in title/abstract and full-text screening. `R` numbers the questions in the record's *Answers* box; each number ticks or unticks one, saved at once; `R` or `Esc` goes back. With the inclusion or exclusion picker open, `Enter` then confirms the decision after the ticks are saved, so `I 1 2 R 1 3 Enter` includes the record citing IC1 and IC2, marks RQ1 and RQ3, and opens the next record.

### Changed
- `R` no longer excludes (it was a second key for `E`).

## [1.2.2] - 2026-12-28

### Added
- **Progress bars** with a percentage for the work that takes a while. Importing a file counts the records saved against the records in the file (RIS, MEDLINE/.nbib, Web of Science, BibTeX, EndNote and PubMed XML; for other formats, the share of the file read). Merging duplicates counts the groups, and *Find available PDFs* counts the records Zotero has checked and how many it found. The duplicate scan shows its three steps; its first step, Zotero's own duplicate detection over the library, reports no progress of its own and is drawn as a moving stripe. The window is blocked while the work runs, and a task that ends within a quarter of a second shows no panel.

### Fixed
- **Title/abstract and full-text screening scrolled into empty space** below the panes. The hidden checkbox of the *Next record after a decision* switch was positioned against the whole page instead of the switch, so a side rail longer than the window stretched the page down to the switch.
- Reopening a review while its window was closing focused the closing window; a new window opens instead.

## [1.2.1] - 2026-12-28

### Fixed
- **Zotero 11 support.** Zotero 11.0 switched the plugin off as incompatible, because it declared Zotero 10.0.x only. It now declares Zotero 10 and 11 (`11.*`, the value Zotero asks for).
- Menu commands looked up the window they were clicked in through `ownerGlobal`, which Firefox 153 (the platform of Zotero 11) renamed to `documentGlobal`. On Zotero 11 they fell back to the most recent main window, and their prompts had no parent window.
- The plugin's own scripts are loaded with `allowUnsafeURL`, which Firefox 153 requires for scripts inside an installed `.xpi`. Zotero 11 still permits them through a setting it plans to remove; without the option the plugin would stop loading then.

### Tests
- The integration test opens a review from the Tools menu the way a click does, so menus rendered by Zotero's MenuManager are covered.

## [1.2.0] - 2026-12-21

### Added
- **Review types.** A review is a *systematic review* (PRISMA 2020), a *scoping review* (PRISMA-ScR, JBI method), a *systematic mapping study* (Petersen et al. 2015) or a *literature review (narrative)* (SANRA). It is chosen on four cards when the review starts and can be changed on the Protocol step until the protocol is registered; after that, a change is an amendment.
- **Question frameworks**: PICO, PICOS, PICOC, PCC, SPIDER, PEO, SPICE, or none. Each type starts with its usual one (PICO, PCC, PICOC, none). Switching keeps the elements both frameworks share and asks before dropping one with text. The elements are filled in on the create form or the Protocol step, registered with the protocol, listed in the review note and the exported protocol, and recorded in amendments.
- **Defaults per type**: inclusion and exclusion criteria for each type; a scoping review's data form starts with *Type of evidence source*, *Country or setting* and *Key findings*; a mapping study's with the research type (Wieringa et al. 2006) and contribution type (Petersen et al. 2008) facets. Changing the type replaces only what is still an untouched default.
- **Guidance per type**: every step's guidance panel cites the review type's guideline (PRISMA-ScR items 1–22, the mapping-study steps, SANRA items), and the **Guidance** menu lists that guideline first, then the question framework's paper, protocol registration and the other types' guidelines. New links: PRISMA-ScR, the JBI Manual chapter on scoping reviews, JBI scoping guidance (2020) and protocol guidance (2022), Petersen et al. 2015 and 2008, Kitchenham & Charters 2007, Wieringa et al. 2006, SANRA, and the PICO/PICOS/SPIDER, SPIDER, PEO and SPICE papers. All DOIs checked against Crossref.
- Step names follow the type: *Data charting* (scoping), *Classification* (mapping); the report is the *PRISMA-ScR report*, *Mapping report* or *Report*.

### Changed
- **Screening lock per type**: systematic and scoping reviews and mapping studies still screen only after registering the protocol; a narrative review screens once the protocol has a research question, an inclusion and an exclusion criterion (in the window and in the item menu). Registering stays available and freezes the protocol.
- The data form opens in its designer until there is an included report, so a new review's default fields can be adapted first.
- Research questions that records carry can no longer be removed from the protocol, like cited criteria: reword them instead.
- The protocol is stored with its type, framework and elements. The P, I, C and O are also kept as before, so a copy of 1.1.0 on another computer keeps them when it saves. Reviews made before 1.2.0 open as systematic reviews with PICO.
- Because a narrative review can cite criteria before registering, draft IDs (RQ1…, IC1…, EC1…) are renumbered only while nothing cites an ID of that list; after that a new item always gets a new ID.

## [1.1.0] - 2026-12-21

### Changed
- **Renamed to "Literature Review"** (repository `n0t1cs/zotero-literature-review`, file `zotero-literature-review-<version>.xpi`). Menus, window title and column header use the new name; "PRISMA" stays where it names the PRISMA 2020 guideline (flow diagram, checklist items, guidance). The plugin ID, the `prisma:<code>:…` tags and the review note format are unchanged, so installed copies update by themselves and existing reviews open as before.
- **Starting a review asks for the research questions** (at least one) and, on a collection that already holds searches, **proposes each subcollection as a source** to check: its record count, the most common "Library Catalog" value and the day its records were added, with its type, search date, reported count and search string to confirm.
- An empty collection defaults to one subcollection per database, ready for imports.

### Added
- **New Literature Review…** (Tools menu and collection menu): creates an empty collection and opens the review window on it.
- **Import search results** on the Sources step: a BibTeX, RIS or any Zotero-readable export goes into a subcollection named after its database, with the search string, search date and reported count. Several files of one search join the same entry. A review that treated the whole collection as one search switches to one subcollection per database on the first import, after asking.
- **Search log**: every search with its string, date, reported count and imported files; correct or remove an entry, export it as Markdown. It feeds the per-source documentation (PRISMA 2020 items 6–7), the review note and the protocol export. A search typed in Sources before the first import of that database becomes a log entry of its own.
- **PICO** (population, intervention, comparison, outcomes) on the Protocol step: optional, registered with the protocol, tracked in amendments, in the protocol export and the review note.
- **Colour-coded "Review" column** in Zotero's item list, shown by default: green included, red excluded, yellow maybe, grey not retrieved or removed, no colour undecided, followed by the criteria cited; the tooltip spells each criterion out. In a review's collection it shows that review, undecided records included. Sorting puts included papers first.

### Fixed
- The item-list column was hidden unless switched on by hand, and Zotero did not remember switching it on.
- The column did not redraw after a review was created or removed while Zotero's item list was open.

## [1.0.0] - 2026-12-17

First stable release: the full PRISMA 2020 pipeline from protocol to data extraction and report.

### Added
- **Data extraction step** (between full text and the report). Define a form of typed fields (text, number, date, yes/no, pick one, pick several) with stable IDs D1, D2…, then fill it in for every report included at full text: list, filters (not done, done, all), the form beside the abstract and PDF, **Mark as done** (`D`), `J`/`K` to move. Numbers accept a decimal comma; dates take 2024, 2024-05 or 2024-05-17. Answers that are no longer among a field's options are kept and flagged. Values live in the review note and export as **Data extraction (CSV)**, one column per field (PRISMA 2020 items 9–10).
- **Analysis charts on the report**: included reports per year, included of identified per source, and one chart per yes/no or pick field of the extraction form. Each chart has a hover tooltip, a table view and an SVG export.

### Fixed
- `CITATION.cff` still reported version 0.2.0.
- The release checklist in CONTRIBUTING.md pushed `main` before the tag, which could announce an update before its download existed.

## [0.3.1] - 2026-12-17

### Changed
- The review window opens maximized and uses the full width. Protocol, Sources and Deduplication get a side panel: a registration checklist that jumps to the missing section, per-source search documentation (date, search string, hit count; PRISMA 2020 items 6–7), the duplicate-matching rules, and the PRISMA guidance links. While screening on a wide window, the abstract sits beside the decision, full-text and research-question/label panel. The report shows diagram, counts and exports in three columns.

## [0.3.0] - 2026-12-17

### Added
- **Default eligibility criteria** for new reviews (four inclusion, four exclusion, from PRISMA-P item 8), marked until reworded; **Add default criteria** for older reviews with empty lists. Research questions stay mandatory, with no default.
- **PRISMA guidance**: a top-bar menu with the official PRISMA 2020, PRISMA-P, PRISMA-S, extension, translation and registration pages, and a strip on every step naming the PRISMA 2020 items it relates to.
- **Labels and research questions per paper**: tick the research questions a record answers and topic labels (defined in the protocol or typed while screening, `L`). Sidebar filters, chips in the list, a report table of included reports per research question and label, CSV columns, counts JSON and review note. Labels sit outside the registration lock.
- **Deduplication on Zotero's own duplicate detection and merge.** *Find duplicates* runs Zotero's engine (as in *Duplicate Items*) plus DOI/PMID matching; *Merge* uses Zotero's own merge (undoable with Edit → Undo). Merges done in Zotero's *Duplicate Items* are counted too: the plugin reads the merge link, checks the merged-away copy in the trash, and saves it in the review note so it stays counted after the trash is emptied. Works in every source mode, including "the whole collection is one search", where merged copies used to drop out of the counts. *Not duplicates* hides a false match for good. A merged record that inherited a duplicate tag is flagged, with a fix.

### Changed
- *Find duplicates* now merges copies with Zotero's own merge instead of tagging them. Duplicate tags written by 0.2 are still read and counted; the Deduplication step lists them with **Un-tag**.

### Fixed
- The update address, release download link and CI badge pointed at a repository that did not exist. The repository is now `n0t1cs/zotero-prisma`, so installed 0.2.0 copies receive this update automatically.
- After an update without a Zotero restart, the review window could render with the previous version's stylesheet (unstyled page, oversized icons). Each version now has its own chrome address; `test/integration/update.sh` covers it.
- After "Treat collection as one search", the Sources table kept a stale "(unassigned)" row with 0 records. The placeholder is now dropped once no record falls under it; a count, date or search string typed on it moves to the new source.

## [0.2.0] - 2026-12-17

### Added
- **Protocol step.** Objective, research questions (RQ1…), inclusion criteria (IC1…), exclusion criteria (EC1…) and an optional external registry ID (PROSPERO, OSF). Title/abstract and full-text screening stay locked until the protocol is registered. Later changes are dated amendments with a required reason.
- **Reasons on every decision.** Include cites inclusion criteria, exclude cites exclusion criteria, at both screening stages. Several criteria can be ticked; the first is the primary reason counted in the PRISMA diagram.
- Three-pane screening layout: filters (decision, criterion, source, keyword), record list with decision labels and cited criteria, record pane with highlighted keywords.
- Undo (`Ctrl+Z`), keyboard shortcut overview (`?`), "next record after a decision" switch.
- "The whole collection is one search" source mode for collections without subcollections.
- Search date and search string per source; protocol export as Markdown; PNG export.

### Changed
- The review window is now a six-step stepper (Protocol, Sources, Deduplication, Title/abstract, Full text, PRISMA report) instead of tabs.
- All dropdowns, menus, switches and dialogs are drawn by the plugin. Native popups opened without a themed background in Zotero windows.
- Reason tags hold criterion IDs (`prisma:<code>:ft-reason=EC2,EC1`) instead of free text. Free-text reasons from 0.1 are still read and flagged as "not in the protocol".
- Item context menu: include/exclude asks for a criterion; full-text entries no longer set the title/abstract decision.
- Plugin ID is now `zotero-prisma@n0t1cs.github.io`. Uninstall a 0.1 build before installing.

## [0.1.0] - 2026-12-17

### Added
- First version: sources from subcollections or the Library Catalog field, deduplication (DOI, PMID, title + year), title/abstract and full-text screening, PRISMA 2020 flow diagram (SVG), decision log CSV, counts JSON, review note.

[1.4.0]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v1.4.0
[1.3.0]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v1.3.0
[1.2.3]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v1.2.3
[1.2.2]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v1.2.2
[1.2.1]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v1.2.1
[1.2.0]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v1.2.0
[1.1.0]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v1.1.0
[1.0.0]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v1.0.0
[0.3.1]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v0.3.1
[0.3.0]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v0.3.0
[0.2.0]: https://github.com/n0t1cs/zotero-literature-review/releases/tag/v0.2.0
[0.1.0]: https://github.com/n0t1cs/zotero-literature-review/commits/main
