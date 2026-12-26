mod backup;
mod commands;
mod crypto;
mod html_export;
mod keystore;
mod legacy_import;
mod merge;
mod models;
mod sync;
mod updater;
mod url_check;

use commands::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_biometric::init())
        .setup(|app| {
            let state = AppState::new(app.handle())?;
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_status,
            commands::get_current_vault,
            commands::create_vault,
            commands::unlock_vault,
            commands::unlock_with_biometric,
            commands::set_biometric_enabled,
            commands::set_biometric_auto_prompt,
            commands::lock_vault,
            commands::save_vault,
            commands::change_master_password,
            commands::update_settings,
            commands::clear_github_token,
            commands::clear_webdav_password,
            commands::test_sync_connection,
            commands::connect_and_pull_vault,
            commands::sync_now,
            commands::import_legacy_file,
            commands::export_html_backup,
            commands::list_backups,
            commands::restore_backup,
            commands::check_for_updates,
            commands::install_update,
            commands::get_app_version,
            commands::open_external_url,
            commands::check_urls_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PassKeeper");
}
