use chardetng::EncodingDetector;
use encoding_rs::{Encoding, GBK, UTF_8, WINDOWS_1252};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    env, fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{MenuBuilder, MenuItem, MenuItemKind, SubmenuBuilder},
    Emitter, EventTarget, Manager, Runtime, State, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;

mod chips_directory;

#[derive(Default)]
struct AppState {
    watchers: Mutex<HashMap<String, RecommendedWatcher>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MenuShortcutBinding {
    menu_id: String,
    accelerator: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeTextFile {
    path: String,
    name: String,
    content: String,
    encoding: String,
    line_ending: String,
    #[serde(flatten)]
    version: DiskFileVersion,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CommandExecutionResult {
    command: String,
    stdout: String,
    stderr: String,
    exit_code: Option<i32>,
    succeeded: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TemporaryFileRequest {
    content: String,
    suffix: Option<String>,
    placeholder: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeDirectoryEntry {
    path: String,
    name: String,
    is_directory: bool,
    can_delete: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DirectoryEntryRemoved {
    parent_path: String,
    entry: NativeDirectoryEntry,
    source_window: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DirectoryEntryRenamed {
    parent_path: String,
    previous_path: String,
    entry: NativeDirectoryEntry,
    source_window: String,
}

#[derive(Serialize)]
struct NativeDirectoryListing {
    path: String,
    name: String,
    entries: Vec<NativeDirectoryEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WriteResult {
    path: String,
    #[serde(flatten)]
    version: DiskFileVersion,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DiskFileVersion {
    modified_millis: u64,
    disk_revision: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FileChangedPayload {
    path: String,
    disk_revision: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoverySnapshot {
    id: String,
    path: Option<String>,
    name: String,
    content: String,
    encoding: String,
    line_ending: String,
    language: String,
    #[serde(default)]
    language_source: Option<String>,
    saved_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimePluginSource {
    name: String,
    path: String,
    source: String,
    modified_millis: u64,
}

#[derive(Serialize)]
struct RuntimePluginListing {
    directory: String,
    sources: Vec<RuntimePluginSource>,
    errors: Vec<RuntimePluginIssue>,
}

#[derive(Serialize)]
struct RuntimePluginIssue {
    file: String,
    message: String,
}

fn modified_millis(path: &Path) -> Result<u64, String> {
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .ok_or_else(|| "无法读取文件修改时间".to_string())
}

fn disk_file_version(metadata: &fs::Metadata) -> Result<DiskFileVersion, String> {
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .ok_or_else(|| "无法读取文件修改时间".to_string())?;
    let disk_revision = format!("{}:{}", modified.as_nanos(), metadata.len());
    #[cfg(unix)]
    let disk_revision = {
        use std::os::unix::fs::MetadataExt;
        format!("{disk_revision}:{}:{}", metadata.dev(), metadata.ino())
    };
    Ok(DiskFileVersion {
        modified_millis: modified.as_millis() as u64,
        disk_revision,
    })
}

fn encoding_for_label(label: &str) -> Result<&'static Encoding, String> {
    match label.to_ascii_lowercase().as_str() {
        "utf-8" | "utf8" => Ok(UTF_8),
        "gb2312" | "gbk" | "gb18030" => Ok(GBK),
        "latin1" | "iso-8859-1" | "windows-1252" => Ok(WINDOWS_1252),
        _ => Err(format!("不支持的编码: {label}")),
    }
}

fn public_encoding_label(encoding: &'static Encoding) -> &'static str {
    match encoding.name() {
        "GBK" | "gb18030" => "gb2312",
        "windows-1252" => "latin1",
        _ => "utf-8",
    }
}

fn decode_bytes(bytes: &[u8], preferred: Option<&str>) -> Result<(String, String), String> {
    if let Some(label) = preferred {
        let encoding = encoding_for_label(label)?;
        let (decoded, _, had_errors) = encoding.decode(bytes);
        if had_errors {
            return Err(format!("文件包含无法按 {label} 解码的字节"));
        }
        return Ok((
            decoded.into_owned(),
            public_encoding_label(encoding).to_string(),
        ));
    }

    if let Ok(text) = std::str::from_utf8(bytes) {
        return Ok((
            text.strip_prefix('\u{feff}').unwrap_or(text).to_string(),
            "utf-8".to_string(),
        ));
    }

    let mut detector = EncodingDetector::new();
    detector.feed(bytes, true);
    let guessed = detector.guess(None, true);
    let supported = match guessed.name() {
        "GBK" | "gb18030" => GBK,
        _ => WINDOWS_1252,
    };
    let (decoded, _, _) = supported.decode(bytes);
    Ok((
        decoded.into_owned(),
        public_encoding_label(supported).to_string(),
    ))
}

fn line_ending_and_normalized(text: String) -> (String, String) {
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count();
    let line_ending = if crlf > 0 && crlf * 2 >= lf.max(1) {
        "CRLF"
    } else {
        "LF"
    };
    (
        text.replace("\r\n", "\n").replace('\r', "\n"),
        line_ending.to_string(),
    )
}

#[tauri::command]
fn read_text_file(
    path: String,
    preferred_encoding: Option<String>,
) -> Result<NativeTextFile, String> {
    let file_path = PathBuf::from(&path);
    let mut file = fs::File::open(&file_path).map_err(|error| format!("读取文件失败: {error}"))?;
    let metadata = file
        .metadata()
        .map_err(|error| format!("读取文件属性失败: {error}"))?;
    let version = disk_file_version(&metadata)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)
        .map_err(|error| format!("读取文件失败: {error}"))?;
    let (decoded, encoding) = decode_bytes(&bytes, preferred_encoding.as_deref())?;
    let (content, line_ending) = line_ending_and_normalized(decoded);
    let name = file_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("未命名")
        .to_string();
    Ok(NativeTextFile {
        path,
        name,
        content,
        encoding,
        line_ending,
        version,
    })
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).is_file()
}

fn executable_path() -> Result<std::ffi::OsString, String> {
    let mut executable_paths = env::var_os("PATH")
        .map(|value| env::split_paths(&value).collect::<Vec<_>>())
        .unwrap_or_default();
    for path in [
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/usr/local/go/bin"),
        PathBuf::from("/usr/bin"),
        PathBuf::from("/bin"),
    ] {
        if !executable_paths.contains(&path) {
            executable_paths.push(path);
        }
    }
    if let Some(home) = env::var_os("HOME") {
        for path in [
            PathBuf::from(&home).join(".local/bin"),
            PathBuf::from(home).join("go/bin"),
        ] {
            if !executable_paths.contains(&path) {
                executable_paths.push(path);
            }
        }
    }
    env::join_paths(executable_paths).map_err(|error| format!("无法构造运行环境 PATH: {error}"))
}

fn execute_command_process(
    program: String,
    mut arguments: Vec<String>,
    working_directory: Option<String>,
    temporary_file: Option<TemporaryFileRequest>,
) -> Result<CommandExecutionResult, String> {
    if program.trim().is_empty() {
        return Err("执行程序不能为空".to_string());
    }
    let working_directory = match working_directory {
        Some(path) => PathBuf::from(path),
        None => env::current_dir().map_err(|error| format!("无法读取当前目录: {error}"))?,
    };
    if !working_directory.is_dir() {
        return Err("命令工作目录不存在".to_string());
    }
    let mut temporary_file_handle = None;
    if let Some(request) = temporary_file {
        let suffix = request.suffix.unwrap_or_default();
        if suffix.len() > 20
            || suffix
                .chars()
                .any(|character| !(character.is_ascii_alphanumeric() || ".-_".contains(character)))
        {
            return Err("临时文件扩展名无效".to_string());
        }
        let placeholder = request
            .placeholder
            .unwrap_or_else(|| "{tempFile}".to_string());
        if placeholder.is_empty()
            || !arguments
                .iter()
                .any(|argument| argument.contains(&placeholder))
        {
            return Err("命令参数中缺少临时文件占位符".to_string());
        }
        let mut file = tempfile::Builder::new()
            .prefix("chips-run-")
            .suffix(&suffix)
            .tempfile()
            .map_err(|error| format!("无法创建临时文件: {error}"))?;
        file.write_all(request.content.as_bytes())
            .and_then(|_| file.flush())
            .map_err(|error| format!("无法写入临时文件: {error}"))?;
        let path = file.path().to_string_lossy().into_owned();
        arguments = arguments
            .into_iter()
            .map(|argument| argument.replace(&placeholder, &path))
            .collect();
        temporary_file_handle = Some(file);
    }
    let output = Command::new(&program)
        .args(&arguments)
        .current_dir(&working_directory)
        .env("PATH", executable_path()?)
        .output()
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                format!("找不到命令: {program}")
            } else {
                format!("无法启动 {program}: {error}")
            }
        })?;
    drop(temporary_file_handle);
    let display_command = std::iter::once(program.to_string())
        .chain(arguments.iter().map(|argument| format!("{argument:?}")))
        .collect::<Vec<_>>()
        .join(" ");
    Ok(CommandExecutionResult {
        command: display_command,
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        exit_code: output.status.code(),
        succeeded: output.status.success(),
    })
}

#[tauri::command]
async fn execute_command(
    program: String,
    arguments: Vec<String>,
    working_directory: Option<String>,
    temporary_file: Option<TemporaryFileRequest>,
) -> Result<CommandExecutionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        execute_command_process(program, arguments, working_directory, temporary_file)
    })
    .await
    .map_err(|error| format!("命令任务失败: {error}"))?
}

#[tauri::command]
fn read_directory(path: String) -> Result<NativeDirectoryListing, String> {
    let directory = PathBuf::from(&path);
    if !directory.is_dir() {
        return Err("所选路径不是目录".to_string());
    }

    let mut entries = fs::read_dir(&directory)
        .map_err(|error| format!("读取目录失败: {error}"))?
        .map(|result| {
            let entry = result.map_err(|error| format!("读取目录项失败: {error}"))?;
            let file_type = entry
                .file_type()
                .map_err(|error| format!("读取目录项类型失败: {error}"))?;
            let path = entry.path();
            Ok(NativeDirectoryEntry {
                path: path.to_string_lossy().into_owned(),
                name: entry.file_name().to_string_lossy().into_owned(),
                is_directory: file_type.is_dir(),
                can_delete: path.to_str().is_some(),
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    entries.sort_by(|left, right| {
        right
            .is_directory
            .cmp(&left.is_directory)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
            .then_with(|| left.name.cmp(&right.name))
    });

    let name = directory
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| path.clone());
    Ok(NativeDirectoryListing {
        path,
        name,
        entries,
    })
}

fn validate_entry_name(name: &str) -> Result<(), String> {
    let mut components = Path::new(name).components();
    if !matches!(components.next(), Some(Component::Normal(part)) if part == name)
        || components.next().is_some()
        || name.contains('\0')
        || (cfg!(windows) && name.contains(':'))
    {
        return Err("请输入单个文件或目录名称".to_string());
    }
    Ok(())
}

fn validate_new_entry_name(name: &str) -> Result<(), String> {
    validate_entry_name(name)?;
    if name.trim().is_empty() || (cfg!(windows) && name.ends_with([' ', '.'])) {
        return Err("文件或目录名称无效".to_string());
    }
    Ok(())
}

fn workspace_child_path(root: &str, parent: &str, name: &str) -> Result<PathBuf, String> {
    validate_entry_name(name)?;
    let root = Path::new(root);
    let parent = Path::new(parent);
    if !root.is_absolute() || !parent.is_absolute() {
        return Err("工作目录路径无效".to_string());
    }
    let root = root
        .canonicalize()
        .map_err(|error| format!("无法访问工作目录: {error}"))?;
    let parent = parent
        .canonicalize()
        .map_err(|error| format!("无法访问目标目录: {error}"))?;
    if !parent.starts_with(&root) {
        return Err("目标必须位于已打开的目录内".to_string());
    }
    Ok(parent.join(name))
}

#[tauri::command]
fn create_directory_entry(
    root: String,
    parent: String,
    name: String,
    is_directory: bool,
) -> Result<NativeDirectoryEntry, String> {
    validate_new_entry_name(&name)?;
    let target = workspace_child_path(&root, &parent, &name)?;
    let result = if is_directory {
        fs::create_dir(target)
    } else {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .map(drop)
    };
    result.map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            format!("已存在同名文件或目录 “{name}”")
        } else {
            format!("新建失败: {error}")
        }
    })?;
    Ok(NativeDirectoryEntry {
        path: Path::new(&parent)
            .join(&name)
            .to_string_lossy()
            .into_owned(),
        name,
        is_directory,
        can_delete: true,
    })
}

#[cfg(target_os = "macos")]
fn remove_workspace_entry(target: &Path, is_directory: bool) -> Result<(), String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};

    let path = target.to_str().ok_or_else(|| "目标路径无效".to_string())?;
    objc2::rc::autoreleasepool(|_| {
        let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(path), is_directory);
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|error| format!("无法移到废纸篓: {}", error.localizedDescription()))
    })
}

