<?php
/**
 * Plugin Name:       GF Live Search
 * Plugin URI:        https://github.com/guilamu/gf-live-search
 * Description:       Adds live filtering to the Gravity Forms forms list. As you type in the search box, forms are instantly filtered without a page reload.
 * Version:           1.2.1
 * Requires at least: 5.8
 * Requires PHP:      7.4
 * Author:            Guilamu
 * Author URI:        https://github.com/guilamu
 * License:           AGPL-3.0-or-later
 * License URI:       https://www.gnu.org/licenses/agpl-3.0.html
 * Text Domain:       gf-live-search
 * Domain Path:       /languages
 * Update URI:        https://github.com/guilamu/gf-live-search/
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

define( 'GF_LIVE_SEARCH_VERSION', '1.2.1' );
define( 'GF_LIVE_SEARCH_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'GF_LIVE_SEARCH_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

// GitHub auto-updater
require_once GF_LIVE_SEARCH_PLUGIN_DIR . 'includes/class-github-updater.php';

/**
 * Main plugin class.
 */
class GF_Live_Search {

    private static $instance = null;

    /**
     * IDs of the forms listed by the current request.
     *
     * @var int[]
     */
    private $listed_form_ids = [];

    public static function get_instance(): self {
        if ( null === self::$instance ) {
            self::$instance = new self();
        }
        return self::$instance;
    }

    private function __construct() {
        add_action( 'plugins_loaded', [ $this, 'load_textdomain' ] );
        add_action( 'admin_enqueue_scripts', [ $this, 'enqueue_assets' ] );

        // Keep our assets when GF's No-Conflict Mode is on.
        add_filter( 'gform_noconflict_scripts', [ $this, 'allow_in_no_conflict_mode' ] );
        add_filter( 'gform_noconflict_styles', [ $this, 'allow_in_no_conflict_mode' ] );

        // Complete list, requested once by the script (gfls_all=1).
        add_filter( 'gform_form_list_forms', [ $this, 'collect_listed_forms' ], PHP_INT_MAX );
        add_filter( 'gform_page_size_form_list', [ $this, 'maybe_list_all_forms' ], PHP_INT_MAX );
        add_action( 'admin_footer', [ $this, 'print_search_data' ] );
    }

    /**
     * Load translations from the plugin languages directory.
     */
    public function load_textdomain(): void {
        load_plugin_textdomain(
            'gf-live-search',
            false,
            dirname( plugin_basename( __FILE__ ) ) . '/languages'
        );
    }

    /**
     * Only load assets on the Gravity Forms forms list page.
     *
     * @param string $hook_suffix Current admin page hook suffix.
     */
    public function enqueue_assets( string $hook_suffix ): void {
        $screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;

        $is_gf_forms_list = (
            'toplevel_page_gf_edit_forms' === $hook_suffix ||
            ( $screen && 'toplevel_page_gf_edit_forms' === $screen->id )
        );

        $page = '';
        if ( isset( $_GET['page'] ) && ! is_array( $_GET['page'] ) ) {
            $page = sanitize_key( wp_unslash( $_GET['page'] ) );
        }

        // A single ID opens the form editor. Several ("1,2,3") are the forms list
        // GF shows after an import.
        $form_id = '';
        if ( isset( $_GET['id'] ) && ! is_array( $_GET['id'] ) ) {
            $form_id = sanitize_text_field( wp_unslash( $_GET['id'] ) );
        }
        $is_form_editor = absint( $form_id ) > 0 && false === strpos( $form_id, ',' );

        if ( ! $is_gf_forms_list || 'gf_edit_forms' !== $page || $is_form_editor ) {
            return;
        }

        wp_enqueue_script(
            'gf-live-search',
            GF_LIVE_SEARCH_PLUGIN_URL . 'assets/gf-live-search.js',
            [ 'wp-i18n' ],
            GF_LIVE_SEARCH_VERSION,
            true
        );

        wp_add_inline_script(
            'gf-live-search',
            'window.gfLiveSearchI18n = ' . wp_json_encode( $this->get_script_translations(), JSON_HEX_TAG | JSON_HEX_AMP ) . ';',
            'before'
        );

        if ( function_exists( 'wp_set_script_translations' ) ) {
            wp_set_script_translations( 'gf-live-search', 'gf-live-search', GF_LIVE_SEARCH_PLUGIN_DIR . 'languages' );
        }

        wp_enqueue_style(
            'gf-live-search',
            GF_LIVE_SEARCH_PLUGIN_URL . 'assets/gf-live-search.css',
            [],
            GF_LIVE_SEARCH_VERSION
        );
    }

    /**
     * Allow our handle in GF's No-Conflict Mode (scripts and styles).
     *
     * @param array $handles Allowed handles.
     * @return array
     */
    public function allow_in_no_conflict_mode( $handles ) {
        $handles[] = 'gf-live-search';

        return $handles;
    }

