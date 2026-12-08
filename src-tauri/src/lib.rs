mod commands;
// Public for the integration tests in `tests/`.
pub mod ask;
pub mod card_maker;
pub mod cards_snapshot;
pub mod db;
pub mod diff;
pub mod docs;
pub mod error;
pub mod git;
pub mod github;
pub mod instance;
pub mod main_resolver;
pub mod models;
pub mod plan_usage;
pub mod profile_maker;
pub mod profile_runner;
pub mod profile_store;
pub mod project_type;
pub mod prompt;
pub mod reviewer;
pub mod run_store;
pub mod runner;
pub mod scheduler;
pub mod secrets;
pub mod sound;
pub mod store;
pub mod stream;
mod tray;
mod updates;

use std::sync::Mutex;

use tauri::Manager;
use tauri_specta::{collect_commands, collect_events, Builder};

use commands::AppState;

/// Every command the frontend can call. Adding one here (and nowhere else)
/// is what puts it in `src/bindings.ts`.
fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        .commands(collect_commands![
            commands::list_projects,
            commands::project_summaries,
            commands::get_project,
            commands::create_project,
            commands::update_project,
            commands::open_in_terminal,
            commands::delete_project,
            commands::inspect_repo,
            commands::init_repo,
            commands::list_checkpoints,
            commands::create_checkpoint,
            commands::update_checkpoint,
            commands::delete_checkpoint,
            commands::reorder_checkpoints,
            commands::list_batches,
            commands::create_batch,
            commands::update_batch,
            commands::delete_batch,
            commands::add_to_batch,
            commands::remove_from_batch,
            commands::list_cards,
            commands::create_card,
            commands::update_card,
            commands::move_card,
            commands::delete_card,
            commands::draft_cards,
            commands::cancel_card_draft,
            commands::add_attachments,
            commands::delete_attachment,
            commands::start_card,
            commands::answer_card,
            commands::request_changes,
            commands::approve_card,
            commands::revert_card,
            commands::discard_card,
            commands::stop_run,
            commands::send_run_message,
            commands::list_runs,
            commands::list_card_runs,
            commands::list_run_events,
            commands::list_card_thread,
            commands::get_rate_limit,
            commands::get_settings,
            commands::update_settings,
            commands::locate_claude,
            commands::move_cards,
            commands::list_attention_cards,
            commands::card_diff,
            commands::main_changes,
            commands::commit_main_changes,
            commands::stash_main_changes,
            commands::discard_main_changes,
            commands::resolve_main_changes,
            commands::cancel_main_resolution,
            commands::review_card,
            commands::auto_review_card,
            commands::cancel_card_review,
            commands::card_review,
            commands::usage_records,
            commands::project_spend,
            commands::api_key_status,
            commands::set_api_key,
            commands::clear_api_key,
            commands::github_status,
            commands::github_login_start,
            commands::github_login_cancel,
            commands::github_logout,
            commands::github_repos,
            commands::github_clone,
            commands::project_remote,
            commands::publish_project,
            commands::push_project,
            commands::app_version,
            commands::update_check,
            commands::update_install,
            commands::list_run_profiles,
            commands::create_run_profile,
            commands::update_run_profile,
            commands::delete_run_profile,
            commands::run_profiles_file,
            commands::save_run_profiles_file,
            commands::load_run_profiles_file,
            commands::unlink_run_profiles_file,
            commands::start_profile_run,
            commands::start_project_profile_run,
            commands::stop_profile_run,
            commands::answer_profile_step,
            commands::choose_profile_step,
            commands::list_profile_runs,
            commands::list_project_profile_runs,
            commands::profile_run_output,
            commands::card_profile_setups,
            commands::draft_run_profile,
            commands::cancel_profile_draft,
            commands::ask_project,
            commands::cancel_question,
            commands::list_ask_conversations,
            commands::list_ask_turns,
            commands::delete_ask_conversation,
            commands::list_docs,
            commands::read_doc,
            commands::play_sound,
        ])
        .events(collect_events![
            models::RunEvent,
            models::CardChanged,
            models::RateLimitChanged,
            models::ProfileOutput,
            models::ProfileRunChanged,
            models::MainResolutionStep,
            github::GithubChanged,
            updates::UpdateProgress
        ])
}