#[cfg(not(target_os = "macos"))]
fn remove_workspace_entry(target: &Path, is_directory: bool) -> Result<(), String> {
    #[cfg(windows)]
    use std::os::windows::fs::FileTypeExt;

    #[cfg(windows)]
    if !is_directory
        && fs::symlink_metadata(target).is_ok_and(|metadata| metadata.file_type().is_symlink_dir())
    {
        return fs::remove_dir(target).map_err(|error| format!("删除失败: {error}"));
    }
    let result = if is_directory {
        fs::remove_dir_all(target)
    } else {
        fs::remove_file(target)
    };
    result.map_err(|error| format!("删除失败: {error}"))
}

#[tauri::command]
fn delete_directory_entry(
    window: WebviewWindow,
    root: String,
    parent: String,
    name: String,
    is_directory: bool,
) -> Result<(), String> {
    let target = workspace_child_path(&root, &parent, &name)?;
    let metadata =
        fs::symlink_metadata(&target).map_err(|error| format!("无法访问目标: {error}"))?;
    if metadata.is_dir() != is_directory {
        return Err("目标类型已变更，请重新打开目录后再试".to_string());
    }
    remove_workspace_entry(&target, is_directory)?;
    let entry = NativeDirectoryEntry {
        path: Path::new(&parent)
            .join(&name)
            .to_string_lossy()
            .into_owned(),
        name,
        is_directory,
        can_delete: true,
    };
    let _ = window.emit(
        "directory-entry-removed",
        DirectoryEntryRemoved {
            parent_path: parent,
            entry,
            source_window: window.label().to_string(),
        },
    );
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn rename_without_replacing(source: &Path, destination: &Path) -> std::io::Result<()> {
    use rustix::fs::{renameat_with, RenameFlags, CWD};

    renameat_with(CWD, source, CWD, destination, RenameFlags::NOREPLACE).map_err(Into::into)
}

#[cfg(windows)]
fn rename_without_replacing(source: &Path, destination: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;

    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let destination: Vec<u16> = destination
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    if unsafe { MoveFileExW(source.as_ptr(), destination.as_ptr(), 0) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
fn rename_without_replacing(_source: &Path, _destination: &Path) -> std::io::Result<()> {
    Err(std::io::Error::from(std::io::ErrorKind::Unsupported))
}

fn rename_workspace_entry(
    root: &str,
    parent: Option<&str>,
    name: &str,
    new_name: &str,
    is_directory: bool,
) -> Result<(String, String, NativeDirectoryEntry), String> {
    validate_new_entry_name(new_name)?;
    let rename_root = parent.is_none();
    let (parent, previous_path, source) = if let Some(parent) = parent {
        (
            Path::new(parent),
            Path::new(parent).join(name),
            workspace_child_path(root, parent, name)?,
        )
    } else {
        let root = Path::new(root);
        if !is_directory
            || !root.is_absolute()
            || root.file_name().and_then(|part| part.to_str()) != Some(name)
        {
            return Err("所选根目录无法重命名".to_string());
        }
        let parent = root
            .parent()
            .ok_or_else(|| "所选根目录无法重命名".to_string())?;
        let canonical_parent = parent
            .canonicalize()
            .map_err(|error| format!("无法访问上一级目录: {error}"))?;
        (parent, root.to_path_buf(), canonical_parent.join(name))
    };
    let metadata = if rename_root {
        fs::metadata(&source)
    } else {
        fs::symlink_metadata(&source)
    }
    .map_err(|error| format!("无法访问目标: {error}"))?;
    if metadata.is_dir() != is_directory {
        return Err("目标类型已变更，请重新打开目录后再试".to_string());
    }
    if name != new_name {
        rename_without_replacing(&source, &source.with_file_name(new_name)).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                format!("已存在同名文件或目录 “{new_name}”")
            } else {
                format!("重命名失败: {error}")
            }
        })?;
    }
    Ok((
        parent.to_string_lossy().into_owned(),
        previous_path.to_string_lossy().into_owned(),
        NativeDirectoryEntry {
            path: parent.join(new_name).to_string_lossy().into_owned(),
            name: new_name.to_string(),
            is_directory,
            can_delete: true,
        },
    ))
}