    /**
     * Whether the script is asking for the complete forms list.
     */
    private function is_full_list_request(): bool {
        // Read-only display parameter: GF itself checks access to the screen.
        return isset( $_GET['gfls_all'], $_GET['page'] ) && 'gf_edit_forms' === $_GET['page'] && '1' === $_GET['gfls_all'];
    }

    /**
     * Put every form on one page when the script asks for it.
     *
     * @param int $per_page Forms per page.
     * @return int
     */
    public function maybe_list_all_forms( $per_page ) {
        return $this->is_full_list_request() ? 100000 : $per_page;
    }

    /**
     * Remember which forms the list shows.
     *
     * @param array $forms Forms about to be listed.
     * @return array Unchanged.
     */
    public function collect_listed_forms( $forms ) {
        if ( is_array( $forms ) && $this->is_full_list_request() ) {
            $this->listed_form_ids = array_map( 'absint', wp_list_pluck( $forms, 'id' ) );
        }

        return $forms;
    }

    /**
     * Print field labels and notification recipients next to the complete list.
     */
    public function print_search_data(): void {
        if ( ! $this->is_full_list_request() || ! class_exists( 'GFCommon' ) ) {
            return;
        }

        // Always printed, even empty: the script uses it to tell the list from a login page.
        $data = GFCommon::current_user_can_any( 'gravityforms_edit_forms' ) ? $this->get_search_data( $this->listed_form_ids ) : [];

        printf(
            '<script type="application/json" id="gf-live-search-data">%s</script>',
            wp_json_encode( (object) $data, JSON_HEX_TAG | JSON_HEX_AMP | JSON_INVALID_UTF8_SUBSTITUTE ) // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
        );
    }

    /**
     * Get the searchable content of forms.
     *
     * Reads the meta table directly, in batches: GFAPI::get_form() would run
     * one query and build every field object for each form.
     *
     * @param int[] $form_ids Form IDs.
     * @return array<int, array{f: string[], n: string[]}>
     */
    private function get_search_data( array $form_ids ): array {
        global $wpdb;

        /**
         * Filters whether field labels and notification recipients are searchable.
         *
         * @since 1.2.0
         *
         * @param bool $enabled Default true.
         */
        if ( ! apply_filters( 'gf_live_search_search_form_content', true ) ) {
            return [];
        }

        $data  = [];
        $table = GFFormsModel::get_meta_table_name();

        foreach ( array_chunk( $form_ids, 50 ) as $ids ) {
            $placeholders = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL, WordPress.DB.PreparedSQLPlaceholders
            $rows = $wpdb->get_results( $wpdb->prepare( "SELECT form_id, display_meta, notifications FROM {$table} WHERE form_id IN ({$placeholders})", $ids ) );

            foreach ( (array) $rows as $row ) {
                $meta          = GFFormsModel::unserialize( $row->display_meta );
                $notifications = GFFormsModel::unserialize( $row->notifications );

                if ( ! is_array( $meta ) ) {
                    $meta = [];
                }

                // Very old forms keep their notifications in the main meta.
                if ( ! is_array( $notifications ) ) {
                    $notifications = $meta['notifications'] ?? [];
                }

                $data[ (int) $row->form_id ] = [
                    'f' => $this->clean_list( array_map( 'wp_strip_all_tags', $this->get_field_labels( $meta['fields'] ?? [] ) ) ),
                    'n' => $this->clean_list( $this->get_recipients( $notifications ) ),
                ];
            }
        }

        return $data;
    }

    /**
     * Collect field labels, including those nested in a repeater.
     *
     * @param mixed $fields Raw fields.
     * @return string[]
     */
    private function get_field_labels( $fields ): array {
        $labels = [];

        foreach ( is_array( $fields ) ? $fields : [] as $field ) {
            $field    = (array) $field;
            $labels[] = is_string( $field['label'] ?? null ) ? $field['label'] : '';
            $labels[] = is_string( $field['adminLabel'] ?? null ) ? $field['adminLabel'] : '';

            if ( ! empty( $field['fields'] ) ) {
                $labels = array_merge( $labels, $this->get_field_labels( $field['fields'] ) );
            }
        }

        return $labels;
    }

