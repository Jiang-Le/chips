use notify::{EventKind, RecursiveMode, Watcher};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{Emitter, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use super::{read_directory, AppState, NativeDirectoryListing};

fn ensure_chips_directory(app_data: &Path) -> Result<PathBuf, String> {
    let directory = app_data.join("files");
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建 Chips 文件目录: {error}"))?;
    Ok(directory)
}

fn chips_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法获取应用数据目录: {error}"))?;
    ensure_chips_directory(&app_data)
}

#[tauri::command]
pub(crate) fn read_chips_directory(
    app: tauri::AppHandle,
) -> Result<NativeDirectoryListing, String> {
    let directory = chips_directory(&app)?;
    let mut listing = read_directory(directory.to_string_lossy().into_owned())?;
    listing.name = "默认目录".to_string();
    Ok(listing)
}

#[tauri::command]
pub(crate) fn reveal_chips_directory(app: tauri::AppHandle) -> Result<(), String> {
    app.opener()
        .open_path(chips_directory(&app)?.to_string_lossy(), None::<&str>)
        .map_err(|error| format!("无法打开 Chips 文件目录: {error}"))
}

#[tauri::command]
pub(crate) fn watch_chips_directory(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let directory = chips_directory(&app)?;
    let key = format!("{}::chips-files", window.label());
    let mut watchers = state
        .watchers
        .lock()
        .map_err(|_| "Chips 文件监听器状态不可用".to_string())?;
    if watchers.contains_key(&key) {
        return Ok(());
    }
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if let Ok(event) = result {
            if matches!(
                event.kind,
                EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
            ) {
                let _ = window.emit_to(window.label(), "chips-directory-changed", ());
            }
        }
    })
    .map_err(|error| format!("无法创建 Chips 文件监听器: {error}"))?;
    watcher
        .watch(&directory, RecursiveMode::Recursive)
        .map_err(|error| format!("无法监听 Chips 文件目录: {error}"))?;
    watchers.insert(key, watcher);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_a_dedicated_directory_and_preserves_files_on_reload() {
        let temporary = tempfile::tempdir().unwrap();
        let app_data = temporary.path().join("com.jiel.chips");
        let directory = ensure_chips_directory(&app_data).unwrap();
        assert_eq!(directory, app_data.join("files"));
        assert!(read_directory(directory.to_str().unwrap().into())
            .unwrap()
            .entries
            .is_empty());
        fs::create_dir(app_data.join("sessions")).unwrap();
        fs::create_dir(app_data.join("plugins")).unwrap();
        let root = directory.to_str().unwrap();
        let folder =
            super::super::create_directory_entry(root.into(), root.into(), "笔记".into(), true)
                .unwrap();
        let file =
            super::super::create_directory_entry(root.into(), folder.path, "note.md".into(), false)
                .unwrap();
        fs::write(&file.path, "persistent content").unwrap();

        let reloaded = ensure_chips_directory(&app_data).unwrap();
        let listing = read_directory(reloaded.to_str().unwrap().into()).unwrap();
        assert_eq!(listing.entries.len(), 1);
        assert_eq!(listing.entries[0].name, "笔记");
        assert_eq!(fs::read_to_string(file.path).unwrap(), "persistent content");
    }

    #[test]
    fn reports_a_file_blocking_the_default_directory() {
        let temporary = tempfile::tempdir().unwrap();
        fs::write(temporary.path().join("files"), "keep this file").unwrap();
        assert!(ensure_chips_directory(temporary.path()).is_err());
        assert_eq!(
            fs::read_to_string(temporary.path().join("files")).unwrap(),
            "keep this file"
        );
    }
}
