# GF Live Search

Instant live filtering for the Gravity Forms forms list.

## Live Search

As you type in the search box on **Forms → Forms**, rows are instantly shown or hidden.

- **Searches across** form title, form ID, status, counts and custom columns — anything visible in the row
- **Searches inside forms** — field labels and notification recipients (To, routing, CC, BCC), whether or not the notification is active; a line under the title says what matched
- **Searches the full current view** — the complete list is fetched once, in a single background request, when you first use the search box
- **Diacritics-tolerant** — `e` matches `é`, `ü` matches `u`, etc.
- **Debounced** — filters fire after 150 ms of typing silence to stay responsive
- **Typo-tolerant** — `conatct` finds **contact**; numbers and words under four letters must match exactly
- **Kept in the address** — open a form, press **Back**, and your search is still there
- **Safe bulk actions** — a form that leaves the results is deselected, so a bulk action only ever applies to forms you can see
- **Clear messages** — loading, no results, or a loading failure with a **Retry** button

## Keyboard Shortcuts

Focus the search box from anywhere on the page without touching the mouse.

- **`/`** — press once to jump to the search box instantly
- **`↓` / `↑`** — move through the results
- **`Enter`** — open the selected form; from the search box, open the form if it is the only result, otherwise select the first one
- **`Esc`** — clear the search
- **`Ctrl/Cmd+F` badge** — a compact badge inside the search field lets each user choose between browser find and focusing the live-search box
- **Live counter** — the "X items" badge updates to reflect how many forms are visible

## Key Features

- **Multilingual:** Works with form names in any language
- **Translation-Ready:** PHP strings use the plugin textdomain, and JS strings have a PHP-powered fallback when script-translation JSON files are not present
- **Secure:** Assets load only on the Gravity Forms forms list screen; all query vars are sanitized before use
- **GitHub Updates:** Automatic updates delivered through the standard WordPress update interface

## Requirements

- Gravity Forms 2.8 or higher (tested with 3.3.0)
- WordPress 5.8 or higher
- PHP 7.4 or higher

## Installation

1. Upload the `gf-live-search` folder to `/wp-content/plugins/`
2. Activate the plugin through the **Plugins** menu in WordPress
3. Open **Forms → Forms** — live filtering is active immediately, no configuration needed

## FAQ

### Does this work without Gravity Forms?
No. The plugin targets the Gravity Forms forms list page exclusively and will not load anywhere else.

### Will it work with a large number of forms?
Yes. The complete list is fetched in one request the first time you use the search box, then filtered in the browser.

### Can I turn off the search inside forms?
Yes: `add_filter( 'gf_live_search_search_form_content', '__return_false' );`

### Does it work with Gravity Forms' No-Conflict Mode?
Yes, since version 1.2.0.

### Does it interfere with Gravity Forms' own search?
No. **Enter** never reloads the page while a query is active, and the **Search Forms** button still runs Gravity Forms' own search.

### Can I translate the UI strings?
Yes. Place a compiled `.po`/`.mo` pair and the corresponding JSON file for script translations in the `languages/` folder, following the `gf-live-search-{locale}` naming convention.

## Project Structure

```
.
├── gf-live-search.php              # Main plugin file
├── README.md
├── assets
│   ├── gf-live-search.css          # Admin styles for the search UI
│   └── gf-live-search.js           # Live-filter logic and keyboard shortcuts
├── includes
│   └── class-github-updater.php    # GitHub auto-updates
└── languages
    ├── gf-live-search-fr_FR.po     # French translation (source)
    └── gf-live-search.pot          # Translation template
```

## Changelog

### 1.2.1 - 2026-12-25
- Fix the list not coming back when clearing a search opened from Gravity Forms' own search, if the complete list could not be loaded
- Fix forms staying hidden after clearing a search combined with GF Tag Navigator's tag filter; the search now follows the selected tag on every page

### 1.2.0 - 2026-12-25
- **Bulk actions can no longer reach forms you cannot see:** forms that leave the search results are deselected and taken out of the table
- Search inside forms: field labels and notification recipients
- Keyboard navigation: arrows, Enter to open, Esc to clear
- The search is kept in the address and restored by the **Back** button
- The complete list is loaded in a single request instead of one per page, with loading and error messages and a Retry button
- Fix one-time actions in the page address (such as `action=duplicate`) being run again by background loading
- Fix the plugin not loading in Gravity Forms' No-Conflict Mode, and on the list shown after importing several forms
- Fix filtering having no effect on narrow screens
- Fix irrelevant results: short words and numbers no longer match loosely, and text no longer matches across two columns
- Fix other forms being unreachable when the page was opened from Gravity Forms' own search
- Fix page links staying visible while filtering
- Results are sorted by relevance: title first, then the other columns, typos, and content inside forms

### 1.1.0 - 2026-07-11
- Highlighting no longer lights up single stray characters that merely appear inside a matched term — e.g. searching `2026` no longer highlights every standalone `0` (such as `Entries`/`Views` counts of 0 or "Phase 0" in a title). Partial highlights now require at least two characters
- Defer background preloading of the other paginated Forms-list pages until the search box is first focused, instead of on every page load — no wasted server requests when you never search
- Announce the live result count to screen readers via an `aria-live` region as you type

### 1.0.8 - 2026-07-09
- Fix the "Settings" hover submenu showing only its first two items after a search: re-ordering the results detached each row, and Gravity Forms' global observer destroyed the SimpleBar scroll instance inside the submenu, freezing its viewport height. Destroyed instances are now re-created on the next frame, restoring the full menu

### 1.0.7 - 2026-07-09
- Fix the "Settings" hover submenu going dead or truncated after a search: highlighting no longer rewrites row HTML (which destroyed Gravity Forms' hover bindings and SimpleBar instances) — `<mark>` tags are now added and removed without touching the rest of the row
- Bind the "Settings" hover submenu on rows preloaded from other paginated pages, which Gravity Forms' own scripts never initialized
- Never insert highlight marks inside the row-actions area

### 1.0.6 - 2026-05-23
- Fix a race where clicking a filtered form title could no-op on the first click after background page preloading completed
- Skip redundant row re-highlighting when the active query and matches have not changed, so highlighted title links stay stable

### 1.0.5 - 2026-05-04
- Fix Gravity Forms native search-field layout bug (`max-width: 69.5rem`)
- Tighten fuzzy Levenshtein threshold from 40 % to 30 % for more accurate typo tolerance

### 1.0.4 - 2026-05-04
- Add fuzzy search with Levenshtein edit-distance matching (e.g. `conatct` → **contact**)
- Multi-word queries use AND logic — every word must match
- Matched words are highlighted with a yellow `<mark>` overlay
- Results are re-ordered so exact matches appear before fuzzy hits

### 1.0.3 - 2026-04-25
- Add an inline shortcut badge with a popover to control what `Ctrl/Cmd+F` does
- Default `Ctrl/Cmd+F` to the browser find action unless a user opts into focusing the search box
- Replace the PHP 8-only `str_ends_with()` updater check with a PHP 7.4-safe suffix check

### 1.0.2 - 2026-04-22
- Load the plugin textdomain explicitly
- Fix French JS translations when script-translation JSON files are not generated

### 1.0.1 - 2026-04-22
- Search across all paginated forms in the current view
- Fix the empty-state row width/background on the Gravity Forms list table

### 1.0.0 - 2026-04-21
- Initial release

## License

This project is licensed under the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later) — see the [LICENSE](LICENSE) file for details.

---

<p align="center">
  Made with love for the WordPress community
</p>