#[tauri::command]
fn rename_directory_entry(
    window: WebviewWindow,
    root: String,
    parent: Option<String>,
    name: String,
    new_name: String,
    is_directory: bool,
) -> Result<DirectoryEntryRenamed, String> {
    let (parent_path, previous_path, entry) =
        rename_workspace_entry(&root, parent.as_deref(), &name, &new_name, is_directory)?;
    let change = DirectoryEntryRenamed {
        parent_path,
        previous_path,
        entry,
        source_window: window.label().to_string(),
    };
    if name != new_name {
        let _ = window.emit("directory-entry-renamed", change.clone());
    }
    Ok(change)
}

#[tauri::command]
fn write_text_file(
    path: String,
    content: String,
    encoding: String,
    line_ending: String,
    only_if_exists: Option<bool>,
) -> Result<Option<WriteResult>, String> {
    let target = PathBuf::from(&path);
    let parent = target.parent().ok_or_else(|| "保存路径无效".to_string())?;
    if only_if_exists == Some(true) {
        match fs::metadata(&target) {
            Ok(_) => (),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(format!("无法访问目标文件: {error}")),
        }
    } else {
        fs::create_dir_all(parent).map_err(|error| format!("无法创建目标目录: {error}"))?;
    }
    let normalized = content.replace("\r\n", "\n").replace('\r', "\n");
    let output = if line_ending == "CRLF" {
        normalized.replace('\n', "\r\n")
    } else {
        normalized
    };
    let codec = encoding_for_label(&encoding)?;
    let (encoded, _, had_errors) = codec.encode(&output);
    if had_errors {
        return Err(format!("文档含有无法用 {encoding} 表示的字符"));
    }

    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("无法创建临时文件: {error}"))?;
    temporary
        .write_all(&encoded)
        .map_err(|error| format!("写入失败: {error}"))?;
    temporary
        .as_file_mut()
        .sync_all()
        .map_err(|error| format!("同步失败: {error}"))?;
    let saved_file = temporary
        .persist(&target)
        .map_err(|error| format!("替换目标文件失败: {}", error.error))?;
    let metadata = saved_file
        .metadata()
        .map_err(|error| format!("读取文件属性失败: {error}"))?;

    Ok(Some(WriteResult {
        path,
        version: disk_file_version(&metadata)?,
    }))
}

#[tauri::command]
fn watch_file(
    window: WebviewWindow,
    path: String,
    previous_path: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let key = format!("{}::{path}", window.label());
    let mut watchers = state
        .watchers
        .lock()
        .map_err(|_| "文件监听器状态不可用".to_string())?;
    if let Some(previous_path) = previous_path {
        watchers.remove(&format!("{}::{previous_path}", window.label()));
        watchers.remove(&key);
    } else if watchers.contains_key(&key) {
        return Ok(());
    }

    let watched_path = PathBuf::from(&path);
    let watched_payload = path.clone();
    let watched_parent = watched_path
        .parent()
        .ok_or_else(|| "监听路径无效".to_string())?
        .to_path_buf();
    let event_window = window.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if let Ok(event) = result {
            let targets_file = event
                .paths
                .iter()
                .any(|event_path| event_path == &watched_path);
            if targets_file
                && matches!(
                    event.kind,
                    EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
                )
            {
                let disk_revision = fs::metadata(&watched_path)
                    .ok()
                    .and_then(|metadata| disk_file_version(&metadata).ok())
                    .map(|version| version.disk_revision);
                let _ = event_window.emit(
                    "external-file-change",
                    FileChangedPayload {
                        path: watched_payload.clone(),
                        disk_revision,
                    },
                );
            }
        }
    })
    .map_err(|error| format!("无法创建文件监听器: {error}"))?;
    watcher
        .watch(&watched_parent, RecursiveMode::NonRecursive)
        .map_err(|error| format!("无法监听文件: {error}"))?;
    watchers.insert(key, watcher);
    Ok(())
}

static WINDOW_COUNTER: AtomicU64 = AtomicU64::new(1);

#[tauri::command]
fn new_window(app: tauri::AppHandle) -> Result<(), String> {
    let sequence = WINDOW_COUNTER.fetch_add(1, Ordering::Relaxed);
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let mut window_config = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or_else(|| "缺少初始窗口配置".to_string())?;
    window_config.label = format!("editor-{timestamp}-{sequence}");

    WebviewWindowBuilder::from_config(&app, &window_config)
        .map_err(|error| format!("读取窗口配置失败: {error}"))?
        .build()
        .map_err(|error| format!("创建窗口失败: {error}"))?;
    Ok(())
}

