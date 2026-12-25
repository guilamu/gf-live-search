/**
 * GF Live Search – assets/gf-live-search.js
 *
 * Filters the Gravity Forms forms list as you type, without a page reload.
 *
 * Expects GF's standard WP_List_Table output:
 *   <form id="form_list_search"> … <input name="s" …> … </form>
 *   <form id="form_list_form"> <table class="wp-list-table"> <tbody id="the-list">
 *
 * The first time the search box is used, the complete list is fetched in ONE
 * request (same screen, `gfls_all=1`, see GF_Live_Search in PHP). Rows that do
 * not match are taken out of the DOM, not merely hidden, so a bulk action can
 * never reach a form the user cannot see.
 */
( function () {
    'use strict';

    var i18nData = window.gfLiveSearchI18n || {};
    var hasOwn = Object.prototype.hasOwnProperty;
    var wpI18n = window.wp && window.wp.i18n ? window.wp.i18n : null;
    var shortcutStorageKey = 'gfLiveSearchShortcutMode';
    var HASH_PREFIX = '#gfls=';
    // Row content that is neither searched nor highlighted.
    var IGNORED_CONTENT = '.row-actions, .screen-reader-text, .toggle-row, .gfls-context';

    function __( text, domain ) {
        if ( i18nData.strings && hasOwn.call( i18nData.strings, text ) ) {
            return i18nData.strings[ text ];
        }

        if ( wpI18n && wpI18n.__ ) {
            return wpI18n.__( text, domain );
        }

        return text;
    }

    function _n( singular, plural, number, domain ) {
        if ( i18nData.plurals && hasOwn.call( i18nData.plurals, singular ) ) {
            // Forms for 0, 1 and 2+ (French uses the singular for 0).
            return i18nData.plurals[ singular ][ Math.min( number, 2 ) ];
        }

        if ( wpI18n && wpI18n._n ) {
            return wpI18n._n( singular, plural, number, domain );
        }

        return number === 1 ? singular : plural;
    }

    var sprintf = ( window.wp && window.wp.i18n && window.wp.i18n.sprintf ) || function ( format, value ) {
        return format.replace( '%d', value );
    };

    /**
     * Returns a debounced version of fn that fires after `delay` ms of silence.
     *
     * @param {Function} fn
     * @param {number}   delay  milliseconds
     * @returns {Function}
     */
    function debounce( fn, delay ) {
        var timer;
        return function () {
            clearTimeout( timer );
            timer = setTimeout( fn, delay );
        };
    }

    /**
     * Normalise a string for case-insensitive, diacritics-tolerant comparison.
     *
     * @param {string} str
     * @returns {string}
     */
    function normalize( str ) {
        return str
            .toLowerCase()
            // Remove common diacritics so é === e, ü === u, etc.
            .normalize( 'NFD' )
            .replace( /[\u0300-\u036f]/g, '' )
            .replace( /\u0153/g, 'oe' )
            .replace( /\u00e6/g, 'ae' )
            .replace( /\u2019/g, "'" );
    }

    /**
     * Compute the Levenshtein distance between two strings.
     *
     * @param {string} a
     * @param {string} b
     * @returns {number}
     */
    function levenshteinDistance( a, b ) {
        var m = a.length;
        var n = b.length;

        if ( m === 0 ) {
            return n;
        }
        if ( n === 0 ) {
            return m;
        }

        var matrix = [];
        var i, j;

        for ( i = 0; i <= m; i++ ) {
            matrix[ i ] = [ i ];
        }
        for ( j = 0; j <= n; j++ ) {
            matrix[ 0 ][ j ] = j;
        }

        for ( i = 1; i <= m; i++ ) {
            for ( j = 1; j <= n; j++ ) {
                var cost = a.charAt( i - 1 ) === b.charAt( j - 1 ) ? 0 : 1;
                matrix[ i ][ j ] = Math.min(
                    matrix[ i - 1 ][ j ] + 1,       // deletion
                    matrix[ i ][ j - 1 ] + 1,       // insertion
                    matrix[ i - 1 ][ j - 1 ] + cost // substitution
                );
            }
        }

        return matrix[ m ][ n ];
    }

    /**
     * Split text into whitespace-delimited words.
     *
     * @param {string} text
     * @returns {Array<string>}
     */
    function getWords( text ) {
        return text.split( /\s+/ ).filter( Boolean );
    }

    /**
     * Split normalised text into bare words, without surrounding punctuation.
     *
     * @param {string} text
     * @returns {Array<string>}
     */
    function getTokens( text ) {
        return text.split( /[^\p{L}\p{N}]+/u ).filter( Boolean );
    }

    /**
     * Whether two words are the same but for a typo.
     *
     * Short words and anything containing a digit must match exactly: a single
     * edit turns "2026" into "2025" or "ac" into "a", which is not a typo.
     *
     * @param {string} queryWord
     * @param {string} word
     * @returns {boolean}
     */
    function isFuzzyMatch( queryWord, word ) {
        var threshold = Math.floor( Math.min( queryWord.length, word.length ) * 0.3 );

        if ( threshold < 1 || /\d/.test( queryWord ) || Math.abs( queryWord.length - word.length ) > threshold ) {
            return false;
        }

        return levenshteinDistance( queryWord, word ) <= threshold;
    }

    /**
     * Score one query word against one cell. 0 means no match.
     *
     * @param {{type: string, text: string, tokens: Array<string>}} cell
     * @param {string} queryWord
     * @returns {number}
     */
    function scoreCell( cell, queryWord ) {
        if ( cell.type === 'number' ) {
            // "2" must not match every form whose ID or count contains a 2.
            return cell.text === queryWord ? cell.exactScore : 0;
        }

        if ( cell.type === 'status' ) {
            // Whole word only: "ac" would list every active form, and "active"
            // is also part of "inactive".
            return cell.text === queryWord ? 300 : 0;
        }

        if ( cell.type !== 'title' ) {
            return cell.text.indexOf( queryWord ) !== -1 ? 300 : 0;
        }

        if ( cell.tokens.indexOf( queryWord ) !== -1 ) {
            return 1000;
        }

        if ( cell.tokens.some( function ( token ) { return token.indexOf( queryWord ) === 0; } ) ) {
            return 800;
        }

        if ( cell.text.indexOf( queryWord ) !== -1 ) {
            return 600;
        }

        return cell.tokens.some( function ( token ) { return isFuzzyMatch( queryWord, token ); } ) ? 200 : 0;
    }

    /**
     * Score a form against every query word (AND logic).
     *
     * @param {Object}        entry
     * @param {Array<string>} queryWords
     * @returns {{score: number, context: Object|null}|null} null when it does not match
     */
    function scoreEntry( entry, queryWords ) {
        var total = 0;
        var context = null;
        var cells = getEntryCells( entry );

        for ( var q = 0; q < queryWords.length; q++ ) {
            var best = 0;

            for ( var c = 0; c < cells.length; c++ ) {
                best = Math.max( best, scoreCell( cells[ c ], queryWords[ q ] ) );
            }

            if ( ! best && queryWords[ q ].length >= 3 ) {
                for ( var d = 0; d < entry.details.length; d++ ) {
                    if ( entry.details[ d ].text.indexOf( queryWords[ q ] ) !== -1 ) {
                        best = 50;
                        context = context || entry.details[ d ];
                        break;
                    }
                }
            }

            if ( ! best ) {
                return null;
            }

            total += best;
        }

        return { score: total, context: context };
    }

    /**
     * Remove highlight marks and the "why it matched" line from a row, without
     * touching the rest of its DOM.
     *
     * Never replace row.innerHTML here: Gravity Forms binds jQuery hover
     * handlers on each row's "Settings" span and initialises SimpleBar inside
     * the submenu. Recreating those nodes from an HTML string kills both.
     *
     * @param {HTMLTableRowElement} row
     */
    function restoreRow( row ) {
        toArray( row.querySelectorAll( 'mark.gfls-highlight' ) ).forEach( function ( mark ) {
            var parent = mark.parentNode;

            parent.replaceChild( document.createTextNode( mark.textContent ), mark );
            parent.normalize();
        } );

        removeMatches( row, '.gfls-context' );

        delete row.dataset.gflsHighlightKey;
    }

    /**
     * Wrap the matched words of one cell in <mark> elements.
     *
     * @param {{type: string, node: HTMLElement}} cell
     * @param {Array<string>} queryWords  normalised words
     */
    function highlightCell( cell, queryWords ) {
        var walker = document.createTreeWalker( cell.node, NodeFilter.SHOW_TEXT, null, false );
        var textNodes = [];
        var node;

        while ( ( node = walker.nextNode() ) ) {
            // Row actions hold GF-managed widgets; inserting nodes breaks them.
            if ( ! node.parentNode.closest( IGNORED_CONTENT + ', script, style' ) ) {
                textNodes.push( node );
            }
        }

        textNodes.forEach( function ( textNode ) {
            var hasHighlight = false;
            var fragment = document.createDocumentFragment();

            textNode.textContent.split( /(\s+)/ ).forEach( function ( segment ) {
                var text = normalize( segment );
                var part = { type: cell.type, text: text, tokens: getTokens( text ), exactScore: 1 };
                var mark;

                if ( text.trim() && queryWords.some( function ( word ) { return scoreCell( part, word ) > 0; } ) ) {
                    hasHighlight = true;
                    mark = document.createElement( 'mark' );
                    mark.className = 'gfls-highlight';
                    mark.textContent = segment;
                    fragment.appendChild( mark );
                } else {
                    fragment.appendChild( document.createTextNode( segment ) );
                }
            } );

            if ( hasHighlight ) {
                textNode.parentNode.replaceChild( fragment, textNode );
            }
        } );
    }

    /**
     * Highlight a matching row and, when the match is inside the form rather
     * than in the row, say where it is.
     *
     * @param {Object}        entry
     * @param {Array<string>} queryWords
     * @param {Object|null}   context
     */
    function decorateRow( entry, queryWords, context ) {
        var key = queryWords.join( ' ' ) + '::' + ( context ? context.label : '' );
        var line, title;

        if ( entry.row.dataset.gflsHighlightKey === key ) {
            return;
        }

        restoreRow( entry.row );

        getEntryCells( entry ).forEach( function ( cell ) {
            highlightCell( cell, queryWords );
        } );

        title = entry.link && entry.link.closest( 'td' );

        if ( context && title ) {
            line = document.createElement( 'div' );
            line.className = 'gfls-context';
            line.textContent = ( context.kind === 'field'
                ? __( 'Field:', 'gf-live-search' )
                : __( 'Notification to:', 'gf-live-search' ) ) + ' ' + context.label;
            title.insertBefore( line, title.querySelector( '.row-actions' ) );
        }

        entry.row.dataset.gflsHighlightKey = key;
    }

    /**
     * Convert array-like collections into real arrays.
     *
     * @param {*} list
     * @returns {Array}
     */
    function toArray( list ) {
        return Array.prototype.slice.call( list || [] );
    }

    /**
     * Count all header cells, including the checkbox column rendered as a td.
     *
     * @param {HTMLTableElement} tableElement
     * @returns {number}
     */
    function getColumnCount( tableElement ) {
        var headerRow = tableElement && tableElement.tHead && tableElement.tHead.rows.length
            ? tableElement.tHead.rows[ 0 ]
            : null;

        if ( ! headerRow ) {
            return 1;
        }

        return toArray( headerRow.children ).reduce( function ( total, cell ) {
            var span = parseInt( cell.getAttribute( 'colspan' ) || '1', 10 );

            return total + ( isNaN( span ) ? 1 : span );
        }, 0 ) || 1;
    }

    /**
     * Remove every descendant matching a selector.
     *
     * @param {HTMLElement} root
     * @param {string} selector
     */
    function removeMatches( root, selector ) {
        toArray( root.querySelectorAll( selector ) ).forEach( function ( element ) {
            element.parentNode.removeChild( element );
        } );
    }

    /**
     * Read the form ID of a list row. Rows without one (GF's own "no forms"
     * message) are not forms.
     *
     * @param {HTMLTableRowElement} row
     * @returns {string}
     */
    function getRowFormId( row ) {
        var checkbox = row.querySelector( '.gform_list_checkbox' );
        var link = row.querySelector( 'a[href*="page=gf_edit_forms&id="]' );
        var match = link && /[?&]id=(\d+)/.exec( link.getAttribute( 'href' ) );

        return checkbox ? checkbox.value : ( match ? match[ 1 ] : '' );
    }

    /**
     * Read the text of a cell as the user sees it.
     *
     * @param {HTMLElement} node
     * @returns {string}
     */
    function getCellText( node ) {
        var clone = node.cloneNode( true );

        removeMatches( clone, IGNORED_CONTENT );

        return normalize( clone.textContent || '' ).trim();
    }

    /**
     * Describe one form of the list.
     *
     * @param {HTMLTableRowElement} row
     * @returns {Object}
     */
    function createEntry( row ) {
        var entry = {
            id: getRowFormId( row ),
            row: row,
            link: row.querySelector( '.column-title a' ),
            statusCell: null,
            cells: [],
            details: [],
        };

        toArray( row.cells ).forEach( function ( node ) {
            var text;

            if ( node.classList.contains( 'check-column' ) || node.classList.contains( 'hidden' ) ) {
                return;
            }

            if ( node.classList.contains( 'column-is_active' ) ) {
                entry.statusCell = node;
                return;
            }

            text = getCellText( node );

            entry.cells.push( {
                node: node,
                type: node.classList.contains( 'column-title' ) ? 'title' : ( /^[\d\s.,]+%?$/.test( text ) ? 'number' : 'text' ),
                text: text,
                tokens: getTokens( text ),
                exactScore: node.classList.contains( 'column-id' ) ? 1200 : 100,
            } );
        } );

        return entry;
    }

    /**
     * Get the searchable cells of a form. The status is read live because GF
     * changes it in place when the user toggles a form.
     *
     * @param {Object} entry
     * @returns {Array<Object>}
     */
    function getEntryCells( entry ) {
        if ( ! entry.statusCell ) {
            return entry.cells;
        }

        return entry.cells.concat( {
            node: entry.statusCell,
            type: 'status',
            text: normalize( entry.statusCell.textContent || '' ).trim(),
        } );
    }

    /**
     * Turn the field labels and notification recipients sent by PHP into
     * searchable details.
     *
     * @param {{f: Array<string>, n: Array<string>}|undefined} data
     * @returns {Array<{kind: string, label: string, text: string}>}
     */
    function createDetails( data ) {
        var toDetail = function ( kind ) {
            return function ( label ) {
                return { kind: kind, label: label, text: normalize( label ) };
            };
        };

        return data ? data.f.map( toDetail( 'field' ) ).concat( data.n.map( toDetail( 'notification' ) ) ) : [];
    }

    /**
     * Give a fetched row GF's "Settings" submenu behaviour.
     *
     * GF binds it once, on the rows present at page load. Same logic as
     * GFFormList::output_form_list_script_block() in GF 3.3.
     *
     * @param {HTMLTableRowElement} row
     */
    function bindSubmenuHover( row ) {
        var $ = window.jQuery;

        if ( ! $ ) {
            return;
        }

        $( row ).find( '.gf_form_action_has_submenu' ).on( 'mouseenter', function () {
            var offset = $( this ).offset();
            var submenu = $( this ).find( '.gform-form-toolbar__submenu' );
            var available = $( document ).height() - offset.top;

            if ( available < submenu.height() ) {
                submenu.height( available - 50 );
            }

            submenu.show().offset( { left: offset.left } );
        } ).on( 'mouseleave', function () {
            $( this ).find( '.gform-form-toolbar__submenu' ).css( 'height', '' ).hide();
        } );
    }

    /**
     * Re-create the SimpleBar instance of a "Settings" submenu if GF dropped it.
     *
     * GF destroys an instance as soon as its element leaves the DOM, which
     * happens whenever a row is filtered out or moved, and never creates one on
     * fetched rows. Without it, only the first items of the submenu are visible.
     *
     * @param {HTMLElement} item  the .gf_form_action_has_submenu element
     */
    function repairSubmenu( item ) {
        var SimpleBar = window.SimpleBar;

        if ( ! SimpleBar || ! SimpleBar.instances || typeof SimpleBar.instances.get !== 'function' ) {
            return;
        }

        toArray( item.querySelectorAll( '.gform-form-toolbar__submenu [data-simplebar]' ) ).forEach( function ( element ) {
            if ( SimpleBar.instances.get( element ) ) {
                return;
            }

            try {
                new SimpleBar( element );
            } catch ( error ) {
                // A failed repair must never break live filtering.
            }
        } );
    }

    /**
     * Build the URL of the current view, without search or page number.
     *
     * Only view parameters are copied. The current URL may also hold a
     * one-time action and its nonce (`action=duplicate`), which GF would run
     * again.
     *
     * @returns {string}
     */
    function getListUrl() {
        var current = new URL( window.location.href );
        var url = new URL( current.pathname, current.origin );

        [ 'page', 'filter', 'orderby', 'order', 'id' ].forEach( function ( key ) {
            if ( current.searchParams.has( key ) ) {
                url.searchParams.set( key, current.searchParams.get( key ) );
            }
        } );

        return url.toString();
    }

    /**
     * Read the search kept in the address (`#gfls=…`).
     *
     * The hash never reaches the server, so GF does not copy it into its own
     * sorting and pagination links.
     *
     * @returns {string}
     */
    function getSavedQuery() {
        if ( window.location.hash.indexOf( HASH_PREFIX ) !== 0 ) {
            return '';
        }

        try {
            return decodeURIComponent( window.location.hash.slice( HASH_PREFIX.length ) );
        } catch ( error ) {
            return '';
        }
    }

    /**
     * Keep the search in the address, so that going back to the list, or
     * reloading it, finds it again.
     *
     * @param {string} query
     */
    function saveQuery( query ) {
        var url = new URL( window.location.href );

        if ( query ) {
            url.hash = HASH_PREFIX + encodeURIComponent( query );
        } else if ( url.hash.indexOf( HASH_PREFIX ) === 0 ) {
            url.hash = '';
        }

        // The live search replaces GF's server-side one.
        url.searchParams.delete( 's' );

        if ( url.toString() !== window.location.href ) {
            try {
                window.history.replaceState( window.history.state, '', url.toString() );
            } catch ( error ) {
                // Safari limits these calls. Filtering must go on regardless.
            }
        }
    }

    function getShortcutMode() {
        try {
            var savedMode = window.localStorage ? window.localStorage.getItem( shortcutStorageKey ) : '';

            if ( savedMode === 'browser' || savedMode === 'search' ) {
                return savedMode;
            }
        } catch ( error ) {
            return 'browser';
        }

        return 'browser';
    }

    function persistShortcutMode( mode ) {
        try {
            if ( window.localStorage ) {
                window.localStorage.setItem( shortcutStorageKey, mode );
            }
        } catch ( error ) {
            return;
        }
    }

    function getShortcutBadgeLabel() {
        var platform = '';

        try {
            if ( window.navigator ) {
                platform =
                    ( window.navigator.userAgentData && window.navigator.userAgentData.platform ) ||
                    window.navigator.platform ||
                    '';
            }
        } catch ( error ) {
            platform = '';
        }

        return String( platform ).toLowerCase().indexOf( 'mac' ) !== -1 ? '\u2318F' : 'Ctrl+F';
    }

    document.addEventListener( 'DOMContentLoaded', function () {

        // ── Target elements ──────────────────────────────────────────────────

        // GF wraps its search in <form id="form_list_search">
        var form = document.getElementById( 'form_list_search' );
        if ( ! form ) {
            return; // not on the forms-list page
        }

        // The text input inside that form (GF uses name="s", same as WP search)
        var input = form.querySelector( 'input[name="s"], input[type="search"], input[type="text"]' );
        if ( ! input ) {
            return;
        }

        var searchBox = form.querySelector( '.search-box' ) || input.parentElement;
        var inputWrap = document.createElement( 'span' );

        if ( searchBox ) {
            searchBox.classList.add( 'gf-live-search-search-box' );
        }

        inputWrap.className = 'gf-live-search-input-wrap';
        input.parentNode.insertBefore( inputWrap, input );
        inputWrap.appendChild( input );

        // The tbody that holds each form row
        var tbody = document.getElementById( 'the-list' );
        if ( ! tbody ) {
            return;
        }

        var table = tbody.closest( 'table' );
        var listContainer = form.closest( '.form-list' ) || document.body;
        // GF already filtered this page (?s=foo): it is not a page of the full list.
        // Read from the URL: browsers may restore an old value in the input.
        var isServerSearch = ( new URL( window.location.href ).searchParams.get( 's' ) || '' ).trim() !== '';
        var pageEntries = toArray( tbody.rows ).filter( getRowFormId ).map( createEntry );
        var allEntries = pageEntries;
        var visibleEntries = pageEntries;
        var loadState = 'idle'; // idle | loading | done | error
        var shortcutMode = getShortcutMode();
        var shortcutBadge = null;
        var shortcutPopover = null;
        var browserOption = null;
        var searchOption = null;

        // ── Message row: loading, error, no results ───────────────────────────

        var messageRow = document.createElement( 'tr' );
        var messageCell = document.createElement( 'td' );
        var messageText = document.createElement( 'span' );
        var retryButton = document.createElement( 'button' );

        messageRow.id = 'gf-live-search-message';
        messageRow.className = 'no-items'; // or WordPress hides the cell on narrow screens
        messageCell.colSpan = table ? getColumnCount( table ) : 1;
        messageCell.className = 'gf-live-search-empty';
        retryButton.type = 'button';
        retryButton.className = 'button gf-live-search-retry';
        retryButton.textContent = __( 'Retry', 'gf-live-search' );
        retryButton.addEventListener( 'click', function () {
            input.focus();
            loadAllForms( true );
            filterForms();
        } );
        messageCell.appendChild( messageText );
        messageRow.appendChild( messageCell );

        // Visually hidden live region so screen-reader users hear how many forms
        // remain as they type.
        var liveRegion = document.createElement( 'span' );
        liveRegion.className = 'screen-reader-text';
        liveRegion.setAttribute( 'role', 'status' );
        liveRegion.setAttribute( 'aria-live', 'polite' );
        form.appendChild( liveRegion );

        function setShortcutPopoverState( isOpen ) {
            if ( ! shortcutPopover || ! shortcutBadge ) {
                return;
            }

            shortcutPopover.hidden = ! isOpen;
            shortcutBadge.setAttribute( 'aria-expanded', isOpen ? 'true' : 'false' );
        }

        function syncShortcutUi() {
            inputWrap.dataset.gflsShortcutMode = shortcutMode;

            if ( browserOption ) {
                browserOption.setAttribute( 'aria-pressed', shortcutMode === 'browser' ? 'true' : 'false' );
            }

            if ( searchOption ) {
                searchOption.setAttribute( 'aria-pressed', shortcutMode === 'search' ? 'true' : 'false' );
            }
        }

        function setShortcutMode( nextMode ) {
            if ( nextMode !== 'browser' && nextMode !== 'search' ) {
                return;
            }

            shortcutMode = nextMode;
            persistShortcutMode( nextMode );
            syncShortcutUi();
        }

        if ( searchBox ) {
            var shortcutBadgeLabel = document.createElement( 'span' );
            var shortcutTitle = document.createElement( 'p' );

            shortcutBadge = document.createElement( 'button' );
            shortcutPopover = document.createElement( 'div' );
            browserOption = document.createElement( 'button' );
            searchOption = document.createElement( 'button' );

            shortcutBadge.type = 'button';
            shortcutBadge.className = 'gf-live-search-shortcut-badge';
            shortcutBadge.setAttribute( 'aria-controls', 'gf-live-search-shortcut-popover' );
            shortcutBadge.setAttribute( 'aria-expanded', 'false' );
            shortcutBadge.setAttribute( 'aria-haspopup', 'true' );
            shortcutBadge.setAttribute( 'aria-label', __( 'Choose what Ctrl/Cmd+F does', 'gf-live-search' ) );

            shortcutBadgeLabel.className = 'gf-live-search-shortcut-badge-label';
            shortcutBadgeLabel.setAttribute( 'aria-hidden', 'true' );
            shortcutBadgeLabel.textContent = getShortcutBadgeLabel();
            shortcutBadge.appendChild( shortcutBadgeLabel );

            shortcutPopover.id = 'gf-live-search-shortcut-popover';
            shortcutPopover.className = 'gf-live-search-shortcut-popover';
            shortcutPopover.hidden = true;

            shortcutTitle.className = 'gf-live-search-shortcut-title';
            shortcutTitle.textContent = __( 'Ctrl/Cmd+F', 'gf-live-search' );
            shortcutPopover.appendChild( shortcutTitle );

            browserOption.type = 'button';
            browserOption.className = 'gf-live-search-shortcut-option';
            browserOption.dataset.gflsShortcutMode = 'browser';
            browserOption.textContent = __( 'Use browser find', 'gf-live-search' );
            shortcutPopover.appendChild( browserOption );

            searchOption.type = 'button';
            searchOption.className = 'gf-live-search-shortcut-option';
            searchOption.dataset.gflsShortcutMode = 'search';
            searchOption.textContent = __( 'Focus this search', 'gf-live-search' );
            shortcutPopover.appendChild( searchOption );

            inputWrap.appendChild( shortcutBadge );
            inputWrap.appendChild( shortcutPopover );
            syncShortcutUi();

            shortcutBadge.addEventListener( 'click', function ( e ) {
                e.preventDefault();
                setShortcutPopoverState( shortcutPopover.hidden );

                if ( ! shortcutPopover.hidden ) {
                    ( shortcutMode === 'search' ? searchOption : browserOption ).focus();
                }
            } );

            browserOption.addEventListener( 'click', function () {
                setShortcutMode( 'browser' );
                setShortcutPopoverState( false );
                shortcutBadge.focus();
            } );

            searchOption.addEventListener( 'click', function () {
                setShortcutMode( 'search' );
                setShortcutPopoverState( false );
                focusSearchInput();
            } );
        }

        document.addEventListener( 'click', function ( e ) {
            if ( ! shortcutPopover || shortcutPopover.hidden ) {
                return;
            }

            if ( inputWrap.contains( e.target ) ) {
                return;
            }

            setShortcutPopoverState( false );
        } );

        document.addEventListener( 'focusin', function ( e ) {
            if ( ! shortcutPopover || shortcutPopover.hidden ) {
                return;
            }

            if ( inputWrap.contains( e.target ) ) {
                return;
            }

            setShortcutPopoverState( false );
        } );

        // ── Complete list ─────────────────────────────────────────────────────

        /**
         * Fetch the complete list, once, in a single request. After a failure,
         * only the Retry button asks again, not every keystroke.
         *
         * @param {boolean} [isRetry]
         */
        function loadAllForms( isRetry ) {
            if ( loadState !== 'idle' && ! ( isRetry && loadState === 'error' ) ) {
                return;
            }

            loadState = 'loading';

            window.fetch( getListUrl() + '&gfls_all=1', { credentials: 'same-origin' } )
                .then( function ( response ) {
                    if ( ! response.ok ) {
                        throw new Error( 'HTTP ' + response.status );
                    }

                    return response.text();
                } )
                .then( function ( html ) {
                    var page = new DOMParser().parseFromString( html, 'text/html' );
                    var list = page.getElementById( 'the-list' );
                    var data = page.getElementById( 'gf-live-search-data' );

                    // Missing after a session timeout: the response is the login page.
                    if ( ! list || ! data ) {
                        throw new Error( 'Unexpected response' );
                    }

                    mergeEntries( toArray( list.rows ).filter( getRowFormId ), JSON.parse( data.textContent ) );
                    loadState = 'done';
                } )
                .catch( function () {
                    loadState = 'error';
                } )
                .then( filterForms );
        }

        /**
         * Build the complete list in GF's order. Rows already on screen are
         * kept: GF has bound its own behaviour to them.
         *
         * @param {Array<HTMLTableRowElement>} rows
         * @param {Object} data  search details by form ID
         */
        function mergeEntries( rows, data ) {
            var known = {};
            var seen = {};
            var merged = [];

            pageEntries.forEach( function ( entry ) {
                known[ entry.id ] = entry;
            } );

            rows.forEach( function ( fetchedRow ) {
                var id = getRowFormId( fetchedRow );
                var entry = known[ id ];
                var row;

                if ( seen[ id ] ) {
                    return;
                }

                if ( ! entry ) {
                    row = document.importNode( fetchedRow, true );
                    bindSubmenuHover( row );
                    entry = createEntry( row );
                }

                entry.details = createDetails( data[ id ] );
                seen[ id ] = true;
                merged.push( entry );
            } );

            allEntries = merged.concat( pageEntries.filter( function ( entry ) {
                return ! seen[ entry.id ];
            } ) );
        }

        // ── Live filter ───────────────────────────────────────────────────────

        /**
         * Make the table show exactly these forms, in this order.
         *
         * @param {Array<Object>} entries
         */
        function showEntries( entries ) {
            var focused = document.activeElement;
            var hadFocus = tbody.contains( focused );
            var wanted = entries.map( function ( entry ) { return entry.row; } );
            var keep = new Set( wanted );
            var changed = entries.length !== visibleEntries.length;
            var next;

            toArray( tbody.rows ).forEach( function ( row ) {
                var checkbox;

                if ( keep.has( row ) ) {
                    return;
                }

                // A form the user can no longer see must not stay selected.
                checkbox = row.querySelector( '.gform_list_checkbox' );
                if ( checkbox ) {
                    checkbox.checked = false;
                    changed = true;
                }

                tbody.removeChild( row );
            } );

            // Only move what is out of place: moving a row resets its submenu.
            next = tbody.firstElementChild;
            wanted.forEach( function ( row ) {
                if ( row === next ) {
                    next = next.nextElementSibling;
                } else {
                    tbody.insertBefore( row, next );
                }
            } );

            if ( changed && table ) {
                toArray( table.querySelectorAll( 'thead .check-column input, tfoot .check-column input' ) ).forEach( function ( checkbox ) {
                    checkbox.checked = false;
                } );
            }

            visibleEntries = entries;

            if ( hadFocus && document.activeElement !== focused ) {
                ( tbody.contains( focused ) ? focused : input ).focus( { preventScroll: true } );
            }
        }

        /**
         * Show or remove the message under the results.
         *
         * @param {string} text  empty to remove it
         */
        function showMessage( text ) {
            messageText.textContent = text;

            if ( text ) {
                if ( loadState === 'error' ) {
                    messageCell.appendChild( retryButton );
                } else if ( retryButton.parentNode ) {
                    messageCell.removeChild( retryButton );
                }

                tbody.appendChild( messageRow );
            }
        }

        /**
         * Tag selected in GF Tag Navigator's filter bar, if that plugin is there.
         *
         * It hides rows itself, but only those in the table at that moment.
         * Rows we take out or bring back must follow the tag too.
         *
         * @returns {string}
         */
        function getActiveTag() {
            var pill = document.querySelector( '#gftn-filter-bar .gftn-pill--active' );

            return ( pill && pill.getAttribute( 'data-slug' ) ) || '';
        }

        /**
         * Keep the forms carrying a tag, and undo any hiding done by the bar.
         *
         * @param {Array<Object>} entries
         * @param {string}        tag  empty for no tag filter
         * @returns {Array<Object>}
         */
        function filterByTag( entries, tag ) {
            return entries.filter( function ( entry ) {
                var pills = entry.row.querySelector( '.gftn-pills-wrapper' );

                if ( ! pills ) {
                    return true;
                }

                entry.row.style.display = '';

                return ! tag || ( pills.getAttribute( 'data-tags' ) || '' ).split( ',' ).indexOf( tag ) !== -1;
            } );
        }

        /**
         * Apply the current search. Forms are sorted by relevance; equal scores
         * keep GF's order.
         */
        function filterForms() {
            var query = input.value.trim();
            var queryWords = getWords( normalize( query ) );
            var message = '';
            var tag = getActiveTag();
            var results, count;

            listContainer.classList.toggle( 'gf-live-search-has-value', query !== '' );
            // Page links make no sense next to results taken from every page.
            listContainer.classList.toggle( 'gf-live-search-all-pages', query !== '' || isServerSearch );

            if ( ! queryWords.length ) {
                allEntries.forEach( function ( entry ) {
                    restoreRow( entry.row );
                } );

                if ( isServerSearch && loadState === 'error' ) {
                    // Only GF's results are here: open the list itself.
                    window.location.replace( getListUrl() );
                    return;
                }

                // After a server search, "no filter" means every form.
                showEntries( filterByTag( isServerSearch ? allEntries : pageEntries, tag ) );

                if ( isServerSearch && loadState !== 'done' ) {
                    message = getLoadMessage();
                }

                showMessage( message );
                updateCountBadge( isServerSearch ? visibleEntries.length : null );
                liveRegion.textContent = '';
                return;
            }

            results = filterByTag( allEntries, tag ).map( function ( entry ) {
                var match = scoreEntry( entry, queryWords );

                return match && { entry: entry, score: match.score, context: match.context };
            } ).filter( Boolean ).sort( function ( a, b ) {
                return b.score - a.score;
            } );

            count = results.length;

            showEntries( results.map( function ( result ) { return result.entry; } ) );
            results.forEach( function ( result ) {
                decorateRow( result.entry, queryWords, result.context );
            } );

            message = getLoadMessage() || ( count ? '' : __( 'No forms match your search.', 'gf-live-search' ) );
            showMessage( message );
            updateCountBadge( count );
            liveRegion.textContent = ( count ? formatCount( count ) + ' ' : '' ) + message;
        }

        function getLoadMessage() {
            if ( loadState === 'loading' ) {
                return __( 'Loading all forms…', 'gf-live-search' );
            }

            return loadState === 'error' ? __( 'The complete list could not be loaded. Some forms may be missing.', 'gf-live-search' ) : '';
        }

        function formatCount( count ) {
            return sprintf( _n( '%d form', '%d forms', count, 'gf-live-search' ), count );
        }

        /**
         * Update GF's native "X items" label.
         *
         * @param {number|null} count  null restores GF's own text
         */
        function updateCountBadge( count ) {
            document.querySelectorAll( '.displaying-num' ).forEach( function ( badge ) {
                if ( badge.dataset.gflsOriginal === undefined ) {
                    badge.dataset.gflsOriginal = badge.textContent;
                }

                badge.textContent = count === null ? badge.dataset.gflsOriginal : formatCount( count );
            } );
        }

        // ── Wire up the input ─────────────────────────────────────────────────

        // Filter now, for a search the user just typed.
        function applySearch() {
            loadAllForms();
            saveQuery( input.value.trim() );
            filterForms();
        }

        input.addEventListener( 'input', debounce( applySearch, 150 ) );

        // The complete list costs one admin request: fetch it only once the user
        // engages the search box.
        input.addEventListener( 'focus', function () {
            loadAllForms();
        }, { once: true } );

        // Coming back to a search kept in the address, or landing on ?s=foo.
        if ( getSavedQuery() ) {
            input.value = getSavedQuery();
        }

        if ( input.value.trim() !== '' ) {
            loadAllForms();
            filterForms();
        }

        function focusSearchInput() {
            input.focus();
            input.select();
        }

        function clearSearch() {
            input.value = '';
            applySearch();
            input.focus();
        }

        // ── Keyboard navigation: ↓ ↑ through the results, Enter opens, Esc clears ──

        function focusResult( index ) {
            var links = visibleEntries.map( function ( entry ) { return entry.link; } ).filter( Boolean );

            if ( index < 0 ) {
                input.focus();
            } else if ( links.length ) {
                links[ Math.min( index, links.length - 1 ) ].focus();
            }
        }

        input.addEventListener( 'keydown', function ( e ) {
            // Esc first closes the shortcut popover (handled on document).
            if ( e.key === 'Escape' && shortcutPopover && ! shortcutPopover.hidden ) {
                return;
            }

            if ( e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ) {
                return;
            }

            if ( e.key === 'ArrowDown' ) {
                e.preventDefault();
                applySearch(); // do not wait for the debounce
                focusResult( 0 );
            } else if ( e.key === 'Enter' && input.value.trim() !== '' ) {
                e.preventDefault(); // never reload the page
                applySearch();

                if ( loadState === 'done' && visibleEntries.length === 1 && visibleEntries[ 0 ].link ) {
                    visibleEntries[ 0 ].link.click();
                } else {
                    focusResult( 0 );
                }
            } else if ( e.key === 'Escape' && input.value !== '' ) {
                e.preventDefault();
                clearSearch();
            }
        } );

        tbody.addEventListener( 'keydown', function ( e ) {
            var index = -1;

            visibleEntries.filter( function ( entry ) { return entry.link; } ).forEach( function ( entry, i ) {
                if ( entry.link === e.target ) {
                    index = i;
                }
            } );

            if ( index === -1 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ) {
                return;
            }

            if ( e.key === 'ArrowDown' || e.key === 'ArrowUp' ) {
                e.preventDefault();
                focusResult( index + ( e.key === 'ArrowDown' ? 1 : -1 ) );
            } else if ( e.key === 'Escape' && input.value !== '' ) {
                e.preventDefault();
                clearSearch();
            }
        } );

        // A tag was picked in GF Tag Navigator: its own handler has already run.
        document.addEventListener( 'click', function ( e ) {
            if ( e.target.closest( '#gftn-filter-bar .gftn-pill' ) ) {
                filterForms();
            }
        } );

        // Capture phase: runs before GF measures the submenu to position it.
        tbody.addEventListener( 'mouseover', function ( e ) {
            var item = e.target.closest( '.gf_form_action_has_submenu' );

            if ( item && ! item.contains( e.relatedTarget ) ) {
                repairSubmenu( item );
            }
        }, true );

        // ── Keyboard shortcuts: "/" always focuses search, Ctrl/Cmd+F is user-selectable ──

        document.addEventListener( 'keydown', function ( e ) {
            if ( e.key === 'Escape' && shortcutPopover && ! shortcutPopover.hidden ) {
                e.preventDefault();
                setShortcutPopoverState( false );
                shortcutBadge.focus();
                return;
            }

            var tag = ( document.activeElement && document.activeElement.tagName ) || '';
            var activeElement = document.activeElement;
            var inEditable = (
                tag === 'INPUT' ||
                tag === 'TEXTAREA' ||
                tag === 'SELECT' ||
                ( activeElement && activeElement.isContentEditable )
            );
            var inShortcutUi = activeElement && inputWrap.contains( activeElement ) && activeElement !== input;
            var wantsFind = ( e.key && e.key.toLowerCase() === 'f' && ( e.ctrlKey || e.metaKey ) && ! e.altKey );

            if ( inEditable || inShortcutUi ) { return; }

            // "/" key (common in list-heavy UIs like GitHub, Linear)
            if ( e.key === '/' && ! e.ctrlKey && ! e.metaKey && ! e.altKey ) {
                e.preventDefault();
                focusSearchInput();
                return;
            }

            if ( wantsFind && shortcutMode === 'search' ) {
                e.preventDefault();
                focusSearchInput();
            }
        } );

    } );

} )();