const BINDINGS_PATH: &str = "../src/bindings.ts";

/// Regenerate `src/bindings.ts`. Also run by `cargo test --test bindings`.
pub fn export_bindings() {
    export_bindings_from(&specta_builder());
}

fn export_bindings_from(builder: &Builder<tauri::Wry>) {
    builder
        .export(
            specta_typescript::Typescript::default().header("// Generated by tauri-specta from src-tauri. Do not edit.\n"),
            BINDINGS_PATH,
        )
        .expect("failed to export TypeScript bindings");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // reqwest (the updater, the B2 sign-in in updates.rs) is built without a TLS
    // crypto provider, and panics on its first request if none is installed. The
    // updater installs ring for itself, but only when it builds its own client;
    // install it here, before anything can make a request. A release build
    // aborts on any panic, so a missing provider was a crash.
    let _ = rustls::crypto::ring::default_provider().install_default();

    let builder = specta_builder();

    // Dev builds keep the bindings fresh on every launch.
    #[cfg(debug_assertions)]
    export_bindings_from(&builder);

    let app_builder = tauri::Builder::default();

    // Only one copy runs; launching again brings the running one to the front.
    // It must be the first plugin. Release builds only: the plugin keys on the
    // app identifier, so in a dev build it would block `tauri dev` (an agent
    // testing a card) while the installed app runs, and the other way round.
    #[cfg(not(debug_assertions))]
    let app_builder = app_builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        tray::show(app);
    }));

    app_builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(builder.invoke_handler())
        .on_window_event(tray::on_close_requested)
        .setup(move |app| {
            builder.mount_events(app);

            // HITBOX_FACTORY_DATA_DIR points a run at a throwaway folder (tests,
            // demos) instead of the real app data.
            let data_dir = match std::env::var_os("HITBOX_FACTORY_DATA_DIR") {
                Some(dir) => std::path::PathBuf::from(dir),
                None => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&data_dir)?;
            // Attachment previews load through the asset protocol. Grant it the
            // data dir actually in use; the static `$APPDATA` scope in
            // tauri.conf.json misses an overridden one.
            app.asset_protocol_scope().allow_directory(&data_dir, true)?;
            let conn = db::open(&data_dir.join("factory.db"))?;
            // Another copy of the app on this folder (a dev build, say) still
            // has its agents running: leave their runs, and its queue, to it.
            let ownership = instance::Ownership::new(&data_dir)?;
            if ownership.is_owner() {
                // Runs from a previous session can't be reattached; settle them,
                // and clear away any profile run's results files left by a crash.
                run_store::sweep_orphaned_runs(&conn)?;
                run_store::sweep_orphaned_reviews(&conn)?;
                let _ = std::fs::remove_dir_all(profile_runner::results_root(&data_dir));
            } else {
                eprintln!("[hitbox-factory] another copy of the app is using {}: leaving its runs alone", data_dir.display());
            }
            app.manage(AppState { db: Mutex::new(conn), data_dir, runner: Default::default(), profiles: Default::default() });
            // Queued cards start on their own from here on, or from when the
            // other copy lets go of the folder.
            scheduler::spawn(app.handle().clone(), ownership);
            scheduler::kick();
            // Plan usage for the Usage and Agents screens, before any run reports it.
            plan_usage::spawn(app.handle().clone());
            tray::create(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Dev servers and games started from run profiles stop with the
            // app. The job object would end them too, but only once the
            // process is gone; this is the orderly way.
            if let tauri::RunEvent::Exit = event {
                profile_runner::stop_all(app);
            }
        });
}