fn recovery_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法获取应用数据目录: {error}"))?
        .join("recovery");
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建恢复目录: {error}"))?;
    Ok(directory)
}

fn runtime_plugin_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法获取应用数据目录: {error}"))?
        .join("plugins");
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建插件目录: {error}"))?;

    let declaration = directory.join("chips-plugin.d.ts");
    let declaration_source = include_str!("../../examples/plugins/chips-plugin.d.ts");
    if fs::read_to_string(&declaration).ok().as_deref() != Some(declaration_source) {
        fs::write(&declaration, declaration_source)
            .map_err(|error| format!("无法更新插件类型声明: {error}"))?;
    }

    let example_directory = directory.join("selection-tools.disabled");
    let example = example_directory.join("index.ts");
    if !example.exists() {
        fs::create_dir_all(&example_directory)
            .map_err(|error| format!("无法创建插件示例目录: {error}"))?;
        fs::write(
            &example,
            include_str!("../../examples/plugins/selection-tools/index.ts"),
        )
        .map_err(|error| format!("无法创建插件示例: {error}"))?;
    }

    let comparison_directory = directory.join("document-compare");
    let disabled_comparison_directory = directory.join("document-compare.disabled");
    let comparison = comparison_directory.join("index.ts");
    let disabled_comparison = disabled_comparison_directory.join("index.ts");
    if !comparison.exists() && !disabled_comparison.exists() {
        fs::create_dir_all(&comparison_directory)
            .map_err(|error| format!("无法创建文档比较插件目录: {error}"))?;
        fs::write(
            &comparison,
            include_str!("../../examples/plugins/document-compare/index.ts"),
        )
        .map_err(|error| format!("无法创建文档比较插件: {error}"))?;
    }

    let formatter_directory = directory.join("document-format");
    let disabled_formatter_directory = directory.join("document-format.disabled");
    let formatter = formatter_directory.join("index.ts");
    let disabled_formatter = disabled_formatter_directory.join("index.ts");
    if !formatter.exists() && !disabled_formatter.exists() {
        fs::create_dir_all(&formatter_directory)
            .map_err(|error| format!("无法创建文档格式化插件目录: {error}"))?;
        fs::write(
            &formatter,
            include_str!("../../examples/plugins/document-format/index.ts"),
        )
        .map_err(|error| format!("无法创建文档格式化插件: {error}"))?;
    }

    let runner_directory = directory.join("file-runner");
    let disabled_runner_directory = directory.join("file-runner.disabled");
    let runner = runner_directory.join("index.ts");
    let disabled_runner = disabled_runner_directory.join("index.ts");
    let runner_source = include_str!("../../examples/plugins/file-runner/index.ts");
    if !runner.exists() && !disabled_runner.exists() {
        fs::create_dir_all(&runner_directory)
            .map_err(|error| format!("无法创建文件运行插件目录: {error}"))?;
        fs::write(&runner, runner_source)
            .map_err(|error| format!("无法创建文件运行插件: {error}"))?;
    } else if runner.exists() {
        let current = fs::read_to_string(&runner)
            .map_err(|error| format!("无法读取文件运行插件: {error}"))?;
        let previous_view_api = current.contains("context.runDocument(")
            || current.contains("context.openDocumentView(");
        let missing_unnamed_support =
            current.contains("context.executeCommand(") && !current.contains("temporaryFile");
        if previous_view_api || missing_unnamed_support {
            let backup = runner_directory.join(if previous_view_api {
                "index.before-open-view-api.ts"
            } else {
                "index.before-unnamed-runner.ts"
            });
            if !backup.exists() {
                fs::write(&backup, &current)
                    .map_err(|error| format!("无法备份旧文件运行插件: {error}"))?;
            }
            fs::write(&runner, runner_source)
                .map_err(|error| format!("无法更新文件运行插件: {error}"))?;
        }
    }
    Ok(directory)
}

fn is_runtime_plugin(path: &Path) -> bool {
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if file_name.ends_with(".d.ts") {
        return false;
    }
    matches!(
        path.extension().and_then(|extension| extension.to_str()),
        Some("ts" | "js" | "mjs")
    )
}

fn disabled_runtime_plugin_extension(path: &Path) -> Option<&'static str> {
    let file_name = path.file_name().and_then(|value| value.to_str())?;
    if file_name.ends_with(".ts.disabled") {
        Some("ts")
    } else if file_name.ends_with(".js.disabled") {
        Some("js")
    } else if file_name.ends_with(".mjs.disabled") {
        Some("mjs")
    } else {
        None
    }
}

fn runtime_plugin_entry(directory: &Path) -> Option<PathBuf> {
    ["index.ts", "index.js", "index.mjs"]
        .iter()
        .map(|name| directory.join(name))
        .find(|path| path.is_file())
}

fn plugin_directory_name(name: &str) -> String {
    let mut result = String::new();
    let mut pending_separator = false;
    for character in name.trim().chars() {
        if character.is_alphanumeric() {
            if pending_separator && !result.is_empty() {
                result.push('-');
            }
            result.extend(character.to_lowercase());
            pending_separator = false;
        } else if !result.is_empty() {
            pending_separator = true;
        }
    }
    if result.is_empty() {
        "plugin".to_string()
    } else {
        result
    }
}

fn unique_plugin_directory(root: &Path, preferred_name: &str) -> PathBuf {
    let mut sequence = 1;
    loop {
        let name = if sequence == 1 {
            preferred_name.to_string()
        } else {
            format!("{preferred_name}-{sequence}")
        };
        let candidate = root.join(name);
        if !candidate.exists() {
            return candidate;
        }
        sequence += 1;
    }
}

fn unique_disabled_plugin_directory(root: &Path, preferred_name: &str) -> PathBuf {
    let mut sequence = 1;
    loop {
        let name = if sequence == 1 {
            format!("{preferred_name}.disabled")
        } else {
            format!("{preferred_name}-{sequence}.disabled")
        };
        let candidate = root.join(name);
        if !candidate.exists() {
            return candidate;
        }
        sequence += 1;
    }
}

fn migrate_legacy_runtime_plugins(directory: &Path) -> Result<(), String> {
    let mut legacy_files = fs::read_dir(directory)
        .map_err(|error| format!("无法读取插件目录: {error}"))?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_file()
                && (is_runtime_plugin(path) || disabled_runtime_plugin_extension(path).is_some())
        })
        .collect::<Vec<_>>();
    legacy_files.sort();

    for source in legacy_files {
        let disabled_extension = disabled_runtime_plugin_extension(&source);
        let stem = if disabled_extension.is_some() {
            source
                .file_name()
                .and_then(|value| value.to_str())
                .and_then(|value| value.strip_suffix(".disabled"))
                .and_then(|value| Path::new(value).file_stem())
                .and_then(|value| value.to_str())
                .unwrap_or("plugin")
        } else {
            source
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("plugin")
        };
        let preferred_name = plugin_directory_name(stem);
        let plugin_directory = if disabled_extension.is_some() {
            unique_disabled_plugin_directory(directory, &preferred_name)
        } else {
            unique_plugin_directory(directory, &preferred_name)
        };
        fs::create_dir(&plugin_directory)
            .map_err(|error| format!("无法迁移插件 {}: {error}", source.display()))?;
        let extension = disabled_extension.unwrap_or_else(|| {
            source
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or("ts")
        });
        let target = plugin_directory.join(format!("index.{extension}"));
        if let Err(rename_error) = fs::rename(&source, &target) {
            if let Err(copy_error) = fs::copy(&source, &target) {
                let _ = fs::remove_dir(&plugin_directory);
                return Err(format!(
                    "无法迁移插件 {}: {rename_error}; {copy_error}",
                    source.display()
                ));
            }
            if let Err(error) = fs::remove_file(&source) {
                let _ = fs::remove_file(&target);
                let _ = fs::remove_dir(&plugin_directory);
                return Err(format!("无法移除旧插件 {}: {error}", source.display()));
            }
        }
    }
    Ok(())
}

