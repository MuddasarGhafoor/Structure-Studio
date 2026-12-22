mod commands;

use commands::*;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            commands::create_project,
            commands::list_projects,
            commands::rename_project,
            commands::delete_project,
            commands::import_project,
            commands::get_project_tree,
            commands::create_folder,
            commands::create_file,
            commands::delete_entry,
            commands::rename_entry,
            commands::get_ascii_tree,
            commands::get_flat_paths,
            commands::export_as_zip,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Structure Studio");
}