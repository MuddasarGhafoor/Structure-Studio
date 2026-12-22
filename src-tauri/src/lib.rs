mod commands;
mod fsops;
mod git;
mod health;
mod open_in;
mod secrets;
mod storage;
mod tree;
mod watch;

#[cfg(test)]
mod tests;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(fsops::UndoState::default())
        .manage(watch::WatchState::default())
        .invoke_handler(tauri::generate_handler![
            commands::list_projects,
            commands::default_location,
            commands::create_project,
            commands::import_project,
            commands::rename_project,
            commands::delete_project,
            commands::update_filters,
            commands::save_selections,
            commands::get_project,
            commands::watch_project,
            commands::check_health,
            commands::open_project_in,
            commands::create_entry,
            commands::delete_entry,
            commands::rename_entry,
            commands::move_entry,
            commands::undo_last,
            commands::create_structure,
            commands::read_for_apply,
            commands::restore_secrets,
            commands::apply_files,
            commands::list_templates,
            commands::template_entries,
            commands::add_template,
            commands::delete_template,
            commands::changed_files,
            commands::read_files,
            commands::save_text_file,
            commands::save_parts,
            commands::save_binary_file,
            commands::export_as_zip,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Structure Studio");
}