fn collect_runtime_plugin_sources(
    directory: &Path,
) -> Result<(Vec<RuntimePluginSource>, Vec<RuntimePluginIssue>), String> {
    let mut plugin_directories = fs::read_dir(directory)
        .map_err(|error| format!("无法读取插件目录: {error}"))?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            let name = path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("");
            path.is_dir() && !name.starts_with('.') && !name.ends_with(".disabled")
        })
        .collect::<Vec<_>>();
    plugin_directories.sort();

    let mut sources = Vec::new();
    let mut errors = Vec::new();
    for plugin_directory in plugin_directories {
        let directory_name = plugin_directory
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("plugin")
            .to_string();
        let Some(path) = runtime_plugin_entry(&plugin_directory) else {
            errors.push(RuntimePluginIssue {
                file: directory_name,
                message: "缺少入口文件 index.ts、index.js 或 index.mjs".to_string(),
            });
            continue;
        };
        let entry_name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("index.ts");
        match fs::read_to_string(&path) {
            Ok(source) => match modified_millis(&path) {
                Ok(modified_millis) => sources.push(RuntimePluginSource {
                    name: format!("{directory_name}/{entry_name}"),
                    path: path.to_string_lossy().into_owned(),
                    source,
                    modified_millis,
                }),
                Err(message) => errors.push(RuntimePluginIssue {
                    file: directory_name,
                    message,
                }),
            },
            Err(error) => errors.push(RuntimePluginIssue {
                file: directory_name,
                message: format!("无法读取入口文件: {error}"),
            }),
        }
    }
    Ok((sources, errors))
}

fn create_runtime_plugin_files(directory: &Path, name: &str) -> Result<PathBuf, String> {
    let display_name = name.trim();
    if display_name.is_empty() {
        return Err("请输入插件名称".to_string());
    }
    if display_name.chars().count() > 80 {
        return Err("插件名称不能超过 80 个字符".to_string());
    }

    let preferred_name = plugin_directory_name(display_name);
    let plugin_directory = unique_plugin_directory(directory, &preferred_name);
    fs::create_dir(&plugin_directory).map_err(|error| format!("无法创建插件目录: {error}"))?;
    let directory_name = plugin_directory
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or(&preferred_name);
    let plugin_id = format!("local.{}", directory_name.replace('-', "."));
    let serialized_name = serde_json::to_string(display_name)
        .map_err(|error| format!("无法生成插件名称: {error}"))?;
    let serialized_id =
        serde_json::to_string(&plugin_id).map_err(|error| format!("无法生成插件 ID: {error}"))?;
    let source = format!(
        "import {{ definePlugin }} from \"@chips/plugin\";\n\nexport default definePlugin({{\n  id: {serialized_id},\n  name: {serialized_name},\n  commands: [{{\n    id: \"hello\",\n    label: \"显示插件通知\",\n    run(context) {{\n      context.notify({serialized_name} + \" 已运行\");\n    }},\n  }}],\n}});\n"
    );
    let entry = plugin_directory.join("index.ts");
    if let Err(error) = fs::write(&entry, source) {
        let _ = fs::remove_dir_all(&plugin_directory);
        return Err(format!("无法创建插件入口文件: {error}"));
    }
    Ok(entry)
}

#[tauri::command]
fn list_runtime_plugins(app: tauri::AppHandle) -> Result<RuntimePluginListing, String> {
    let directory = runtime_plugin_dir(&app)?;
    migrate_legacy_runtime_plugins(&directory)?;
    let (sources, errors) = collect_runtime_plugin_sources(&directory)?;

    Ok(RuntimePluginListing {
        directory: directory.to_string_lossy().into_owned(),
        sources,
        errors,
    })
}

#[tauri::command]
fn create_runtime_plugin(app: tauri::AppHandle, name: String) -> Result<NativeTextFile, String> {
    let directory = runtime_plugin_dir(&app)?;
    let entry = create_runtime_plugin_files(&directory, &name)?;
    read_text_file(
        entry.to_string_lossy().into_owned(),
        Some("utf-8".to_string()),
    )
}

#[tauri::command]
fn reveal_runtime_plugin_directory(app: tauri::AppHandle) -> Result<(), String> {
    let declaration = runtime_plugin_dir(&app)?.join("chips-plugin.d.ts");
    app.opener()
        .reveal_item_in_dir(declaration)
        .map_err(|error| format!("无法在文件管理器中打开插件目录: {error}"))
}

#[tauri::command]
fn set_menu_shortcuts(
    app: tauri::AppHandle,
    bindings: Vec<MenuShortcutBinding>,
) -> Result<(), String> {
    let menu = app.menu().ok_or("应用菜单尚未初始化")?;
    for binding in &bindings {
        let item = find_menu_item(
            menu.items().map_err(|error| error.to_string())?,
            &binding.menu_id,
        )?
        .ok_or_else(|| format!("找不到菜单项 {}", binding.menu_id))?;
        item.set_accelerator(None::<&str>)
            .map_err(|error| format!("无法清除菜单快捷键 {}: {error}", binding.menu_id))?;
    }
    for binding in bindings {
        let item = find_menu_item(
            menu.items().map_err(|error| error.to_string())?,
            &binding.menu_id,
        )?
        .ok_or_else(|| format!("找不到菜单项 {}", binding.menu_id))?;
        item.set_accelerator(binding.accelerator.as_deref())
            .map_err(|error| format!("无法更新菜单快捷键 {}: {error}", binding.menu_id))?;
    }
    Ok(())
}

fn find_menu_item<R: Runtime>(
    items: Vec<MenuItemKind<R>>,
    menu_id: &str,
) -> Result<Option<MenuItem<R>>, String> {
    for item in items {
        if item.id().0 == menu_id {
            return Ok(item.as_menuitem().cloned());
        }
        if let Some(submenu) = item.as_submenu() {
            let children = submenu.items().map_err(|error| error.to_string())?;
            if let Some(found) = find_menu_item(children, menu_id)? {
                return Ok(Some(found));
            }
        }
    }
    Ok(None)
}

#[tauri::command]
fn watch_runtime_plugins(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let directory = runtime_plugin_dir(&app)?;
    let key = format!("{}::runtime-plugins", window.label());
    let mut watchers = state
        .watchers
        .lock()
        .map_err(|_| "插件监听器状态不可用".to_string())?;
    if watchers.contains_key(&key) {
        return Ok(());
    }

    let event_window = window.clone();
    let watched_directory = directory.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if let Ok(event) = result {
            let has_plugin_change = event
                .paths
                .iter()
                .any(|path| path.starts_with(&watched_directory));
            if has_plugin_change
                && matches!(
                    event.kind,
                    EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
                )
            {
                let _ = event_window.emit("runtime-plugins-changed", ());
            }
        }
    })
    .map_err(|error| format!("无法创建插件监听器: {error}"))?;
    watcher
        .watch(&directory, RecursiveMode::Recursive)
        .map_err(|error| format!("无法监听插件目录: {error}"))?;
    watchers.insert(key, watcher);
    Ok(())
}

