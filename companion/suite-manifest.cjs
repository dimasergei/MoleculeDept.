'use strict';
// Reviewed PureStudio Suite method/path inventory. Blocked entries remain visible in coverage accounting; only named enabled entries are callable.
module.exports=Object.freeze([
  {
    "name": "post_jobs",
    "method": "POST",
    "path": "/jobs",
    "workspace": "Video",
    "risk": "approval",
    "desc": "Accept a legacy video job and return its tracking information."
  },
  {
    "name": "get_jobs",
    "method": "GET",
    "path": "/jobs",
    "workspace": "Video",
    "risk": "read",
    "desc": "Read video job history and output states.",
    "projection": "media"
  },
  {
    "name": "get_videos_key",
    "method": "GET",
    "path": "/videos/{key}",
    "workspace": "Video",
    "risk": "block",
    "desc": "Preview or download a completed video.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "get_api_autopilot",
    "method": "GET",
    "path": "/api/autopilot",
    "workspace": "Autopilot",
    "risk": "read",
    "desc": "Read the daily plan and run history.",
    "projection": "autopilot"
  },
  {
    "name": "get_api_autopilot_overview",
    "method": "GET",
    "path": "/api/autopilot/overview",
    "workspace": "Autopilot",
    "risk": "read",
    "desc": "Build the Autopilot summary and evidence panels.",
    "projection": "counts"
  },
  {
    "name": "post_api_autopilot_schedule",
    "method": "POST",
    "path": "/api/autopilot/schedule",
    "workspace": "Autopilot",
    "risk": "approval",
    "desc": "Replace daily schedule settings and related switches.",
    "vpn": true
  },
  {
    "name": "post_api_autopilot_run",
    "method": "POST",
    "path": "/api/autopilot/run",
    "workspace": "Autopilot",
    "risk": "approval",
    "desc": "Request a manual run.",
    "vpn": true
  },
  {
    "name": "get_autopilot",
    "method": "GET",
    "path": "/autopilot",
    "workspace": "Autopilot",
    "risk": "block",
    "desc": "Serve the Autopilot screen.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_home",
    "method": "GET",
    "path": "/",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve the same home screen.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_growth",
    "method": "GET",
    "path": "/growth",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve Growth.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_studio",
    "method": "GET",
    "path": "/studio",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve Studio.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_fleet",
    "method": "GET",
    "path": "/fleet",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve Fleet.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_video",
    "method": "GET",
    "path": "/video",
    "workspace": "Video",
    "risk": "block",
    "desc": "Serve the complete video editor.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_shell_js",
    "method": "GET",
    "path": "/shell.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve shared navigation and panel logic.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_style_css",
    "method": "GET",
    "path": "/style.css",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve shared styles.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_mobile",
    "method": "GET",
    "path": "/mobile",
    "workspace": "Devices",
    "risk": "block",
    "desc": "Serve the complete Android tool.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_antidetect",
    "method": "GET",
    "path": "/antidetect",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Serve the complete browser tool.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_settings",
    "method": "GET",
    "path": "/settings",
    "workspace": "Settings",
    "risk": "block",
    "desc": "Serve the configuration screen.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_intelligence",
    "method": "GET",
    "path": "/intelligence",
    "workspace": "Intelligence",
    "risk": "block",
    "desc": "Serve the SEO Intelligence workspace.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_research_css",
    "method": "GET",
    "path": "/research.css",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve the local research layout, responsive controls and print styles.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_research_js",
    "method": "GET",
    "path": "/research.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve local search, comparison charts, filters and editors.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_trial_js",
    "method": "GET",
    "path": "/trial.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Compare provider totals locally in the browser.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_reports_js",
    "method": "GET",
    "path": "/reports.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve report presets, local layout controls and static HTML export.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_perception_js",
    "method": "GET",
    "path": "/perception.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve brand comparisons and filters.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_keywords_js",
    "method": "GET",
    "path": "/keywords.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve keyword exploration and browser lists.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_writing_js",
    "method": "GET",
    "path": "/writing.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve the unsaved draft editor.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_suite_bridge_js",
    "method": "GET",
    "path": "/suite-bridge.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve the local Admin Studio pairing script.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_enterprise_js",
    "method": "GET",
    "path": "/enterprise.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve the Action Center and report controls.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_enterprise_css",
    "method": "GET",
    "path": "/enterprise.css",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve report control styles.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_positions_js",
    "method": "GET",
    "path": "/positions.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve organic position file controls.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_operations_js",
    "method": "GET",
    "path": "/operations.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve controls for tasks, crawl searches, prompt review, experiments and report schedules.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_intelligence_portable",
    "method": "GET",
    "path": "/intelligence/portable",
    "workspace": "Intelligence",
    "risk": "block",
    "desc": "Open the unpopulated offline dashboard.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "post_api_intelligence_references_import",
    "method": "POST",
    "path": "/api/intelligence/references/import",
    "workspace": "Intelligence",
    "risk": "block",
    "desc": "Select provider and domain by query. Stream application/octet-stream.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "post_api_intelligence_references_search",
    "method": "POST",
    "path": "/api/intelligence/references/search",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Filter domain, target, mode, provider, source, phrase, since, until, offset and limit.",
    "raw": [
      "domain",
      "mode",
      "target",
      "source",
      "phrase",
      "since",
      "until",
      "provider",
      "offset",
      "limit"
    ]
  },
  {
    "name": "post_api_intelligence_verification",
    "method": "POST",
    "path": "/api/intelligence/verification",
    "workspace": "Intelligence",
    "risk": "network",
    "desc": "Approve 1–50 imported ids with confirm and vpn both true.",
    "vpn": true,
    "raw": [
      "ids",
      "confirm",
      "vpn"
    ]
  },
  {
    "name": "post_api_intelligence_paired_google",
    "method": "POST",
    "path": "/api/intelligence/paired_google",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Validate dated paired totals, pages, queries and channels. Return a receipt only.",
    "raw": [
      "current",
      "previous",
      "gsc",
      "ga4"
    ]
  },
  {
    "name": "post_api_intelligence_local_answers_models",
    "method": "POST",
    "path": "/api/intelligence/local_answers/models",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Read installed local models.",
    "raw": []
  },
  {
    "name": "post_api_intelligence_local_answers_configure",
    "method": "POST",
    "path": "/api/intelligence/local_answers/configure",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Choose model and enabled.",
    "raw": [
      "model",
      "enabled"
    ]
  },
  {
    "name": "post_api_intelligence_local_answers_start",
    "method": "POST",
    "path": "/api/intelligence/local_answers/start",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Request a run with confirmed true.",
    "raw": [
      "confirmed"
    ]
  },
  {
    "name": "post_api_intelligence_ai_bing",
    "method": "POST",
    "path": "/api/intelligence/ai/bing",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Supply start, end and text. See Bing.",
    "raw": [
      "text",
      "start",
      "end"
    ]
  },
  {
    "name": "get_api_intelligence",
    "method": "GET",
    "path": "/api/intelligence",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Read site, campaign and 45 local modules. Writing starts blank. Check individual errors.",
    "projection": "counts"
  },
  {
    "name": "post_api_intelligence_tasks",
    "method": "POST",
    "path": "/api/intelligence/tasks",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Append a task decision with returned id, version, evidence_key, owner, state and optional due (YYYY-MM-DD) and note.",
    "raw": [
      "id",
      "version",
      "owner",
      "due",
      "state",
      "note",
      "evidence_key"
    ]
  },
  {
    "name": "post_api_intelligence_tasks_history",
    "method": "POST",
    "path": "/api/intelligence/tasks/history",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Supply only the saved task id to read its history.",
    "raw": [
      "id"
    ]
  },
  {
    "name": "post_api_intelligence_web_index",
    "method": "POST",
    "path": "/api/intelligence/web_index",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Search saved pages with optional target, mode (domain, host, prefix or exact), phrase, days, source and as_of (YYYY-MM-DD).",
    "raw": [
      "target",
      "mode",
      "phrase",
      "days",
      "source",
      "as_of"
    ]
  },
  {
    "name": "post_api_intelligence_prompts",
    "method": "POST",
    "path": "/api/intelligence/prompts",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Track provider, cohort, cadence_days, optional location and language, and either prompt or starter: true. Use only integer id and Boolean enabled to toggle.",
    "raw": [
      "provider",
      "prompt",
      "cohort",
      "cadence_days",
      "location",
      "language",
      "starter",
      "id",
      "enabled"
    ]
  },
  {
    "name": "post_api_intelligence_experiments",
    "method": "POST",
    "path": "/api/intelligence/experiments",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Compare pages with source (CSV, Google or Daily). Daily also needs weeks, change_date and CSV text. Include URL arrays test and control.",
    "raw": [
      "source",
      "test",
      "control",
      "text",
      "weeks",
      "change_date"
    ]
  },
  {
    "name": "post_api_intelligence_delivery",
    "method": "POST",
    "path": "/api/intelligence/delivery",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Save report settings. Fields are enabled, frequency, time (HH:MM), weekday (Monday 0), monthday (1–31), brand, title, accent (#RRGGBB) and reports (IDs from available).",
    "raw": [
      "enabled",
      "frequency",
      "time",
      "weekday",
      "monthday",
      "brand",
      "title",
      "accent",
      "reports"
    ]
  },
  {
    "name": "post_api_intelligence_delivery_generate",
    "method": "POST",
    "path": "/api/intelligence/delivery/generate",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Supply confirmed: true to generate a manual copy using saved settings.",
    "raw": [
      "confirmed"
    ]
  },
  {
    "name": "get_api_intelligence_delivery_report_id",
    "method": "GET",
    "path": "/api/intelligence/delivery/{report_id}",
    "workspace": "Intelligence",
    "risk": "block",
    "desc": "Download retained HTML by 32-character lowercase hex ID from the inventory.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "post_api_intelligence_domain",
    "method": "POST",
    "path": "/api/intelligence/domain",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Read positions, imported links and audit evidence for a bare host."
  },
  {
    "name": "post_api_intelligence_competitive",
    "method": "POST",
    "path": "/api/intelligence/competitive",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Import dated organic and paid observations for domain comparison."
  },
  {
    "name": "post_api_intelligence_positions_export",
    "method": "POST",
    "path": "/api/intelligence/positions/export",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Preview or confirm a single organic vendor export.",
    "raw": [
      "text",
      "source",
      "date",
      "country",
      "location",
      "device",
      "depth",
      "domain",
      "engine",
      "volume_column",
      "difficulty_column",
      "confirm"
    ]
  },
  {
    "name": "post_api_intelligence_social",
    "method": "POST",
    "path": "/api/intelligence/social",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Add daily post observations to the local benchmark."
  },
  {
    "name": "post_api_intelligence_maps",
    "method": "POST",
    "path": "/api/intelligence/maps",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Add measured positions from an authorized grid."
  },
  {
    "name": "post_api_intelligence_backlink_audit_browse",
    "method": "POST",
    "path": "/api/intelligence/backlink_audit/browse",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Search saved publisher domains. Returns 200 pairs per page in publisher, source and destination order."
  },
  {
    "name": "post_api_intelligence_backlink_audit_decision",
    "method": "POST",
    "path": "/api/intelligence/backlink_audit/decision",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Set or clear a review label for a known external publisher."
  },
  {
    "name": "post_api_intelligence_release_compare",
    "method": "POST",
    "path": "/api/intelligence/release/compare",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Read a detailed matched-path comparison from two saved crawls."
  },
  {
    "name": "post_api_intelligence_pulse_configure",
    "method": "POST",
    "path": "/api/intelligence/pulse/configure",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Save daily capture preferences and future alert thresholds."
  },
  {
    "name": "post_api_intelligence_pulse_capture",
    "method": "POST",
    "path": "/api/intelligence/pulse/capture",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Capture manual aggregates. Check saved and reason."
  },
  {
    "name": "post_api_intelligence_traffic",
    "method": "POST",
    "path": "/api/intelligence/traffic",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Merge monthly visits per market, host and channel."
  },
  {
    "name": "post_api_intelligence_perception",
    "method": "POST",
    "path": "/api/intelligence/perception",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Add complete reviewed public brand panels."
  },
  {
    "name": "post_api_intelligence_perception_filter",
    "method": "POST",
    "path": "/api/intelligence/perception/filter",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Recompute brand comparisons on matching observations without saving filters."
  },
  {
    "name": "post_api_intelligence_magic",
    "method": "POST",
    "path": "/api/intelligence/magic",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Read local keywords, group ideas, page overlap and strategy."
  },
  {
    "name": "post_api_intelligence_writing",
    "method": "POST",
    "path": "/api/intelligence/writing",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Analyze one private draft in memory.",
    "raw": [
      "text",
      "title",
      "description",
      "keywords",
      "audience"
    ]
  },
  {
    "name": "post_api_intelligence_logs",
    "method": "POST",
    "path": "/api/intelligence/logs",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Validate LogInput manually and replace the local log aggregates after confirmation.",
    "raw": [
      "text",
      "confirmed"
    ]
  },
  {
    "name": "post_api_intelligence_extraction",
    "method": "POST",
    "path": "/api/intelligence/extraction",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Save new rules for subsequent Pure homepage audits. An empty list disables them."
  },
  {
    "name": "post_api_intelligence_register",
    "method": "POST",
    "path": "/api/intelligence/register",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Record an event and exclude the publisher and parent from suggestions after confirmation."
  },
  {
    "name": "post_api_intelligence_links",
    "method": "POST",
    "path": "/api/intelligence/links",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Merge backlink export rows and return an import receipt."
  },
  {
    "name": "post_api_intelligence_console",
    "method": "POST",
    "path": "/api/intelligence/console",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Replace the page or query report and return import metadata."
  },
  {
    "name": "post_api_intelligence_rankings",
    "method": "POST",
    "path": "/api/intelligence/rankings",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Append measured rank observations, rejecting conflicting history."
  },
  {
    "name": "post_api_intelligence_answers",
    "method": "POST",
    "path": "/api/intelligence/answers",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Import manually reviewed public answer evidence."
  },
  {
    "name": "post_api_intelligence_sync",
    "method": "POST",
    "path": "/api/intelligence/sync",
    "workspace": "Intelligence",
    "risk": "network",
    "desc": "Request one read-only Google sync. Check success and failure per source.",
    "vpn": true
  },
  {
    "name": "post_api_intelligence_ai",
    "method": "POST",
    "path": "/api/intelligence/ai",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Save a reviewed public answer once per canonical answer URL.",
    "raw": [
      "provider",
      "prompt",
      "answer_url",
      "cited_urls",
      "mentioned",
      "confirmed",
      "observed_at"
    ]
  },
  {
    "name": "post_api_intelligence_command",
    "method": "POST",
    "path": "/api/intelligence/command",
    "workspace": "Intelligence",
    "risk": "block",
    "desc": "Return a summary or request a site audit, a due link check or both. Read message and check the underlying job.",
    "reason": "Existing typed report and gated audit/discovery operations cover command interface."
  },
  {
    "name": "get_api_settings",
    "method": "GET",
    "path": "/api/settings",
    "workspace": "Settings",
    "risk": "read",
    "desc": "Read saved state, checks and masked settings.",
    "projection": "settings"
  },
  {
    "name": "post_api_settings",
    "method": "POST",
    "path": "/api/settings",
    "workspace": "Settings",
    "risk": "block",
    "desc": "Persist partial changes to the allowed settings.",
    "reason": "Credential settings remain in original owner UI."
  },
  {
    "name": "post_api_settings_test_service",
    "method": "POST",
    "path": "/api/settings/test/{service}",
    "workspace": "Settings",
    "risk": "approval",
    "desc": "Run the named connection probe. This may contact a provider.",
    "projection": "status"
  },
  {
    "name": "post_api_settings_wordpress_connect",
    "method": "POST",
    "path": "/api/settings/wordpress/connect",
    "workspace": "Settings",
    "risk": "block",
    "desc": "Start the local WordPress.com authorization flow.",
    "reason": "OAuth must be completed by user."
  },
  {
    "name": "post_api_video_batch_matrix",
    "method": "POST",
    "path": "/api/video/batch-matrix",
    "workspace": "Video",
    "risk": "approval",
    "desc": "Validate clip combinations, enqueue renders and return job IDs.",
    "projection": "media"
  },
  {
    "name": "get_api_video_raw_name",
    "method": "GET",
    "path": "/api/video/raw/{name}",
    "workspace": "Video",
    "risk": "block",
    "desc": "Serve a local input for preview.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "get_api_video_key_karaoke",
    "method": "GET",
    "path": "/api/video/{key}/karaoke",
    "workspace": "Video",
    "risk": "read",
    "desc": "Retrieve word-level caption output for a video.",
    "projection": "media"
  },
  {
    "name": "post_api_video_ingest",
    "method": "POST",
    "path": "/api/video/ingest",
    "workspace": "Video",
    "risk": "approval",
    "desc": "Import supported source media.",
    "projection": "media"
  },
  {
    "name": "get_ads",
    "method": "GET",
    "path": "/ads",
    "workspace": "Ads",
    "risk": "block",
    "desc": "Serve the full creative library.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_api_ads",
    "method": "GET",
    "path": "/api/ads",
    "workspace": "Ads",
    "risk": "read",
    "desc": "Read watches and saved creatives.",
    "projection": "ads"
  },
  {
    "name": "post_api_ads_watch",
    "method": "POST",
    "path": "/api/ads/watch",
    "workspace": "Ads",
    "risk": "local",
    "desc": "Add an ad watch. Existing pairs are left intact."
  },
  {
    "name": "delete_api_ads_watch_key",
    "method": "DELETE",
    "path": "/api/ads/watch/{key}",
    "workspace": "Ads",
    "risk": "local",
    "desc": "Remove a watch."
  },
  {
    "name": "post_api_ads_capture",
    "method": "POST",
    "path": "/api/ads/capture",
    "workspace": "Ads",
    "risk": "approval",
    "desc": "Collect references and save available assets.",
    "vpn": true,
    "projection": "counts"
  },
  {
    "name": "get_api_ads_key_asset_kind",
    "method": "GET",
    "path": "/api/ads/{key}/asset/{kind}",
    "workspace": "Ads",
    "risk": "block",
    "desc": "Return a local creative asset or screenshot.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "put_api_ads_key",
    "method": "PUT",
    "path": "/api/ads/{key}",
    "workspace": "Ads",
    "risk": "local",
    "desc": "Edit a saved creative's organization fields."
  },
  {
    "name": "post_api_ads_key_brief",
    "method": "POST",
    "path": "/api/ads/{key}/brief",
    "workspace": "Ads",
    "risk": "approval",
    "desc": "Generate a creative brief.",
    "projection": "draft"
  },
  {
    "name": "post_api_ads_key_remix",
    "method": "POST",
    "path": "/api/ads/{key}/remix",
    "workspace": "Ads",
    "risk": "approval",
    "desc": "Prepare editable, transcribed cuts for the timeline.",
    "projection": "media"
  },
  {
    "name": "get_audit",
    "method": "GET",
    "path": "/audit",
    "workspace": "Audit",
    "risk": "block",
    "desc": "Serve Site Audit.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_outreach",
    "method": "GET",
    "path": "/outreach",
    "workspace": "CRM",
    "risk": "block",
    "desc": "Serve the full Outreach workspace.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "post_api_audit",
    "method": "POST",
    "path": "/api/audit",
    "workspace": "Audit",
    "risk": "network",
    "desc": "Start a crawl with the requested limits.",
    "vpn": true
  },
  {
    "name": "get_api_audit",
    "method": "GET",
    "path": "/api/audit",
    "workspace": "Audit",
    "risk": "read",
    "desc": "List audit runs.",
    "projection": "audit"
  },
  {
    "name": "post_api_audit_key_stop",
    "method": "POST",
    "path": "/api/audit/{key}/stop",
    "workspace": "Audit",
    "risk": "local",
    "desc": "Request a crawl stop."
  },
  {
    "name": "post_api_audit_key_complete_sitemap",
    "method": "POST",
    "path": "/api/audit/{key}/complete-sitemap",
    "workspace": "Audit",
    "risk": "network",
    "desc": "Save a separate, resumable report for a capped crawl and check only its remaining sitemap URLs.",
    "vpn": true
  },
  {
    "name": "post_api_audit_key_retry_rendering",
    "method": "POST",
    "path": "/api/audit/{key}/retry-rendering",
    "workspace": "Audit",
    "risk": "network",
    "desc": "Retry incomplete or failed eligible JavaScript captures in a separate audit.",
    "vpn": true
  },
  {
    "name": "post_api_audit_key_resume",
    "method": "POST",
    "path": "/api/audit/{key}/resume",
    "workspace": "Audit",
    "risk": "network",
    "desc": "Resume a stopped or interrupted audit with the original settings and fresh VPN confirmation.",
    "vpn": true
  },
  {
    "name": "get_api_audit_key",
    "method": "GET",
    "path": "/api/audit/{key}",
    "workspace": "Audit",
    "risk": "read",
    "desc": "Read an audit report with filters and pagination."
  },
  {
    "name": "get_api_audit_key_page",
    "method": "GET",
    "path": "/api/audit/{key}/page",
    "workspace": "Audit",
    "risk": "read",
    "desc": "Inspect one crawled URL."
  },
  {
    "name": "get_api_audit_key_export_csv",
    "method": "GET",
    "path": "/api/audit/{key}/export.csv",
    "workspace": "Audit",
    "risk": "block",
    "desc": "Download the filtered page report.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "get_api_audit_key_diff",
    "method": "GET",
    "path": "/api/audit/{key}/diff",
    "workspace": "Audit",
    "risk": "read",
    "desc": "Compare with the preceding matching crawl."
  },
  {
    "name": "get_api_outreach",
    "method": "GET",
    "path": "/api/outreach",
    "workspace": "CRM",
    "risk": "read",
    "desc": "Read CRM records, activity and campaign information.",
    "projection": "crm"
  },
  {
    "name": "post_api_outreach_harvest",
    "method": "POST",
    "path": "/api/outreach/harvest",
    "workspace": "CRM",
    "risk": "approval",
    "desc": "Research and store potential publisher records.",
    "vpn": true,
    "projection": "crm"
  },
  {
    "name": "put_api_outreach_prospects_key",
    "method": "PUT",
    "path": "/api/outreach/prospects/{key}",
    "workspace": "CRM",
    "risk": "local",
    "desc": "Update a prospect, including review fields.",
    "projection": "crm"
  },
  {
    "name": "post_api_outreach_prospects_key_draft",
    "method": "POST",
    "path": "/api/outreach/prospects/{key}/draft",
    "workspace": "CRM",
    "risk": "approval",
    "desc": "Prepare an outreach draft for review.",
    "projection": "draft"
  },
  {
    "name": "post_api_outreach_prospects_key_sequence",
    "method": "POST",
    "path": "/api/outreach/prospects/{key}/sequence",
    "workspace": "CRM",
    "risk": "approval",
    "desc": "Set up a mail sequence. The mail worker can send it.",
    "vpn": true,
    "projection": "counts"
  },
  {
    "name": "post_api_outreach_prospects_key_stop",
    "method": "POST",
    "path": "/api/outreach/prospects/{key}/stop",
    "workspace": "CRM",
    "risk": "local",
    "desc": "Stop the sequence and optionally suppress the address.",
    "projection": "crm"
  },
  {
    "name": "post_api_outreach_prospects_key_check",
    "method": "POST",
    "path": "/api/outreach/prospects/{key}/check",
    "workspace": "CRM",
    "risk": "network",
    "desc": "Check the recorded public placement.",
    "vpn": true,
    "projection": "counts"
  },
  {
    "name": "post_api_outreach_citations",
    "method": "POST",
    "path": "/api/outreach/citations",
    "workspace": "CRM",
    "risk": "approval",
    "desc": "Record or check a local citation."
  },
  {
    "name": "put_api_outreach_diversity",
    "method": "PUT",
    "path": "/api/outreach/diversity",
    "workspace": "CRM",
    "risk": "local",
    "desc": "Save anchor diversity targets."
  },
  {
    "name": "get_api_outreach_diversity",
    "method": "GET",
    "path": "/api/outreach/diversity",
    "workspace": "CRM",
    "risk": "read",
    "desc": "Calculate the campaign's anchor breakdown."
  },
  {
    "name": "get_api_outreach_placements_kind",
    "method": "GET",
    "path": "/api/outreach/placements.{kind}",
    "workspace": "CRM",
    "risk": "block",
    "desc": "Export a placement report.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "post_api_mobile_queue",
    "method": "POST",
    "path": "/api/mobile/queue",
    "workspace": "Devices",
    "risk": "block",
    "desc": "Schedule Android work.",
    "projection": "mobile",
    "reason": "Android scheduled task may rotate/warmup/outreach accounts; no arbitrary automation."
  },
  {
    "name": "get_api_mobile_queue",
    "method": "GET",
    "path": "/api/mobile/queue",
    "workspace": "Devices",
    "risk": "read",
    "desc": "Read Android jobs and states.",
    "projection": "mobile"
  },
  {
    "name": "delete_api_mobile_queue_key",
    "method": "DELETE",
    "path": "/api/mobile/queue/{key}",
    "workspace": "Devices",
    "risk": "local",
    "desc": "Mark an active or queued item cancelled."
  },
  {
    "name": "post_api_mobile_queue_key_resume",
    "method": "POST",
    "path": "/api/mobile/queue/{key}/resume",
    "workspace": "Devices",
    "risk": "block",
    "desc": "Revalidate and resume an eligible device job.",
    "projection": "mobile",
    "reason": "Resuming arbitrary mobile job may cause external views/posts/outreach."
  },
  {
    "name": "get_api_mobile_tiktok_main",
    "method": "GET",
    "path": "/api/mobile/tiktok/main",
    "workspace": "Devices",
    "risk": "read",
    "desc": "Inspect the approved Main clip set and prior actions.",
    "projection": "media"
  },
  {
    "name": "post_api_mobile_tiktok_main",
    "method": "POST",
    "path": "/api/mobile/tiktok/main",
    "workspace": "Devices",
    "risk": "block",
    "desc": "Perform the selected, guarded Main clip action.",
    "projection": "media",
    "reason": "Mobile video submission may post externally; existing account action controls remain separate."
  },
  {
    "name": "get_api_mobile_devices",
    "method": "GET",
    "path": "/api/mobile/devices",
    "workspace": "Devices",
    "risk": "read",
    "desc": "List simulated or attached devices.",
    "projection": "mobile"
  },
  {
    "name": "get_api_mobile_devices_serial_network",
    "method": "GET",
    "path": "/api/mobile/devices/{serial}/network",
    "workspace": "Devices",
    "risk": "read",
    "desc": "Check the selected device's network state.",
    "projection": "counts"
  },
  {
    "name": "post_api_mobile_devices_serial_clone_app",
    "method": "POST",
    "path": "/api/mobile/devices/{serial}/clone-app",
    "workspace": "Devices",
    "risk": "block",
    "desc": "Request an existing app for another Android user.",
    "reason": "Application clone automation may bypass platform account/device constraints."
  },
  {
    "name": "get_api_mobile_logs",
    "method": "GET",
    "path": "/api/mobile/logs",
    "workspace": "Devices",
    "risk": "read",
    "desc": "Read mobile activity.",
    "projection": "logs"
  },
  {
    "name": "post_api_mobile_kind",
    "method": "POST",
    "path": "/api/mobile/{kind}",
    "workspace": "Devices",
    "risk": "block",
    "desc": "Run a supported simulated or authorized device action.",
    "reason": "Unrestricted rotate/warmup/outreach device automation is not exposed."
  },
  {
    "name": "get_api_workflows",
    "method": "GET",
    "path": "/api/workflows",
    "workspace": "Browser",
    "risk": "read",
    "desc": "List saved browser workflows.",
    "projection": "workflow"
  },
  {
    "name": "post_api_workflows",
    "method": "POST",
    "path": "/api/workflows",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Save a workflow definition.",
    "reason": "Arbitrary browser workflow scripts are not exposed."
  },
  {
    "name": "post_api_workflows_run",
    "method": "POST",
    "path": "/api/workflows/run",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Run the selected browser workflow.",
    "reason": "Arbitrary browser workflow execution is not exposed."
  },
  {
    "name": "get_api_workflows_screens_profile_name",
    "method": "GET",
    "path": "/api/workflows/screens/{profile}/{name}",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Return a stored workflow screenshot.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "post_api_antidetect_workflows_run_batch",
    "method": "POST",
    "path": "/api/antidetect/workflows/run-batch",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Apply a workflow across the requested profiles.",
    "reason": "Bulk arbitrary browser workflows are not exposed."
  },
  {
    "name": "get_api_domains",
    "method": "GET",
    "path": "/api/domains",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Read domain opportunities."
  },
  {
    "name": "post_api_domains",
    "method": "POST",
    "path": "/api/domains",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Collect domain opportunities from research.",
    "vpn": true
  },
  {
    "name": "post_api_domains_check",
    "method": "POST",
    "path": "/api/domains/check",
    "workspace": "SEO",
    "risk": "network",
    "desc": "Refresh selected opportunity statuses.",
    "vpn": true
  },
  {
    "name": "get_api_domains_harvest",
    "method": "GET",
    "path": "/api/domains/harvest",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Read stored research targets."
  },
  {
    "name": "post_api_domains_harvest",
    "method": "POST",
    "path": "/api/domains/harvest",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Collect and store search targets.",
    "vpn": true
  },
  {
    "name": "post_api_domains_bulk",
    "method": "POST",
    "path": "/api/domains/bulk",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Run keyword expansion, registration checks or link checks.",
    "vpn": true
  },
  {
    "name": "get_api_campaigns",
    "method": "GET",
    "path": "/api/campaigns",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Read campaign, placement and schedule data."
  },
  {
    "name": "post_api_campaigns",
    "method": "POST",
    "path": "/api/campaigns",
    "workspace": "SEO",
    "risk": "local",
    "desc": "Create a publishing plan."
  },
  {
    "name": "post_api_campaigns_key_schedule",
    "method": "POST",
    "path": "/api/campaigns/{key}/schedule",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Update scheduled campaign work.",
    "vpn": true
  },
  {
    "name": "post_api_campaigns_key_action",
    "method": "POST",
    "path": "/api/campaigns/{key}/{action}",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Generate content, publish or run discovery.",
    "vpn": true
  },
  {
    "name": "get_api_seo_indexing",
    "method": "GET",
    "path": "/api/seo/indexing",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Read indexing queue details."
  },
  {
    "name": "post_api_seo_indexing",
    "method": "POST",
    "path": "/api/seo/indexing",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Add discovery requests to the queue.",
    "vpn": true
  },
  {
    "name": "post_api_seo_indexing_key_action",
    "method": "POST",
    "path": "/api/seo/indexing/{key}/{action}",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Retry or cancel an eligible request.",
    "vpn": true
  },
  {
    "name": "get_studio_js",
    "method": "GET",
    "path": "/studio.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Serve shared Studio scripts.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_api_antidetect_profiles",
    "method": "GET",
    "path": "/api/antidetect/profiles",
    "workspace": "Browser",
    "risk": "read",
    "desc": "List browser profiles.",
    "projection": "browsers"
  },
  {
    "name": "get_api_antidetect_logs",
    "method": "GET",
    "path": "/api/antidetect/logs",
    "workspace": "Browser",
    "risk": "read",
    "desc": "Read browser events.",
    "projection": "logs"
  },
  {
    "name": "post_api_antidetect_profiles",
    "method": "POST",
    "path": "/api/antidetect/profiles",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Create a persistent profile.",
    "reason": "Profile creation can alter identity/fingerprint/proxy configuration."
  },
  {
    "name": "post_api_antidetect_profiles_key_launch",
    "method": "POST",
    "path": "/api/antidetect/profiles/{key}/launch",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Launch a browser context.",
    "vpn": true,
    "projection": "browsers",
    "reason": "Existing browser profiles may carry stealth engine/proxy/fingerprint settings not disclosed through safe metadata. Use ordinary paired browser or local owner profile controller."
  },
  {
    "name": "post_api_antidetect_profiles_key_close",
    "method": "POST",
    "path": "/api/antidetect/profiles/{key}/close",
    "workspace": "Browser",
    "risk": "local",
    "desc": "Close a running context."
  },
  {
    "name": "post_api_antidetect_profiles_key_check_ip",
    "method": "POST",
    "path": "/api/antidetect/profiles/{key}/check-ip",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Check the profile's external network path.",
    "vpn": true,
    "projection": "counts",
    "reason": "Existing browser profiles may carry stealth engine/proxy/fingerprint settings not disclosed through safe metadata. Use ordinary paired browser or local owner profile controller."
  },
  {
    "name": "delete_api_antidetect_profiles_key",
    "method": "DELETE",
    "path": "/api/antidetect/profiles/{key}",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Delete the selected profile and associated local state.",
    "reason": "Destructive profile deletion remains in owner UI."
  },
  {
    "name": "post_api_antidetect_solve_captcha",
    "method": "POST",
    "path": "/api/antidetect/solve-captcha",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Provider-backed image check. Potential external data transfer and cost.",
    "reason": "CAPTCHA solving and challenge workarounds are not exposed."
  },
  {
    "name": "post_api_antidetect_profiles_key_preferences",
    "method": "POST",
    "path": "/api/antidetect/profiles/{key}/preferences",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Change profile preferences.",
    "reason": "Profile preferences may change browser identity/fingerprints."
  },
  {
    "name": "post_api_antidetect_profiles_key_cookies_export",
    "method": "POST",
    "path": "/api/antidetect/profiles/{key}/cookies/export",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Export sensitive profile session data.",
    "reason": "Cookie/session export is never sent to a model."
  },
  {
    "name": "post_api_antidetect_profiles_key_cookies_import",
    "method": "POST",
    "path": "/api/antidetect/profiles/{key}/cookies/import",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Load session data into the profile.",
    "reason": "Cookie/session import is not exposed."
  },
  {
    "name": "post_api_antidetect_profiles_key_network",
    "method": "POST",
    "path": "/api/antidetect/profiles/{key}/network",
    "workspace": "Browser",
    "risk": "block",
    "desc": "Edit the stored profile network configuration.",
    "reason": "Proxy/network binding changes remain in owner UI."
  },
  {
    "name": "get_seo",
    "method": "GET",
    "path": "/seo",
    "workspace": "SEO",
    "risk": "block",
    "desc": "Serve the full SEO workspace.",
    "reason": "Static workspace page or asset; not a model API operation."
  },
  {
    "name": "get_api_seo_logs",
    "method": "GET",
    "path": "/api/seo/logs",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Read the latest 100 SEO events.",
    "projection": "logs"
  },
  {
    "name": "get_api_seo_state",
    "method": "GET",
    "path": "/api/seo/state",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Read draft summaries, topics, models and publishing status.",
    "projection": "seo"
  },
  {
    "name": "get_api_seo_research",
    "method": "GET",
    "path": "/api/seo/research",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Read up to 500 saved results for a keyword."
  },
  {
    "name": "post_api_seo_research",
    "method": "POST",
    "path": "/api/seo/research",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Run keyword research.",
    "vpn": true
  },
  {
    "name": "post_api_seo_drafts",
    "method": "POST",
    "path": "/api/seo/drafts",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Create a draft."
  },
  {
    "name": "get_api_seo_drafts_key",
    "method": "GET",
    "path": "/api/seo/drafts/{key}",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Retrieve the stored article."
  },
  {
    "name": "put_api_seo_drafts_key",
    "method": "PUT",
    "path": "/api/seo/drafts/{key}",
    "workspace": "SEO",
    "risk": "local",
    "desc": "Save revised article fields."
  },
  {
    "name": "get_api_seo_drafts_key_export_kind",
    "method": "GET",
    "path": "/api/seo/drafts/{key}/export/{kind}",
    "workspace": "SEO",
    "risk": "block",
    "desc": "Download the draft as HTML or Markdown.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "post_api_seo_drafts_key_publish_platform",
    "method": "POST",
    "path": "/api/seo/drafts/{key}/publish/{platform}",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Submit a draft to the chosen publication adapter.",
    "vpn": true
  },
  {
    "name": "post_api_seo_notify_kind",
    "method": "POST",
    "path": "/api/seo/notify/{kind}",
    "workspace": "SEO",
    "risk": "approval",
    "desc": "Request an immediate discovery notification.",
    "vpn": true
  },
  {
    "name": "post_api_seo_confirmation",
    "method": "POST",
    "path": "/api/seo/confirmation",
    "workspace": "SEO",
    "risk": "block",
    "desc": "Inspect mailbox confirmation links or attempt verification.",
    "reason": "Mailbox authentication remains in verified owner UI."
  },
  {
    "name": "post_api_seo_intel",
    "method": "POST",
    "path": "/api/seo/intel",
    "workspace": "SEO",
    "risk": "network",
    "desc": "Run the selected search intelligence report.",
    "vpn": true
  },
  {
    "name": "get_api_seo_intel_ranks",
    "method": "GET",
    "path": "/api/seo/intel/ranks",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Read saved rank trackers and observations."
  },
  {
    "name": "delete_api_seo_intel_ranks_key",
    "method": "DELETE",
    "path": "/api/seo/intel/ranks/{key}",
    "workspace": "SEO",
    "risk": "local",
    "desc": "Pause tracking and clear VPN confirmation. History remains."
  },
  {
    "name": "post_api_seo_intel_optimizer",
    "method": "POST",
    "path": "/api/seo/intel/optimizer",
    "workspace": "SEO",
    "risk": "read",
    "desc": "Analyze text and term coverage."
  },
  {
    "name": "get_api_video_files",
    "method": "GET",
    "path": "/api/video/files",
    "workspace": "Video",
    "risk": "read",
    "desc": "List local source and audio choices.",
    "projection": "media_files"
  },
  {
    "name": "post_api_video_compose",
    "method": "POST",
    "path": "/api/video/compose",
    "workspace": "Video",
    "risk": "approval",
    "desc": "Validate and enqueue timeline work."
  },
  {
    "name": "get_videos_key_captions",
    "method": "GET",
    "path": "/videos/{key}/captions",
    "workspace": "Video",
    "risk": "block",
    "desc": "Retrieve a video's subtitle file.",
    "reason": "Binary or file transfer remains under existing approved file tools."
  },
  {
    "name": "get_market_answers_js",
    "method": "GET",
    "path": "/market-answers.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_public_rank_js",
    "method": "GET",
    "path": "/public-rank.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_archive_index_js",
    "method": "GET",
    "path": "/archive-index.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_lab_js",
    "method": "GET",
    "path": "/lab.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_workbench_js",
    "method": "GET",
    "path": "/workbench.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_open_graph_js",
    "method": "GET",
    "path": "/open-graph.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_provider_index_js",
    "method": "GET",
    "path": "/provider-index.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_evidence_charts_js",
    "method": "GET",
    "path": "/evidence-charts.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_private_audit_js",
    "method": "GET",
    "path": "/private-audit.js",
    "workspace": "Suite",
    "risk": "block",
    "desc": "Static UI asset",
    "reason": "Static UI route."
  },
  {
    "name": "get_api_private_audit",
    "method": "GET",
    "path": "/api/private-audit",
    "workspace": "Audit",
    "risk": "block",
    "desc": "Private authenticated browser audit",
    "reason": "Private authenticated browser capture stays under existing local owner controls."
  },
  {
    "name": "post_api_private_audit_start",
    "method": "POST",
    "path": "/api/private-audit/start",
    "workspace": "Audit",
    "risk": "block",
    "desc": "Private authenticated browser audit",
    "reason": "Private authenticated browser capture stays under existing local owner controls."
  },
  {
    "name": "post_api_private_audit_control",
    "method": "POST",
    "path": "/api/private-audit/control",
    "workspace": "Audit",
    "risk": "block",
    "desc": "Private authenticated browser audit",
    "reason": "Private authenticated browser capture stays under existing local owner controls."
  },
  {
    "name": "get_api_audit_key_rendering",
    "method": "GET",
    "path": "/api/audit/{key}/rendering",
    "workspace": "Audit",
    "risk": "read",
    "desc": "Saved public rendering evidence"
  },
  {
    "name": "post_api_intelligence_inspections_import",
    "method": "POST",
    "path": "/api/intelligence/inspections/import",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Import trusted original Google inspection export",
    "raw": [
      "inspections"
    ],
    "projection": "counts"
  },
  {
    "name": "post_api_intelligence_provider_index_search",
    "method": "POST",
    "path": "/api/intelligence/provider_index/search",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Search saved provider index observations",
    "raw": [
      "domain",
      "provider",
      "text",
      "offset"
    ]
  },
  {
    "name": "post_api_intelligence_provider_index_import",
    "method": "POST",
    "path": "/api/intelligence/provider_index/import",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Import genuine provider dataset CSV",
    "raw": [
      "provider",
      "dataset",
      "domain",
      "country",
      "device",
      "language",
      "public_scan",
      "observed",
      "text",
      "confirmed"
    ]
  },
  {
    "name": "post_api_intelligence_provider_index_quote",
    "method": "POST",
    "path": "/api/intelligence/provider_index/quote",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Quote provider refresh with budget and unit limits",
    "raw": [
      "provider",
      "dataset",
      "domain",
      "country",
      "device",
      "language",
      "limit",
      "start",
      "period"
    ]
  },
  {
    "name": "post_api_intelligence_provider_index_refresh",
    "method": "POST",
    "path": "/api/intelligence/provider_index/refresh",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Refresh a quote-approved provider dataset only with current provider limits",
    "raw": [
      "provider",
      "dataset",
      "domain",
      "country",
      "device",
      "language",
      "limit",
      "start",
      "period",
      "confirmed",
      "vpn",
      "units"
    ],
    "vpn": true
  },
  {
    "name": "post_api_intelligence_public_rank_refresh",
    "method": "POST",
    "path": "/api/intelligence/public_rank/refresh",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Refresh public domain rank observations",
    "raw": [
      "vpn",
      "confirmed",
      "domains",
      "source"
    ],
    "vpn": true
  },
  {
    "name": "post_api_intelligence_public_rank_import",
    "method": "POST",
    "path": "/api/intelligence/public_rank/import",
    "workspace": "Intelligence",
    "risk": "block",
    "desc": "Import rank source file",
    "reason": "Binary/header import requires genuine local attachment."
  },
  {
    "name": "post_api_intelligence_archive_index_search",
    "method": "POST",
    "path": "/api/intelligence/archive_index/search",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Search saved archive evidence",
    "raw": [
      "domain",
      "offset"
    ]
  },
  {
    "name": "post_api_intelligence_archive_index_lookup",
    "method": "POST",
    "path": "/api/intelligence/archive_index/lookup",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Request public archive index lookup with verified VPN",
    "raw": [
      "target",
      "provider",
      "collection",
      "scope",
      "day",
      "confirmed",
      "vpn"
    ],
    "vpn": true,
    "headerVPN": true
  },
  {
    "name": "post_api_intelligence_archive_index_import",
    "method": "POST",
    "path": "/api/intelligence/archive_index/import",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Import genuine archive capture export",
    "raw": [
      "target",
      "provider",
      "collection",
      "scope",
      "day",
      "confirmed",
      "text"
    ]
  },
  {
    "name": "post_api_intelligence_lab_import",
    "method": "POST",
    "path": "/api/intelligence/lab/import",
    "workspace": "Intelligence",
    "risk": "block",
    "desc": "Import raw Lighthouse file",
    "reason": "Raw file upload remains under local file tools."
  },
  {
    "name": "post_api_intelligence_lab_analyze",
    "method": "POST",
    "path": "/api/intelligence/lab/analyze",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Analyze saved audit in performance lab",
    "raw": [
      "audit_id"
    ]
  },
  {
    "name": "post_api_intelligence_open_graph_search",
    "method": "POST",
    "path": "/api/intelligence/open_graph/search",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Search saved graph pages, quick links or prospects",
    "raw": [
      "run_id",
      "domain",
      "page",
      "query",
      "kind",
      "peers"
    ]
  },
  {
    "name": "post_api_intelligence_open_graph_start",
    "method": "POST",
    "path": "/api/intelligence/open_graph/start",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Start graph scan using saved local files",
    "raw": [
      "domain",
      "peers",
      "release",
      "confirmed"
    ]
  },
  {
    "name": "post_api_intelligence_open_graph_download",
    "method": "POST",
    "path": "/api/intelligence/open_graph/download",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Request explicit 8GB archive download",
    "raw": [
      "domain",
      "peers",
      "release",
      "confirmed",
      "vpn",
      "authorize_8gb"
    ],
    "vpn": true
  },
  {
    "name": "post_api_intelligence_open_graph_status",
    "method": "POST",
    "path": "/api/intelligence/open_graph/status",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Read graph transfer/scan status",
    "raw": []
  },
  {
    "name": "post_api_intelligence_open_graph_discard",
    "method": "POST",
    "path": "/api/intelligence/open_graph/discard",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Discard partial local transfer",
    "raw": [
      "confirmed"
    ]
  },
  {
    "name": "post_api_intelligence_open_graph_cancel",
    "method": "POST",
    "path": "/api/intelligence/open_graph/cancel",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Cancel current graph transfer/scan",
    "raw": [
      "confirmed"
    ]
  },
  {
    "name": "post_api_intelligence_market_answers_operation",
    "method": "POST",
    "path": "/api/intelligence/market_answers/{operation}",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Configure, start, free model run or import real Semrush observations",
    "raw": [
      "model",
      "locales",
      "clock",
      "enabled",
      "watch",
      "confirmed",
      "daily",
      "models",
      "text"
    ],
    "pathValues": {
      "operation": [
        "configure",
        "start",
        "free",
        "semrush"
      ]
    }
  },
  {
    "name": "post_api_intelligence_ai_search_samples",
    "method": "POST",
    "path": "/api/intelligence/ai/search-samples",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Record independently reviewed actual public AI search samples",
    "raw": [
      "confirmed",
      "rows"
    ]
  },
  {
    "name": "post_api_intelligence_model_panel_list",
    "method": "POST",
    "path": "/api/intelligence/model_panel/list",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "List installed local model panel options",
    "raw": []
  },
  {
    "name": "post_api_intelligence_model_panel_configure",
    "method": "POST",
    "path": "/api/intelligence/model_panel/configure",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Configure installed local panel models",
    "raw": [
      "models",
      "locales",
      "enabled",
      "clock"
    ]
  },
  {
    "name": "post_api_intelligence_model_panel_start",
    "method": "POST",
    "path": "/api/intelligence/model_panel/start",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Start or pause a bounded local model panel",
    "raw": [
      "confirmed",
      "pause"
    ]
  },
  {
    "name": "post_api_intelligence_inbox_configure",
    "method": "POST",
    "path": "/api/intelligence/inbox/configure",
    "workspace": "Intelligence",
    "risk": "approval",
    "desc": "Configure monitored inbox folder and notification setting",
    "raw": [
      "folder",
      "notify"
    ],
    "projection": "counts"
  },
  {
    "name": "post_api_intelligence_inbox_read",
    "method": "POST",
    "path": "/api/intelligence/inbox/read",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Mark saved inbox record opened (does not send mail)",
    "raw": [
      "id"
    ],
    "projection": "counts"
  },
  {
    "name": "post_api_intelligence_portfolio_watch_search",
    "method": "POST",
    "path": "/api/intelligence/portfolio_watch/search",
    "workspace": "Intelligence",
    "risk": "read",
    "desc": "Search saved portfolio observations",
    "raw": [
      "query",
      "kind",
      "page"
    ]
  },
  {
    "name": "post_api_intelligence_portfolio_watch_configure",
    "method": "POST",
    "path": "/api/intelligence/portfolio_watch/configure",
    "workspace": "Intelligence",
    "risk": "local",
    "desc": "Enable local portfolio observation or capture",
    "raw": [
      "enabled",
      "capture"
    ]
  },
  {
    "name": "get_api_settings_wordpress_callback",
    "method": "GET",
    "path": "/api/settings/wordpress/callback",
    "workspace": "Settings",
    "risk": "block",
    "desc": "WordPress OAuth provider callback",
    "reason": "Authentication callback, never a model action."
  }
]);
