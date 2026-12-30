# Literature Review for Zotero 10 and 11

[![CI](https://github.com/n0t1cs/zotero-literature-review/actions/workflows/ci.yml/badge.svg)](https://github.com/n0t1cs/zotero-literature-review/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

Runs a literature review with a recorded method on a Zotero **collection** or a whole **library**. You pick the kind of review, and the plugin follows its reporting guideline:

| Review type | Guideline | Starts with | Protocol |
|---|---|---|---|
| Systematic review | PRISMA 2020 | PICO | registered before screening |
| Scoping review | PRISMA-ScR (JBI method) | PCC, data charting fields | registered before screening |
| Systematic mapping study | Petersen et al. 2015 | PICOC, classification facets | registered before screening |
| Literature review (narrative) | SANRA | no framework | registering is optional |

Every type runs the same pipeline: protocol (question framework, research questions, inclusion/exclusion criteria) → search import per database, each with its search string → deduplication → title/abstract screening → full-text retrieval and eligibility → data extraction, charting or classification → flow diagram (SVG/PNG), analysis charts and exports. Every include and exclude cites the protocol criteria, and Zotero's item list shows each paper's decision in colour.

Start from an **empty collection** and import each database's export in the review window, or start from a collection that already holds your searches: its subcollections are proposed as sources for you to check.

Tested against Zotero 11.0 (versions up to 1.2.0 against Zotero 10.0.11): 36 unit tests, a 197-check integration test that runs inside a real, headless Zotero, and an update-without-restart test.

*Formerly "PRISMA Review Pipeline" (`n0t1cs/zotero-prisma`). Installed copies update to the new name by themselves; reviews and their `prisma:` tags are unchanged.*

![Title/abstract screening: filters, record list, and the record with the criteria it cites](docs/screenshots/3-ta-screening.png)

The review window opens maximized. Every step uses the full width: the main column plus a side panel (registration checklist, search documentation, duplicate-matching rules, guidance for the review type); while screening, the record's abstract sits beside its decision, research questions and labels. On windows narrower than about 1600 px the record pane falls back to one column, and below about 1180 px the side panel moves under the main column.

| | |
|---|---|
| ![Protocol step with research questions and criteria](docs/screenshots/1-protocol.png) | ![Include picker: tick the inclusion criteria the record meets](docs/screenshots/2-ta-include-reasons.png) |
| ![PRISMA 2020 flow diagram and exports](docs/screenshots/5-report.png) | ![Sources step with a dropdown open](docs/screenshots/4-dropdown.png) |
| ![Full text filtered by a label; the record shows which research questions it answers and its labels](docs/screenshots/6-labels.png) | ![Deduplication: groups found by Zotero's duplicate detection, ready to merge](docs/screenshots/7-dedup.png) |
| ![Data extraction: the form for one included report, beside its abstract](docs/screenshots/8-extraction.png) | ![Report analysis: included reports per year, per source and per extraction answer](docs/screenshots/9-analysis.png) |

| ![Starting a review: pick the review type (systematic, scoping, mapping or narrative); the steps, framework and defaults follow it](docs/screenshots/10-new-review.png) | ![Protocol: review type and question framework (here PICO), registered with the protocol](docs/screenshots/11-question.png) |
| ![A scoping review: PCC, PRISMA-ScR guidance and the JBI protocol guidance in the side panel](docs/screenshots/14-scoping.png) | ![A mapping study's classification form, starting with the research type and contribution facets](docs/screenshots/15-classification.png) |
| ![Sources: import a database's export with its search string; the search is named after the file until you rename it, and takes notes](docs/screenshots/12-import.png) | ![Zotero's item list: the Review column shows each paper's decision in colour with the criteria it cites](docs/screenshots/13-column.png) |
| ![Citation (C): the record as BibTeX with a pasted publisher entry; each field that differs is listed and can be left out](docs/screenshots/16-citation.png) | ![The search log: each search with its name, search string, notes and the files imported from it](docs/screenshots/17-search-log.png) |

<sub>Screenshots use fictional demo records.</sub>

## Install

1. Download `zotero-literature-review-<version>.xpi` from the [latest release](https://github.com/n0t1cs/zotero-literature-review/releases/latest).
2. Zotero → Tools → Plugins → gear icon → *Install Plugin From File…* → pick the `.xpi`.

Zotero then updates the plugin by itself when a new release is published. The plugin runs on Zotero 10 and 11 (`strict_min_version` and `strict_max_version` in `manifest.json`); a new Zotero major version needs a plugin release that raises the maximum.

To build from source instead: `./build.sh` → `build/zotero-literature-review-<version>.xpi` (needs Node.js and `zip`).

## Starting a review

- **From nothing**: *Tools → New Literature Review…* (or right-click a collection → *New Literature Review…*) creates an empty collection and opens the review window. Pick the review type, write the research questions and, optionally, the question framework's elements; then adapt the criteria and register the protocol. On the **Sources** step, import each database's export (BibTeX, RIS or any format Zotero reads): pick the database, paste the exact search string, give the search date and, optionally, the number of records the database reported. The search is named after the file (without its extension) until you type another name, and **Notes** takes free text: what the database showed, the filters you applied, records you dropped before exporting. The records go into a subcollection named after the database, and the search goes into the **search log** with its name, search string, notes and file. Databases cap exports (Scopus 2,000 or 20,000 records, Web of Science 1,000): import every file of one search into the same log entry. Imports, the duplicate scan, merges and *Find available PDFs* show a progress bar with a percentage while they run.
- **From a collection that already holds your searches**: right-click it → *Open Literature Review…*. Each subcollection is proposed as a source, with its number of records, the most common "Library Catalog" value of its records and the day they were added to Zotero. Check each one's type, and add its search date, reported count, search string and notes before confirming. A research question is required before the review is created.

## Review types and question frameworks

The review type is chosen when the review starts, and can be changed on the Protocol step until the protocol is registered (after that, through an amendment). It sets:

- **The guideline** the window cites: the guidance panel on every step names that guideline's items (PRISMA 2020 items, PRISMA-ScR items 1–22, the steps of Petersen et al. 2015, SANRA items), and the **Guidance** menu lists its documents first.
- **Step names**: *Data extraction* (systematic, narrative), *Data charting* (scoping), *Classification* (mapping); the last step is the *PRISMA report*, *PRISMA-ScR report*, *Mapping report* or *Report*.
- **Defaults**: the starting criteria, the question framework and, for scoping reviews and mapping studies, the first fields of the data form (see *Default eligibility criteria* below). When you change the type, whatever is still an untouched default (criteria in their default wording that no decision cites, an empty framework, an unused form) is replaced by the new type's; anything you edited stays.
- **The screening lock**: systematic and scoping reviews and mapping studies screen only after the protocol is registered. A narrative review screens once the protocol has at least one research question, inclusion criterion and exclusion criterion; registering it is optional and freezes it the same way.

All types share the decisions, tags, deduplication, item column and the PRISMA 2020 flow diagram template, which PRISMA-ScR (item 14) and most mapping studies also use.

The question framework holds the starting points of the question, written before the search. Its elements are optional and registered with the protocol. Switching keeps the elements both frameworks share (PICO → PICOC keeps P, I, C and O) and asks before dropping one that has text.

| Framework | Elements | For |
|---|---|---|
| PICO | Population, Intervention, Comparison, Outcomes | interventions and their effects |
| PICOS | PICO + Study design | PICO with the designs to include |
| PICOC | PICO + Context | software engineering and computing (Kitchenham & Charters 2007) |
| PCC | Population, Concept, Context | scoping reviews (JBI) |
| SPIDER | Sample, Phenomenon of Interest, Design, Evaluation, Research type | qualitative and mixed-methods research (Cooke et al. 2012) |
| PEO | Population, Exposure, Outcome | exposures and associations (Moola et al. 2015) |
| SPICE | Setting, Perspective, Intervention, Comparison, Evaluation | services, policies and practice (Booth 2006) |
| None | — | the research questions alone |

## Library layout

```
My Review/              ← right-click → "Open Literature Review…"
├── PubMed/             ← import the PubMed export here
├── Scopus/             ← import the Scopus export here
├── ClinicalTrials.gov/ ← set type "register" in Sources
└── Citation searching/ ← set type "citation" in Sources
```

Each direct subcollection is one **source**, and its name is the source name. Deeper levels count toward their top-level source. If everything came from one search, keep the records directly in the collection and choose **"The whole collection is one search"** (you name the database once). For a whole library, the source comes from each item's **Library Catalog** field, which import translators fill in.

## Workflow

| Step | What you do |
|---|---|
| 1 · Protocol | Review type, question framework and its elements (optional), objective, research questions (RQ1…), inclusion criteria (IC1…), exclusion criteria (EC1…), optional external registry ID. **Register protocol** stamps the date and unlocks screening (a narrative review screens without it). After that, changes go through **Amend protocol…**: a required reason, a dated entry and a list of changed IDs. Criteria cited by decisions can be reworded but not removed |
| 2 · Sources | **Import search results** (file, database, search name, search string, date, reported count, notes) into one subcollection per database; the **search log** keeps every search and file (rename an entry, add notes, correct or remove it, export it as Markdown). Per source: type (database / register / website / organisation / citation / other), "reported by search" count, search date, search string and notes (taken from the search log once a source has logged searches) |
| 3 · Deduplication | *Find duplicates* (Zotero's own detection plus same DOI/PMID) → pick the record to keep → *Merge* (Zotero's own merge). Or merge in Zotero's *Duplicate Items* and reload: merges count either way. *Not duplicates* hides a false match for good |
| 4 · Title/abstract | Locked until the protocol is registered (a narrative review: until it has research questions and criteria). Three panes: filters (decision, criterion, source, keywords) · list · record. `I` / `E` open the criteria picker; `1–9` tick criteria, `Enter` confirms. `R` switches `1–9` to the research questions the record answers (`R` or `Esc` back), so `I 1 2 R 1 3 Enter` includes citing IC1 and IC2, marks RQ1 and RQ3, then opens the next record. `M` maybe, `U` undecided, `J`/`K` next/previous, `Ctrl+Z` undo `C` opens the record's **citation** as BibTeX (abstract included) in a popup: correct it or paste the publisher's entry, see each field that would change, untick any, and *Update record* writes the rest to Zotero (fields the BibTeX leaves out are kept; Undo or `Ctrl+Z` puts the record back). |
| 5 · Full text | Same, plus not retrieved (`N`), `O` opens the PDF in a separate reader window, *Find available PDFs*, *Attach file…* for a PDF you downloaded (also in the citation popup), and a *Study ID* that links several reports to one study |
| Both screening steps | **Answers**: tick the research questions a record answers. **Labels**: tick topic labels, or type a new one (`L`, then `Enter`). The sidebar filters by research question, by "none marked yet" and by label |
| 6 · Data extraction (*Data charting* in a scoping review, *Classification* in a mapping study) | **Edit form**: fields with stable IDs (D1, D2…), each of type text, number, date, yes/no, pick one or pick several, with optional instructions. Then, for every report included at full text: the form beside the abstract and PDF, **Mark as done** (`D`), `J`/`K` next/previous, `O` opens the PDF. Export **Data extraction (CSV)**: one row per included report, one column per field |
| 7 · Report | Live diagram, open items, included reports per research question and per label, **analysis charts** (included reports per year, included of identified per source, one chart per yes/no or pick field, each with a table view and SVG export), exports: SVG/PNG, decision log CSV (criterion IDs and texts, research questions, labels), data extraction CSV, protocol Markdown, counts JSON, summary in the review note |

Other entry points:

- **Item context menu → Literature Review**: bulk decisions on the selected items, for the review that covers the current collection. It also works from a source subcollection.
- **Tools → New Literature Review…** and **Tools → Literature Review for Selected Collection…**
- **Item list column "Review"**, shown by default: each paper's latest decision in colour (green included, red excluded, yellow maybe, grey not retrieved or removed, no colour undecided) followed by the criteria it cites (`IC1 IC3`, `EC2`); hover for the criteria in full. In a review's collection it shows that review's decisions, including undecided records; elsewhere, the first review the item belongs to. Sorting the column puts included papers first. Hide or show it from the column header's right-click menu.

`Ctrl+1…7` switches steps; `?` lists the shortcuts; `F5` reloads from Zotero.

The item context menu asks for the criterion (one, from a list) for include/exclude, and refuses screening decisions while screening is locked. Its full-text entries set only the full-text decision.

## Data model (no hidden database)

| What | Where | Why |
|---|---|---|
| Per-item decisions | Tags `prisma:<code>:<field>` | They sync, you can filter on them in the tag selector and saved searches, they survive uninstalling the plugin, and one item can sit in several reviews |
| Review config | A standalone note in the review collection (JSON block under `PRISMA-REVIEW-CONFIG v1`) plus a readable summary: review type, protocol with the question framework, searches, flow | It syncs with the library; don't edit the JSON block by hand |
| Search log | The same review note: per search, its name, the database, search string, date, reported count, notes and the files imported | PRISMA 2020 items 6–7 and PRISMA-S. Removing an entry leaves the imported records in Zotero |
| Data extraction form and values | The same review note: the fields, then the values per item key and a "done" date | Kept with the review. Deleting a field deletes its values (the window asks first); a field's type is fixed once a report has a value |

Tag fields: `dup`, `auto` (removed by automation tools), `removed` (removed for other reasons), `ta=include|exclude|maybe`, `ta-reason=IC1,IC3`, `ft=include|exclude|maybe|not-retrieved`, `ft-reason=EC2`, `study=…`, `src=…` (overrides an item's source), `rq=RQ1` and `label=…` (several per item allowed).

Reasons are protocol criterion IDs, comma-separated, primary first. The ID stays stable when a criterion is reworded, so tags never go stale. An include must cite inclusion criteria and an exclude must cite exclusion criteria. Missing, unknown or wrong-kind reasons are listed as open items, and the pipeline does not count as complete until they are fixed. Free-text reasons written by v0.1 are still read, and flagged as "not in the protocol".

Editing tags by hand is supported, and the open review window picks the change up live. Conflicting values, such as two `ta=` tags, show up as a warning.

## Counting rules (these drive the diagram)

- **Records identified** = every original record: each item, plus each copy merged into it with Zotero's *Merge*. An item in both `PubMed/` and `Scopus/` counts as 2 identified and 1 duplicate removed.
- **Duplicates removed** = merged-away copies (and extra source memberships) plus items tagged `dup`. Precedence for "removed before screening": `dup` > `auto` > `removed`.
- **Merges are counted from Zotero's own record of them.** A merge leaves a `dc:replaces` link on the kept item. The plugin looks up each merged-away copy in the Zotero trash, checks that it belonged to the review, notes its source, and saves that in the review note, so it stays counted after the trash is emptied. A copy merged in from outside the review is ignored. A copy purged before the plugin saw it is listed as "not counted" on the Deduplication step, with a button to count it. After a merge, the kept record's own source can be ambiguous (for example, it sits in `PubMed/` and `Scopus/` and the copies came from both); the total is exact, the split between databases is a best guess.
- **Records screened** = identified − removed before screening.
- **Exclusion reasons in the diagram** = the *primary* (first) criterion of each excluded report, as PRISMA expects one reason per report.
- **Reports sought** = title/abstract `include`. A `maybe` is **not** counted as sought; it is listed as an open item until you resolve it.
- **Studies included** = distinct `study=` IDs + included reports without a study ID.
- **Other-methods sources** (website / organisation / citation / other) skip title/abstract screening and enter at "Reports sought for retrieval", as in the PRISMA 2020 template. If a record also sits in a database source, only the database membership counts.
- A full-text decision on a record without a title/abstract `include` is ignored and flagged.

## Known limitations

- **Single reviewer.** There is no dual independent screening, conflict resolution or Cohen's κ. Two reviewers can share a group library, but they write the same tags.
- **No "previous studies" column**: the template for updated reviews is not supported.
- **Deduplication uses Zotero's own detection** (DOI, ISBN, or a normalised title with years within one and a shared author) plus the same DOI or PMID. A title with a typo in a word is still missed. Records with different DOIs are never grouped on title alone (preprint vs. published version). Zotero cannot merge items of different types (a book and an article); those can only be tagged as duplicates.
- The screening list is not virtualised. It renders 500 rows at a time with "Show more". This was not benchmarked on libraries with more than 10k records.
- **Import does not deduplicate**: records found by two databases arrive twice; use the Deduplication step afterwards. Import is not offered for library-wide reviews or for reviews that read sources from the "Library Catalog" field.
- **Proposed sources are a starting point**: the "added to Zotero" date is offered as the search date only on request, because the search may have been run earlier.
- English UI only. The Fluent file is used only for menu labels; window strings are hard-coded.
- No native `<select>`/date popups: in Zotero's non-browser windows they open without a themed surface, so every dropdown, menu and dialog in the review window is drawn by `content/ui.js`.
- The PNG is rasterised at 2×. For publication, use the SVG.
- **One pipeline for every review type.** The types differ in guideline, names, defaults and the screening lock, not in the steps. There is no critical-appraisal or quality-assessment tool (optional in a scoping review, PRISMA-ScR item 12), no bubble plot for mapping studies (the report charts each pick field as bars), and no SANRA self-rating for narrative reviews.
- **Question frameworks are text fields.** They document the question; they do not build the search string.
- Data extraction is one reviewer's form: no second extractor, no comparison of two extractions, no risk-of-bias tool. Extraction values sit in the review note, so a very large form times many reports makes that note large.

## Guidelines and method papers

The window links to these from the **Guidance** menu (top right), which lists the review type's own guideline first, and from the guidance panel on every step, which names the items of that guideline the step relates to. Checked on 2026-12-21: PRISMA 2020 is the current guideline for systematic reviews, PRISMA-ScR (2018) the one for scoping reviews, and PRISMA-P 2015 the protocol guideline (its update is still in development).

**Systematic reviews**

| Document | Link |
|---|---|
| PRISMA 2020 statement (Page MJ, et al. *BMJ* 2021;372:n71) | [prisma-statement.org/prisma-2020](https://www.prisma-statement.org/prisma-2020) · [doi:10.1136/bmj.n71](https://doi.org/10.1136/bmj.n71) |
| PRISMA 2020 checklist (27 items) and abstract checklist | [prisma-statement.org/prisma-2020-checklist](https://www.prisma-statement.org/prisma-2020-checklist) |
| PRISMA 2020 explanation and elaboration (*BMJ* 2021;372:n160) | [prisma-statement.org/prisma-2020-explanation-elaboration](https://www.prisma-statement.org/prisma-2020-explanation-elaboration) · [doi:10.1136/bmj.n160](https://doi.org/10.1136/bmj.n160) |
| PRISMA 2020 flow diagram templates | [prisma-statement.org/prisma-2020-flow-diagram](https://www.prisma-statement.org/prisma-2020-flow-diagram) |
| PRISMA-P 2015, protocols (*Syst Rev* 2015;4:1) | [prisma-statement.org/protocols](https://www.prisma-statement.org/protocols) · [doi:10.1186/2046-4053-4-1](https://doi.org/10.1186/2046-4053-4-1) |

**Scoping reviews**

| Document | Link |
|---|---|
| PRISMA-ScR, 22-item checklist (Tricco AC, et al. *Ann Intern Med* 2018;169:467–73) | [prisma-statement.org/scoping](https://www.prisma-statement.org/scoping) · [doi:10.7326/M18-0850](https://doi.org/10.7326/M18-0850) |
| JBI Manual for Evidence Synthesis, chapter 10: scoping reviews (method, PCC) | [JBI Manual](https://jbi-global-wiki.refined.site/space/MANUAL/355862497/10.+Scoping+reviews) |
| Updated methodological guidance for scoping reviews (Peters MDJ, et al. *JBI Evid Synth* 2020;18(10):2119–26) | [doi:10.11124/JBIES-20-00167](https://doi.org/10.11124/JBIES-20-00167) |
| Scoping review protocols (Peters MDJ, et al. *JBI Evid Synth* 2022;20(4):953–68) | [doi:10.11124/JBIES-21-00242](https://doi.org/10.11124/JBIES-21-00242) |

**Systematic mapping studies**

| Document | Link |
|---|---|
| Guidelines for conducting systematic mapping studies: an update (Petersen K, et al. *Inf Softw Technol* 2015;64:1–18) | [doi:10.1016/j.infsof.2015.03.007](https://doi.org/10.1016/j.infsof.2015.03.007) |
| Systematic mapping studies in software engineering (Petersen K, et al. EASE 2008): classification facets | [doi:10.14236/ewic/EASE2008.8](https://doi.org/10.14236/ewic/EASE2008.8) |
| Guidelines for performing systematic literature reviews in software engineering, with PICOC (Kitchenham B, Charters S. EBSE-2007-01) | [PDF](https://www.elsevier.com/__data/promis_misc/525444systematicreviewsguide.pdf) |
| Research type classification (Wieringa R, et al. *Requirements Eng* 2006;11:102–7) | [doi:10.1007/s00766-005-0021-6](https://doi.org/10.1007/s00766-005-0021-6) |

**Narrative reviews**

| Document | Link |
|---|---|
| SANRA, a scale for the quality of narrative reviews (Baethge C, et al. *Res Integr Peer Rev* 2019;4:5) | [doi:10.1186/s41073-019-0064-8](https://doi.org/10.1186/s41073-019-0064-8) |

**Question frameworks**

| Document | Link |
|---|---|
| PICO, PICOS and SPIDER compared (Methley AM, et al. *BMC Health Serv Res* 2014;14:579) | [doi:10.1186/s12913-014-0579-0](https://doi.org/10.1186/s12913-014-0579-0) |
| SPIDER (Cooke A, et al. *Qual Health Res* 2012;22(10):1435–43) | [doi:10.1177/1049732312452938](https://doi.org/10.1177/1049732312452938) |
| PEO (Moola S, et al. *Int J Evid Based Healthc* 2015;13(3):163–9) | [doi:10.1097/XEB.0000000000000064](https://doi.org/10.1097/XEB.0000000000000064) |
| SPICE (Booth A. *Library Hi Tech* 2006;24(3):355–68) | [doi:10.1108/07378830610692127](https://doi.org/10.1108/07378830610692127) |

**Any review type**

| Document | Link |
|---|---|
| PRISMA-S, literature searches (*Syst Rev* 2021;10:39) | [prisma-statement.org/prisma-search](https://www.prisma-statement.org/prisma-search) · [doi:10.1186/s13643-020-01542-z](https://doi.org/10.1186/s13643-020-01542-z) |
| PRISMA extensions and translations | [extensions](https://www.prisma-statement.org/extensions) · [translations](https://www.prisma-statement.org/translations) |
| EQUATOR Network entry | [equator-network.org/reporting-guidelines/prisma](https://www.equator-network.org/reporting-guidelines/prisma/) |
| Protocol registration | [OSF Registries](https://osf.io/registries) (any field, any review type) · [PROSPERO](https://www.crd.york.ac.uk/prospero/) (systematic reviews with a health-related outcome) |

## Labels and research questions per paper

Labels organise papers by topic: method, setting, outcome, anything useful for the synthesis. Define them on the Protocol step (**Labels** card) or type one while screening; either way they are not part of the registered protocol, so adding, renaming or removing one needs no amendment. Renaming or removing a label retags the records that carry it. On each record you also tick which research questions (RQ1, RQ2…) it answers.

Neither affects the flow diagram counts. The report shows, per research question and per label, the included reports (full-text includes) and every record marked, plus how many included reports answer no research question. Labels added by hand in Zotero as `prisma:<code>:label=…` tags join the list on the next reload.

## Default eligibility criteria

A new review starts with criteria for its type, to adapt before registering; the Protocol step marks the ones still in their default wording. Research questions have no default: a review cannot be created without at least one.

| Review type | Inclusion | Exclusion |
|---|---|---|
| Systematic review | addresses an RQ; primary study; peer-reviewed full paper; English (PRISMA-P item 8) | the mirror of each |
| Scoping review | addresses an RQ (population, concept, context); any type of evidence source, grey literature included; English | does not address an RQ; abstract only, too little detail to chart; not English |
| Mapping study | addresses an RQ; peer-reviewed full paper; English | the mirror of each, plus: an earlier or shorter version of an included study |
| Narrative review | addresses an RQ; English | the mirror of each |

The data form also starts with fields for two types: a scoping review with *Type of evidence source*, *Country or setting* and *Key findings related to the review questions* (after the JBI charting template); a mapping study with the *Research type* facet of Wieringa et al. (2006) and the *Contribution type* facet of Petersen et al. (2008). A review created before 0.2 gets an **Add default criteria** button while its criteria lists are empty.

## Citing

If the plugin helped your review, cite it with the metadata in [CITATION.cff](CITATION.cff) (GitHub's "Cite this repository" button formats it). Cite the guideline you followed as well: PRISMA 2020 (Page MJ, et al. *BMJ* 2021;372:n71), PRISMA-ScR (Tricco AC, et al. *Ann Intern Med* 2018;169:467–73), Petersen K, et al. *Inf Softw Technol* 2015;64:1–18, or SANRA (Baethge C, et al. *Res Integr Peer Rev* 2019;4:5).

## Development

```
node --test test/                          # unit tests (core logic, dedup, flow arithmetic, SVG)
ZOTERO=/path/to/Zotero_linux-x86_64/zotero test/integration/run.sh [--xpi]
ZOTERO=/path/to/Zotero_linux-x86_64/zotero test/integration/update.sh   # update without restart
```

The integration runner starts Zotero headless with a throwaway profile and data directory, so your library is never touched. It refuses launchers that inject `-datadir`.

Layout: `bootstrap.js` (lifecycle, menus, column), `content/core.js` (pure logic, shared by Node and Zotero), `content/adapter.js` (Zotero data access), `content/diagram.js` (flow diagram SVG), `content/charts.js` (report charts SVG), `content/ui.js` (dropdowns, menus, dialogs, toasts, icons), `content/review.*` (window).

See [CONTRIBUTING.md](CONTRIBUTING.md) for the test workflow and how releases are made.

## License and affiliation

Copyright © 2026 n0t1cs. Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE).

This is an independent project. It is not affiliated with or endorsed by the PRISMA group, JBI or the Corporation for Digital Scholarship (Zotero). The flow diagram follows the PRISMA 2020 template (Page MJ, et al. BMJ 2021;372:n71), which is published under CC BY 4.0.