fn safe_snapshot_name(id: &str) -> String {
    let safe: String = id
        .chars()
        .filter(|character| {
            character.is_ascii_alphanumeric() || *character == '-' || *character == '_'
        })
        .collect();
    format!("{}.json", if safe.is_empty() { "snapshot" } else { &safe })
}

fn workspace_session_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法获取应用数据目录: {error}"))?
        .join("sessions");
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建会话目录: {error}"))?;
    Ok(directory)
}

#[tauri::command]
fn save_workspace_session(
    app: tauri::AppHandle,
    window: WebviewWindow,
    session: serde_json::Value,
) -> Result<(), String> {
    let target = workspace_session_dir(&app)?.join(safe_snapshot_name(window.label()));
    let parent = target.parent().ok_or_else(|| "会话路径无效".to_string())?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("无法创建会话临时文件: {error}"))?;
    serde_json::to_writer(&mut temporary, &session)
        .map_err(|error| format!("无法序列化会话: {error}"))?;
    temporary
        .as_file_mut()
        .sync_all()
        .map_err(|error| format!("无法同步会话: {error}"))?;
    temporary
        .persist(&target)
        .map_err(|error| format!("无法保存会话: {}", error.error))?;
    Ok(())
}

#[tauri::command]
fn load_workspace_session(
    app: tauri::AppHandle,
    window: WebviewWindow,
) -> Result<Option<serde_json::Value>, String> {
    let path = workspace_session_dir(&app)?.join(safe_snapshot_name(window.label()));
    if !path.exists() {
        return Ok(None);
    }
    let file = fs::File::open(path).map_err(|error| format!("无法打开会话: {error}"))?;
    serde_json::from_reader(file)
        .map(Some)
        .map_err(|error| format!("无法读取会话: {error}"))
}

#[tauri::command]
fn save_recovery_snapshot(app: tauri::AppHandle, snapshot: RecoverySnapshot) -> Result<(), String> {
    let target = recovery_dir(&app)?.join(safe_snapshot_name(&snapshot.id));
    let parent = target.parent().ok_or_else(|| "恢复路径无效".to_string())?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("无法创建恢复临时文件: {error}"))?;
    serde_json::to_writer(&mut temporary, &snapshot)
        .map_err(|error| format!("无法序列化恢复快照: {error}"))?;
    temporary
        .as_file_mut()
        .sync_all()
        .map_err(|error| format!("无法同步恢复快照: {error}"))?;
    temporary
        .persist(&target)
        .map_err(|error| format!("无法保存恢复快照: {}", error.error))?;
    Ok(())
}

#[tauri::command]
fn list_recovery_snapshots(app: tauri::AppHandle) -> Result<Vec<RecoverySnapshot>, String> {
    let mut snapshots: Vec<RecoverySnapshot> = Vec::new();
    for entry in
        fs::read_dir(recovery_dir(&app)?).map_err(|error| format!("无法读取恢复目录: {error}"))?
    {
        let path = entry
            .map_err(|error| format!("无法读取恢复项: {error}"))?
            .path();
        if path.extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
        if let Ok(file) = fs::File::open(path) {
            if let Ok(snapshot) = serde_json::from_reader(file) {
                snapshots.push(snapshot);
            }
        }
    }
    snapshots.sort_by_key(|snapshot| std::cmp::Reverse(snapshot.saved_at));
    Ok(snapshots)
}

