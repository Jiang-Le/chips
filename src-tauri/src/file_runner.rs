use std::{fs, path::Path};

const SOURCE: &str = include_str!("../../examples/plugins/file-runner/index.ts");
const LEGACY_SOURCE: &str = include_str!("../resources/file-runner-v1.ts");

fn default_legacy_runner(source: &str) -> bool {
    let normalized_lines = |value: &str| {
        value
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && *line != "contextMenu: true,")
            .map(str::to_owned)
            .collect::<Vec<_>>()
    };
    normalized_lines(source) == normalized_lines(LEGACY_SOURCE)
}

pub(crate) fn install(directory: &Path) -> Result<(), String> {
    let runner_directory = directory.join("file-runner");
    let runner = runner_directory.join("index.ts");
    if !runner.exists() {
        if directory.join("file-runner.disabled/index.ts").exists() {
            return Ok(());
        }
        fs::create_dir_all(&runner_directory)
            .map_err(|error| format!("无法创建文件运行插件目录: {error}"))?;
        fs::write(&runner, SOURCE).map_err(|error| format!("无法创建文件运行插件: {error}"))?;
        return Ok(());
    }

    let current =
        fs::read_to_string(&runner).map_err(|error| format!("无法读取文件运行插件: {error}"))?;
    let backup_name = if current.contains("context.runDocument(")
        || current.contains("context.openDocumentView(")
    {
        Some("index.before-open-view-api.ts")
    } else if current.contains("context.executeCommand(") && !current.contains("temporaryFile") {
        Some("index.before-unnamed-runner.ts")
    } else if default_legacy_runner(&current) {
        Some("index.before-shell-runner.ts")
    } else {
        None
    };

    if let Some(backup_name) = backup_name {
        let backup = runner_directory.join(backup_name);
        if !backup.exists() {
            fs::write(&backup, &current)
                .map_err(|error| format!("无法备份旧文件运行插件: {error}"))?;
        }
        fs::write(&runner, SOURCE).map_err(|error| format!("无法更新文件运行插件: {error}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrades_the_shipped_runner_with_a_backup() {
        let temporary = tempfile::tempdir().unwrap();
        let directory = temporary.path().join("file-runner");
        fs::create_dir(&directory).unwrap();
        // The installed version may predate the default context-menu setting.
        let legacy = LEGACY_SOURCE.replace("    contextMenu: true,\n", "");
        fs::write(directory.join("index.ts"), &legacy).unwrap();
        install(temporary.path()).unwrap();
        assert_eq!(
            fs::read_to_string(directory.join("index.ts")).unwrap(),
            SOURCE
        );
        assert_eq!(
            fs::read_to_string(directory.join("index.before-shell-runner.ts")).unwrap(),
            legacy
        );
        install(temporary.path()).unwrap();
        assert_eq!(
            fs::read_to_string(directory.join("index.before-shell-runner.ts")).unwrap(),
            legacy
        );
    }

    #[test]
    fn preserves_customized_and_disabled_runners() {
        let temporary = tempfile::tempdir().unwrap();
        let disabled = temporary.path().join("file-runner.disabled");
        fs::create_dir(&disabled).unwrap();
        fs::write(disabled.join("index.ts"), LEGACY_SOURCE).unwrap();
        install(temporary.path()).unwrap();
        assert!(!temporary.path().join("file-runner").exists());
        assert_eq!(
            fs::read_to_string(disabled.join("index.ts")).unwrap(),
            LEGACY_SOURCE
        );

        let directory = temporary.path().join("file-runner");
        fs::create_dir(&directory).unwrap();
        let customized = LEGACY_SOURCE.replace("name: \"文件运行\"", "name: \"自定义运行\"");
        fs::write(directory.join("index.ts"), &customized).unwrap();
        install(temporary.path()).unwrap();
        assert_eq!(
            fs::read_to_string(directory.join("index.ts")).unwrap(),
            customized
        );
    }
}