    /**
     * Collect the addresses notifications are sent to (To, routing, CC, BCC).
     *
     * @param mixed $notifications Raw notifications.
     * @return string[]
     */
    private function get_recipients( $notifications ): array {
        $recipients = [];

        foreach ( is_array( $notifications ) ? $notifications : [] as $notification ) {
            if ( ! is_array( $notification ) ) {
                continue;
            }

            $to_type = $notification['toType'] ?? 'email';

            if ( 'email' === $to_type ) {
                $recipients[] = $notification['to'] ?? '';
            } elseif ( 'routing' === $to_type && is_array( $notification['routing'] ?? null ) ) {
                $recipients = array_merge( $recipients, array_column( $notification['routing'], 'email' ) );
            }

            $recipients[] = $notification['cc'] ?? '';
            $recipients[] = $notification['bcc'] ?? '';
        }

        // Only administrators may see the address behind {admin_email}.
        $admin_email = current_user_can( 'manage_options' ) ? get_bloginfo( 'admin_email' ) : '{admin_email}';

        return array_map(
            static function ( $recipient ) use ( $admin_email ) {
                return is_string( $recipient ) ? str_replace( '{admin_email}', $admin_email, $recipient ) : '';
            },
            $recipients
        );
    }

    /**
     * Trim, then drop empty values and duplicates.
     *
     * @param array $values Raw strings.
     * @return string[]
     */
    private function clean_list( array $values ): array {
        $values = array_map(
            static function ( $value ) {
                return is_scalar( $value ) ? trim( (string) $value ) : '';
            },
            $values
        );

        return array_values( array_unique( array_filter( $values, 'strlen' ) ) );
    }

    /**
     * Get translated strings used by the admin script.
     *
     * @return array<string, mixed>
     */
    private function get_script_translations(): array {
        return [
            'strings' => [
                'No forms match your search.' => __( 'No forms match your search.', 'gf-live-search' ),
                'Loading all forms…'          => __( 'Loading all forms…', 'gf-live-search' ),
                'The complete list could not be loaded. Some forms may be missing.' => __( 'The complete list could not be loaded. Some forms may be missing.', 'gf-live-search' ),
                'Retry'                       => __( 'Retry', 'gf-live-search' ),
                'Field:'                      => __( 'Field:', 'gf-live-search' ),
                'Notification to:'            => __( 'Notification to:', 'gf-live-search' ),
                'Choose what Ctrl/Cmd+F does' => __( 'Choose what Ctrl/Cmd+F does', 'gf-live-search' ),
                'Ctrl/Cmd+F'                  => __( 'Ctrl/Cmd+F', 'gf-live-search' ),
                'Use browser find'            => __( 'Use browser find', 'gf-live-search' ),
                'Focus this search'           => __( 'Focus this search', 'gf-live-search' ),
            ],
            'plurals' => [
                '%d form' => [
                    _n( '%d form', '%d forms', 0, 'gf-live-search' ),
                    _n( '%d form', '%d forms', 1, 'gf-live-search' ),
                    _n( '%d form', '%d forms', 2, 'gf-live-search' ),
                ],
            ],
        ];
    }
}

GF_Live_Search::get_instance();

/**
 * Register with Guilamu Bug Reporter (if installed).
 */
add_action( 'plugins_loaded', function () {
    if ( class_exists( 'Guilamu_Bug_Reporter' ) ) {
        Guilamu_Bug_Reporter::register( array(
            'slug'        => 'gf-live-search',
            'name'        => 'GF Live Search',
            'version'     => GF_LIVE_SEARCH_VERSION,
            'github_repo' => 'guilamu/gf-live-search',
        ) );
    }
}, 20 );

/**
 * Add "Report a Bug" link to the plugin row in Plugins > Installed Plugins.
 */
add_filter( 'plugin_row_meta', function ( array $links, string $file ): array {
    if ( plugin_basename( __FILE__ ) !== $file ) {
        return $links;
    }

    // "View details" thickbox link — same pattern as WordPress.org-hosted plugins.
    $links[] = sprintf(
        '<a href="%s" class="thickbox open-plugin-details-modal" aria-label="%s" data-title="%s">%s</a>',
        esc_url( self_admin_url(
            'plugin-install.php?tab=plugin-information&plugin=gf-live-search&TB_iframe=true&width=772&height=926'
        ) ),
        esc_attr__( 'More information about GF Live Search', 'gf-live-search' ),
        esc_attr__( 'GF Live Search', 'gf-live-search' ),
        esc_html__( 'View details', 'gf-live-search' )
    );

    if ( class_exists( 'Guilamu_Bug_Reporter' ) ) {
        $links[] = sprintf(
            '<a href="#" class="guilamu-bug-report-btn" data-plugin-slug="gf-live-search" data-plugin-name="%s">%s</a>',
            esc_attr__( 'GF Live Search', 'gf-live-search' ),
            esc_html__( '🐛 Report a Bug', 'gf-live-search' )
        );
    } else {
        $links[] = sprintf(
            '<a href="%s" target="_blank" rel="noopener noreferrer">%s</a>',
            'https://github.com/guilamu/guilamu-bug-reporter/releases',
            esc_html__( '🐛 Report a Bug (install Bug Reporter)', 'gf-live-search' )
        );
    }

    return $links;
}, 10, 2 );