#[tauri::command]
fn delete_recovery_snapshot(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let path = recovery_dir(&app)?.join(safe_snapshot_name(&id));
    if path.exists() {
        fs::remove_file(path).map_err(|error| format!("无法删除恢复快照: {error}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Resized(size) = event {
                for webview in window.webviews() {
                    let _ = webview.set_size(*size);
                }
            }
        })
        .setup(|app| {
            let handle = app.handle();

            let settings =
                MenuItem::with_id(handle, "settings", "设置…", true, Some("CmdOrCtrl+,"))?;
            let app_menu = SubmenuBuilder::new(handle, "Chips")
                .about(None)
                .item(&settings)
                .separator()
                .hide_with_text("隐藏 Chips")
                .hide_others_with_text("隐藏其他")
                .show_all_with_text("显示全部")
                .separator()
                .quit_with_text("退出 Chips")
                .build()?;

            let new_file =
                MenuItem::with_id(handle, "new_file", "新建文件", true, Some("CmdOrCtrl+N"))?;
            let new_window = MenuItem::with_id(
                handle,
                "new_window",
                "新建窗口",
                true,
                Some("CmdOrCtrl+Shift+N"),
            )?;
            let open_file =
                MenuItem::with_id(handle, "open_file", "打开文件…", true, Some("CmdOrCtrl+O"))?;
            let open_directory = MenuItem::with_id(
                handle,
                "open_directory",
                "打开目录…",
                true,
                Some("CmdOrCtrl+Shift+O"),
            )?;
            let save_file =
                MenuItem::with_id(handle, "save_file", "保存", true, Some("CmdOrCtrl+S"))?;
            let save_as = MenuItem::with_id(
                handle,
                "save_as",
                "另存为…",
                true,
                Some("CmdOrCtrl+Shift+S"),
            )?;
            let close_tab =
                MenuItem::with_id(handle, "close_tab", "关闭标签页", true, Some("CmdOrCtrl+W"))?;
            let reopen_closed_tab = MenuItem::with_id(
                handle,
                "reopen_closed_tab",
                "重新打开已关闭标签页",
                true,
                Some("CmdOrCtrl+Shift+T"),
            )?;
            let file_menu = SubmenuBuilder::new(handle, "文件")
                .items(&[&new_file, &new_window])
                .separator()
                .items(&[&open_file, &open_directory])
                .separator()
                .items(&[&save_file, &save_as])
                .separator()
                .items(&[&close_tab, &reopen_closed_tab])
                .build()?;

            let undo = MenuItem::with_id(handle, "undo", "撤销", true, Some("CmdOrCtrl+Z"))?;
            let redo = MenuItem::with_id(handle, "redo", "重做", true, Some("CmdOrCtrl+Shift+Z"))?;
            let find = MenuItem::with_id(handle, "find", "查找与替换…", true, Some("CmdOrCtrl+F"))?;
            let goto_line =
                MenuItem::with_id(handle, "goto_line", "跳转到行…", true, Some("CmdOrCtrl+G"))?;
            let edit_menu = SubmenuBuilder::new(handle, "编辑")
                .items(&[&undo, &redo])
                .separator()
                .cut_with_text("剪切")
                .copy_with_text("复制")
                .paste_with_text("粘贴")
                .select_all_with_text("全选")
                .separator()
                .items(&[&find, &goto_line])
                .build()?;

            let chips_files = MenuItem::with_id(
                handle,
                "sidebar_chips",
                "Chips 文件",
                true,
                Some("CmdOrCtrl+Shift+E"),
            )?;
            let recent_files =
                MenuItem::with_id(handle, "sidebar_files", "文件侧边栏", true, None::<&str>)?;
            let outline =
                MenuItem::with_id(handle, "sidebar_outline", "文档大纲", true, None::<&str>)?;
            let recovery =
                MenuItem::with_id(handle, "sidebar_recovery", "恢复快照", true, None::<&str>)?;
            let word_wrap = MenuItem::with_id(
                handle,
                "toggle_word_wrap",
                "切换自动换行",
                true,
                Some("Alt+Z"),
            )?;
            let auto_save = MenuItem::with_id(
                handle,
                "toggle_auto_save",
                "切换自动保存",
                true,
                None::<&str>,
            )?;
            let split_up =
                MenuItem::with_id(handle, "split_up", "向上拆分编辑器", true, None::<&str>)?;
            let split_down =
                MenuItem::with_id(handle, "split_down", "向下拆分编辑器", true, None::<&str>)?;
            let split_left =
                MenuItem::with_id(handle, "split_left", "向左拆分编辑器", true, None::<&str>)?;
            let split_right = MenuItem::with_id(
                handle,
                "split_right",
                "向右拆分编辑器",
                true,
                Some("CmdOrCtrl+\\"),
            )?;
            let view_menu = SubmenuBuilder::new(handle, "视图")
                .items(&[&chips_files, &recent_files, &outline, &recovery])
                .separator()
                .items(&[&word_wrap, &auto_save])
                .separator()
                .items(&[&split_up, &split_down, &split_left, &split_right])
                .build()?;

            let format_document =
                MenuItem::with_id(handle, "format_document", "格式化文档", true, None::<&str>)?;
            let compare_document = MenuItem::with_id(
                handle,
                "compare_document",
                "与下一个标签页比较",
                true,
                None::<&str>,
            )?;
            let run_current_file = MenuItem::with_id(
                handle,
                "run_current_file",
                "运行当前文件",
                true,
                None::<&str>,
            )?;
            let plugin_commands = MenuItem::with_id(
                handle,
                "plugin_commands",
                "扩展命令…",
                true,
                Some("CmdOrCtrl+Shift+P"),
            )?;
            let create_plugin =
                MenuItem::with_id(handle, "create_plugin", "新建插件…", true, None::<&str>)?;
            let reload_plugins =
                MenuItem::with_id(handle, "reload_plugins", "重新加载插件", true, None::<&str>)?;
            let open_plugin_directory = MenuItem::with_id(
                handle,
                "open_plugin_directory",
                "打开插件目录",
                true,
                None::<&str>,
            )?;
            let extension_menu = SubmenuBuilder::new(handle, "扩展")
                .items(&[
                    &format_document,
                    &compare_document,
                    &run_current_file,
                    &plugin_commands,
                ])
                .separator()
                .items(&[&create_plugin, &reload_plugins, &open_plugin_directory])
                .build()?;

            let previous_tab = MenuItem::with_id(
                handle,
                "previous_tab",
                "切换到上一标签页",
                true,
                None::<&str>,
            )?;
            let next_tab =
                MenuItem::with_id(handle, "next_tab", "切换到下一标签页", true, None::<&str>)?;
            let window_menu = SubmenuBuilder::new(handle, "窗口")
                .items(&[&previous_tab, &next_tab])
                .separator()
                .minimize_with_text("最小化")
                .maximize_with_text("缩放")
                .fullscreen_with_text("进入全屏")
                .build()?;

            let menu = MenuBuilder::new(handle)
                .items(&[
                    &app_menu,
                    &file_menu,
                    &edit_menu,
                    &view_menu,
                    &extension_menu,
                    &window_menu,
                ])
                .build()?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| {
                let windows = app.webview_windows();
                let focused = windows
                    .values()
                    .find(|window| window.is_focused().unwrap_or(false))
                    .or_else(|| windows.values().next());
                if let Some(window) = focused {
                    let _ = app.emit_to(
                        EventTarget::webview_window(window.label()),
                        "app-menu",
                        event.id().0.as_str(),
                    );
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_text_file,
            file_exists,
            execute_command,
            read_directory,
            chips_directory::read_chips_directory,
            chips_directory::watch_chips_directory,
            chips_directory::reveal_chips_directory,
            create_directory_entry,
            delete_directory_entry,
            rename_directory_entry,
            write_text_file,
            watch_file,
            new_window,
            save_workspace_session,
            load_workspace_session,
            save_recovery_snapshot,
            list_recovery_snapshots,
            delete_recovery_snapshot,
            list_runtime_plugins,
            create_runtime_plugin,
            reveal_runtime_plugin_directory,
            watch_runtime_plugins,
            set_menu_shortcuts,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Chips");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_and_normalizes_crlf() {
        let (content, line_ending) = line_ending_and_normalized("first\r\nsecond\r\n".to_string());
        assert_eq!(content, "first\nsecond\n");
        assert_eq!(line_ending, "CRLF");
    }

    #[test]
    fn decodes_utf8_and_gbk() {
        let (utf8, utf8_label) = decode_bytes("你好 Chips".as_bytes(), None).unwrap();
        assert_eq!(utf8, "你好 Chips");
        assert_eq!(utf8_label, "utf-8");

        let (encoded, _, had_errors) = GBK.encode("中文内容");
        assert!(!had_errors);
        let (gbk, gbk_label) = decode_bytes(&encoded, Some("gb2312")).unwrap();
        assert_eq!(gbk, "中文内容");
        assert_eq!(gbk_label, "gb2312");
    }

    #[test]
    fn lists_directories_and_reads_files_with_arbitrary_extensions() {
        let temporary = tempfile::tempdir().unwrap();
        fs::create_dir(temporary.path().join("folder")).unwrap();
        let file_path = temporary.path().join("payload.unknown-format");
        fs::write(&file_path, "arbitrary extension").unwrap();

        let listing = read_directory(temporary.path().to_string_lossy().into_owned()).unwrap();
        assert_eq!(listing.entries.len(), 2);
        assert!(listing.entries[0].is_directory);
        assert_eq!(listing.entries[0].name, "folder");
        assert_eq!(listing.entries[1].name, "payload.unknown-format");

        let file = read_text_file(file_path.to_string_lossy().into_owned(), None).unwrap();
        assert_eq!(file.content, "arbitrary extension");
    }

    #[test]
    fn reports_only_existing_files() {
        let temporary = tempfile::tempdir().unwrap();
        let file_path = temporary.path().join("closed-tab.txt");
        fs::write(&file_path, "content").unwrap();
        assert!(file_exists(file_path.to_string_lossy().into_owned()));
        fs::remove_file(&file_path).unwrap();
        assert!(!file_exists(file_path.to_string_lossy().into_owned()));
        assert!(!file_exists(
            temporary.path().to_string_lossy().into_owned()
        ));
    }

    #[test]
    fn disk_revision_matches_a_newly_opened_file_and_changes_after_a_write() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().to_str().unwrap();
        let entry =
            create_directory_entry(root.into(), root.into(), "new.js".into(), false).unwrap();
        let opened = read_text_file(entry.path.clone(), None).unwrap();
        let read_revision = || {
            disk_file_version(&fs::metadata(&entry.path).unwrap())
                .unwrap()
                .disk_revision
        };
        assert_eq!(read_revision(), opened.version.disk_revision);

        fs::write(&entry.path, "external edit").unwrap();
        assert_ne!(read_revision(), opened.version.disk_revision);

        let saved = write_text_file(
            entry.path.clone(),
            "saved".into(),
            "utf-8".into(),
            "LF".into(),
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!(read_revision(), saved.version.disk_revision);
    }

    #[test]
    fn creates_workspace_entries_without_overwriting_or_leaving_the_root() {
        let temporary = tempfile::tempdir().unwrap();
        let root_path = temporary.path().join("workspace");
        fs::create_dir(&root_path).unwrap();
        let root = root_path.to_str().unwrap();
        let folder =
            create_directory_entry(root.into(), root.into(), "子目录".into(), true).unwrap();
        let file = create_directory_entry(root.into(), folder.path.clone(), ".notes".into(), false)
            .unwrap();
        assert!(fs::read(&file.path).unwrap().is_empty());
        fs::write(&file.path, "preserve me").unwrap();
        assert!(create_directory_entry(root.into(), folder.path, ".notes".into(), false).is_err());
        assert_eq!(fs::read_to_string(&file.path).unwrap(), "preserve me");
        for name in [".", "..", "../outside", "child/", "child/file", " "] {
            assert!(create_directory_entry(root.into(), root.into(), name.into(), false).is_err());
        }
        assert!(workspace_child_path(root, temporary.path().to_str().unwrap(), "outside").is_err());
        #[cfg(unix)]
        {
            let link = root_path.join("outside-link");
            std::os::unix::fs::symlink(temporary.path(), &link).unwrap();
            assert!(workspace_child_path(root, link.to_str().unwrap(), "outside").is_err());
        }
    }

    #[test]
    fn automatic_save_does_not_recreate_removed_files_or_directories() {
        let temporary = tempfile::tempdir().unwrap();
        let folder = temporary.path().join("removed");
        let file = folder.join("notes.txt");
        let result = write_text_file(
            file.to_str().unwrap().into(),
            "unsaved edits".into(),
            "utf-8".into(),
            "LF".into(),
            Some(true),
        )
        .unwrap();
        assert!(result.is_none());
        assert!(!folder.exists());
    }

    #[cfg(any(target_os = "macos", target_os = "linux", windows))]
    #[test]
    fn renames_files_and_directories_without_overwriting() {
        let temporary = tempfile::tempdir().unwrap();
        let root_path = temporary.path().join("workspace");
        let directory = root_path.join("nested");
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("first.txt"), "keep content").unwrap();
        fs::write(directory.join("existing.txt"), "do not overwrite").unwrap();
        let root = root_path.to_str().unwrap();
        let parent = directory.to_str().unwrap();
        assert!(
            rename_workspace_entry(root, Some(parent), "first.txt", "existing.txt", false).is_err()
        );
        assert!(
            rename_workspace_entry(root, Some(parent), "first.txt", "../outside.txt", false)
                .is_err()
        );
        let (_, old_path, moved) =
            rename_workspace_entry(root, Some(parent), "first.txt", "新文件.md", false).unwrap();
        assert!(!Path::new(&old_path).exists());
        assert_eq!(fs::read_to_string(&moved.path).unwrap(), "keep content");
        assert_eq!(
            fs::read_to_string(directory.join("existing.txt")).unwrap(),
            "do not overwrite"
        );

        fs::create_dir(root_path.join("occupied")).unwrap();
        assert!(rename_workspace_entry(root, Some(root), "nested", "occupied", true).is_err());
        let (_, _, moved_folder) =
            rename_workspace_entry(root, Some(root), "nested", "Nested", true).unwrap();
        assert!(Path::new(&moved_folder.path).join("新文件.md").is_file());
        let (_, _, moved_root) =
            rename_workspace_entry(root, None, "workspace", "renamed", true).unwrap();
        assert!(!root_path.exists());
        assert!(Path::new(&moved_root.path)
            .join("Nested")
            .join("新文件.md")
            .is_file());
    }

    #[test]
    fn executes_commands_without_a_shell() {
        let result = execute_command_process(
            "/usr/bin/printf".to_string(),
            vec!["COMMAND_OK".to_string()],
            None,
            None,
        )
        .unwrap();
        assert!(result.succeeded);
        assert_eq!(result.stdout, "COMMAND_OK");
        assert_eq!(result.exit_code, Some(0));
        assert!(execute_command_process("".to_string(), Vec::new(), None, None).is_err());
        let temporary = execute_command_process(
            "/bin/cat".to_string(),
            vec!["{tempFile}".to_string()],
            None,
            Some(TemporaryFileRequest {
                content: "TEMPORARY_SOURCE_OK".to_string(),
                suffix: Some(".txt".to_string()),
                placeholder: None,
            }),
        )
        .unwrap();
        assert_eq!(temporary.stdout, "TEMPORARY_SOURCE_OK");
    }

    #[test]
    fn migrates_flat_plugins_and_lists_directory_entries() {
        let temporary = tempfile::tempdir().unwrap();
        fs::write(
            temporary.path().join("chips-plugin.d.ts"),
            "declare module '@chips/plugin' {}",
        )
        .unwrap();
        fs::write(
            temporary.path().join("legacy-tool.ts"),
            "export default {};",
        )
        .unwrap();

        let modern = temporary.path().join("modern-tool");
        fs::create_dir(&modern).unwrap();
        fs::write(modern.join("index.js"), "export default {};").unwrap();

        let disabled = temporary.path().join("disabled-tool.disabled");
        fs::create_dir(&disabled).unwrap();
        fs::write(disabled.join("index.ts"), "export default {};").unwrap();
        fs::write(
            temporary.path().join("paused-tool.js.disabled"),
            "export default {};",
        )
        .unwrap();

        fs::create_dir(temporary.path().join("missing-entry")).unwrap();

        migrate_legacy_runtime_plugins(temporary.path()).unwrap();
        assert!(temporary.path().join("chips-plugin.d.ts").is_file());
        assert!(!temporary.path().join("legacy-tool.ts").exists());
        assert!(temporary.path().join("legacy-tool/index.ts").is_file());
        assert!(!temporary.path().join("paused-tool.js.disabled").exists());
        assert!(temporary
            .path()
            .join("paused-tool.disabled/index.js")
            .is_file());

        let (sources, errors) = collect_runtime_plugin_sources(temporary.path()).unwrap();
        let names = sources
            .iter()
            .map(|source| source.name.as_str())
            .collect::<Vec<_>>();
        assert_eq!(names, vec!["legacy-tool/index.ts", "modern-tool/index.js"]);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].file, "missing-entry");
    }

    #[test]
    fn creates_unique_directory_plugin_templates() {
        let temporary = tempfile::tempdir().unwrap();
        let first = create_runtime_plugin_files(temporary.path(), "我的 Plugin").unwrap();
        let second = create_runtime_plugin_files(temporary.path(), "我的 Plugin").unwrap();

        assert_eq!(first, temporary.path().join("我的-plugin/index.ts"));
        assert_eq!(second, temporary.path().join("我的-plugin-2/index.ts"));
        let source = fs::read_to_string(first).unwrap();
        assert!(source.contains("id: \"local.我的.plugin\""));
        assert!(source.contains("name: \"我的 Plugin\""));
        assert!(source.contains("context.notify(\"我的 Plugin\" + \" 已运行\")"));
    }
}
