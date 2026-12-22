//! Run the installed Codex CLI with its own sign-in. The scope MINT authorizes
//! is tied to the executable and the requested Codex policy, not the payload.
use crate::writing_requests::Registration;
use crate::{app_data, app_data_dir, blocking};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::env;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, JavaScriptChannelId};
use tauri::{AppHandle, Manager, WebviewWindow};

mod process;
mod task_copy;

pub(crate) use process::stop_all;
use process::AgentProcess;

const REGISTRY: &str = "external-agents.json";
const POLICY_REVISION: &str = "codex-exec-2";
static REGISTRY_LOCK: Mutex<()> = Mutex::new(());
const MAX_INPUT: usize = 256 * 1024;
const MAX_OUTPUT: u64 = 8 * 1024 * 1024;
/// How long Codex may report nothing. It reports each step, and a step can be a slow command.
const SILENCE: Duration = Duration::from_secs(10 * 60);

const UNAVAILABLE: &str = "agentUnavailable";
const CHANGED: &str = "agentChanged";
const ACCESS_REQUIRED: &str = "agentAccessRequired";
const SANDBOX_UNAVAILABLE: &str = "agentTaskCopyUnavailable";
const FAILED: &str = "agentFailed";

/// A failure with what Codex said about it, such as a usage limit or a missing sign-in.
fn failure(reason: &str) -> String {
    let reason = reason.trim();
    if reason.is_empty() {
        return FAILED.to_owned();
    }
    let start = reason.char_indices().rev().nth(499).map_or(0, |(at, _)| at);
    format!("{FAILED}: {}", &reason[start..])
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AgentAccess {
    ReadOnly,
    TaskCopy,
    Configured,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct WritingPreference {
    topic: String,
    guidance: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WritingRequest {
    instruction: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    preferences: Option<Vec<WritingPreference>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    task_copy: Option<task_copy::Mode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    folder_documents: Option<Vec<task_copy::Document>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    folder_write_targets: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    selected_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    annotation_batch: Option<Vec<WritingAnnotation>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    task_context: Option<TaskContext>,
    #[serde(skip_serializing_if = "Option::is_none")]
    history: Option<Vec<WritingTurn>>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct WritingAnnotation {
    id: String,
    kind: String,
    excerpt: String,
    note: String,
    editable: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TaskContext {
    #[serde(skip_serializing_if = "Option::is_none")]
    current_draft: Option<NamedMaterial>,
    #[serde(skip_serializing_if = "Option::is_none")]
    materials: Option<Vec<NamedMaterial>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    folder_search: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    material_decisions: Option<Vec<MaterialDecision>>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct NamedMaterial {
    name: String,
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    range: Option<MaterialRange>,
    #[serde(skip_serializing_if = "Option::is_none")]
    format: Option<TextMaterialFormat>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", deny_unknown_fields)]
enum MaterialRange {
    Pdf {
        page: u32,
        pages: u32,
    },
    Image {
        x: u32,
        y: u32,
        width: u32,
        height: u32,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum TextMaterialFormat {
    ExtractedText,
    Caption,
    Summary,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", tag = "outcome", deny_unknown_fields)]
enum MaterialDecision {
    Allowed {
        name: String,
        purpose: String,
        material: NamedMaterial,
    },
    Skipped {
        name: String,
        purpose: String,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct WritingTurn {
    instruction: String,
    reply: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WritingReply {
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    task_copy: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ignored_changes: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_changes: Option<Vec<task_copy::Change>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    finish_reason: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum AgentEvent {
    Started,
    Text {
        text: String,
    },
    Done {
        reply: Option<WritingReply>,
        error: Option<String>,
    },
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalAgent {
    path: PathBuf,
    revision: String,
    approved: Vec<AgentAccess>,
    verified: Vec<AgentAccess>,
    preferred_access: AgentAccess,
    #[serde(default)]
    supports_task_copy: bool,
}

fn inspect(app: &AppHandle, path: &Path) -> Result<ExternalAgent, String> {
    let unavailable = || UNAVAILABLE.to_owned();
    if !path.is_absolute() {
        return Err(unavailable());
    }
    let path = fs::canonicalize(path).map_err(|_| unavailable())?;
    #[cfg(windows)]
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return Err(unavailable());
    }
    let metadata = fs::metadata(&path).map_err(|_| unavailable())?;
    if !metadata.is_file() {
        return Err(unavailable());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return Err(unavailable());
        }
    }
    let modified = metadata.modified().map_err(|_| unavailable())?;
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt;
        (
            metadata.dev(),
            metadata.ino(),
            metadata.ctime(),
            metadata.ctime_nsec(),
        )
    };
    #[cfg(not(unix))]
    let identity = metadata.created().ok();
    let mut revision = Sha256::new();
    revision.update(format!(
        "{POLICY_REVISION}\0{path:?}\0{identity:?}\0{modified:?}\0{}",
        metadata.len()
    ));
    // Consent follows the configuration Codex can use for this task's scratch workdir.
    // Hash the files rather than retaining their contents (which can include secrets).
    let home = env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| app.path().home_dir().ok().map(|home| home.join(".codex")))
        .filter(|path| path.is_absolute())
        .ok_or_else(unavailable)?;
    let mut config_roots = vec![home];
    #[cfg(unix)]
    config_roots.push(PathBuf::from("/etc/codex"));
    #[cfg(windows)]
    if let Some(program_data) = env::var_os("PROGRAMDATA") {
        config_roots.push(PathBuf::from(program_data).join("OpenAI/Codex"));
    }
    let data = app_data_dir(app).map_err(|_| unavailable())?;
    for directory in [&data, &env::temp_dir()] {
        config_roots.extend(
            directory
                .ancestors()
                .map(|ancestor| ancestor.join(".codex")),
        );
    }
    for path in ["ai", "ai/tasks", "ai/temporary-tasks", "ai/agent-runs"] {
        config_roots.push(data.join(path).join(".codex"));
    }
    config_roots.sort();
    config_roots.dedup();
    revision.update(format!("{:?}", cli_paths(app)));
    for root in config_roots {
        revision.update(format!("\0{root:?}"));
        for name in [
            "config.toml",
            "requirements.toml",
            "managed_config.toml",
            "hooks.json",
        ] {
            let config = root.join(name);
            revision.update(name);
            match File::open(config) {
                Ok(file) => {
                    if !file.metadata().map_err(|_| unavailable())?.is_file() {
                        return Err(unavailable());
                    }
                    let mut hash = Sha256::new();
                    let limit = 4 * 1024 * 1024;
                    let bytes = std::io::copy(&mut file.take(limit + 1), &mut hash)
                        .map_err(|_| unavailable())?;
                    if bytes > limit {
                        return Err(unavailable());
                    }
                    revision.update(hash.finalize());
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => return Err(unavailable()),
            }
        }
    }
    let revision = format!("{:x}", revision.finalize());
    Ok(ExternalAgent {
        path,
        revision,
        approved: Vec::new(),
        verified: Vec::new(),
        preferred_access: AgentAccess::ReadOnly,
        supports_task_copy: task_copy::SUPPORTED,
    })
}

fn registry(app: &AppHandle) -> Result<Vec<ExternalAgent>, String> {
    app_data_dir(app)
        .and_then(|data| app_data::read(&data.join("ai"), REGISTRY))
        .map_err(|_| FAILED.to_owned())?
        .map_or(Ok(Vec::new()), |text| {
            serde_json::from_str(&text).map_err(|_| FAILED.to_owned())
        })
}

fn update_registry(
    app: &AppHandle,
    update: impl FnOnce(&mut Vec<ExternalAgent>) -> Result<(), String>,
) -> Result<(), String> {
    let _lock = crate::lock(&REGISTRY_LOCK);
    let mut records = registry(app)?;
    update(&mut records)?;
    let json = serde_json::to_string_pretty(&records).map_err(|_| FAILED.to_owned())?;
    app_data_dir(app)
        .and_then(|data| app_data::write(&data.join("ai"), REGISTRY, &json))
        .map_err(|_| FAILED.to_owned())
}

fn restore(mut agent: ExternalAgent, records: Vec<ExternalAgent>) -> ExternalAgent {
    if let Some(stored) = records
        .into_iter()
        .find(|stored| stored.path == agent.path && stored.revision == agent.revision)
    {
        agent.approved = stored.approved;
        agent.verified = stored.verified;
        agent.preferred_access = stored.preferred_access;
    }
    agent
}

fn same_revision(agent: &ExternalAgent, revision: &str) -> Result<(), String> {
    if agent.revision != revision {
        return Err(CHANGED.to_owned());
    }
    Ok(())
}

fn cli_paths(app: &AppHandle) -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = env::var_os("PATH")
        .map(|value| {
            env::split_paths(&value)
                .filter(|path| path.is_absolute())
                .collect()
        })
        .unwrap_or_default();
    #[cfg(unix)]
    paths.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]);
    if let Ok(home) = app.path().home_dir() {
        paths.extend([home.join(".local/bin"), home.join(".cargo/bin")]);
    }
    paths
}

#[tauri::command]
pub async fn discover_external_agents(app: AppHandle) -> Result<Vec<PathBuf>, String> {
    blocking(move || {
        let name = if cfg!(windows) { "codex.exe" } else { "codex" };
        let mut paths = Vec::new();
        for dir in cli_paths(&app) {
            if let Ok(agent) = inspect(&app, &dir.join(name)) {
                if !paths.contains(&agent.path) {
                    paths.push(agent.path);
                }
            }
        }
        Ok::<_, String>(paths)
    })
    .await
}

#[tauri::command]
pub async fn saved_external_agents(app: AppHandle) -> Result<Vec<ExternalAgent>, String> {
    blocking(move || {
        let saved = registry(&app)?
            .into_iter()
            .map(|stored| match inspect(&app, &stored.path) {
                Ok(current) if current.revision != stored.revision => current,
                Ok(_) => ExternalAgent {
                    supports_task_copy: task_copy::SUPPORTED,
                    ..stored
                },
                Err(_) => ExternalAgent {
                    approved: Vec::new(),
                    verified: Vec::new(),
                    ..stored
                },
            })
            .collect();
        Ok::<_, String>(saved)
    })
    .await
}

#[tauri::command]
pub async fn inspect_external_agent(
    app: AppHandle,
    path: PathBuf,
) -> Result<ExternalAgent, String> {
    blocking(move || Ok::<_, String>(restore(inspect(&app, &path)?, registry(&app)?))).await
}

#[tauri::command]
pub async fn approve_external_agent(
    app: AppHandle,
    path: PathBuf,
    revision: String,
    access: AgentAccess,
) -> Result<ExternalAgent, String> {
    blocking(move || {
        if access == AgentAccess::TaskCopy && !task_copy::SUPPORTED {
            return Err(SANDBOX_UNAVAILABLE.to_owned());
        }
        let mut current = inspect(&app, &path)?;
        same_revision(&current, &revision)?;
        update_registry(&app, |records| {
            if let Some(index) = records
                .iter()
                .position(|stored| stored.path == current.path)
            {
                current = restore(inspect(&app, &path)?, vec![records.remove(index)]);
                same_revision(&current, &revision)?;
            }
            if !current.approved.contains(&access) {
                current.approved.push(access);
            }
            current.preferred_access = access;
            // Make the last used connection the default, including after a restart.
            records.insert(0, current.clone());
            Ok(())
        })?;
        Ok(current)
    })
    .await
}

#[tauri::command]
pub async fn forget_external_agent(app: AppHandle, path: PathBuf) -> Result<(), String> {
    blocking(move || {
        update_registry(&app, |records| {
            records.retain(|stored| stored.path != path);
            Ok(())
        })
    })
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn send_external_agent(
    app: AppHandle,
    window: WebviewWindow,
    path: PathBuf,
    revision: String,
    access: AgentAccess,
    request: WritingRequest,
    task_id: Option<String>,
    request_id: Option<String>,
    on_event: Option<JavaScriptChannelId>,
) -> Result<Option<WritingReply>, String> {
    crate::model::require_document_window(&window).map_err(|_| "denied".to_owned())?;
    let on_event = on_event.map(|id| id.channel_on::<_, AgentEvent>(window.as_ref().clone()));
    let stopped = Arc::new(AtomicBool::new(false));
    let _registration = if let Some(id) = request_id {
        let event = on_event.as_ref().ok_or("invalidRequest")?;
        let cancel = Arc::clone(&stopped);
        let registration = Registration::start(&window, id, move || {
            cancel.store(true, Ordering::Relaxed);
        })?;
        event.send(AgentEvent::Started).map_err(|_| "stopped")?;
        Some(registration)
    } else {
        None
    };
    let progress = on_event.clone();
    let result = blocking(move || {
        let current = restore(inspect(&app, &path)?, registry(&app)?);
        same_revision(&current, &revision)?;
        if !current.approved.contains(&access) {
            return Err(ACCESS_REQUIRED.to_owned());
        }
        let task_copy = access == AgentAccess::TaskCopy;
        if task_copy && !task_copy::SUPPORTED {
            return Err(SANDBOX_UNAVAILABLE.to_owned());
        }
        if !task_copy && (request.task_copy.is_some() || request.folder_documents.is_some()) {
            return Err(ACCESS_REQUIRED.to_owned());
        }
        if request.folder_documents.is_some()
            && (request.task_copy.is_some()
                || request.selected_text.is_some()
                || request
                    .task_context
                    .as_ref()
                    .is_some_and(|context| context.current_draft.is_some()))
        {
            return Err(FAILED.to_owned());
        }
        if request
            .folder_write_targets
            .as_ref()
            .is_some_and(|targets| {
                request.folder_documents.is_none()
                    || targets.is_empty()
                    || targets
                        .iter()
                        .any(|path| !crate::document_edit::valid_folder_document(path))
            })
        {
            return Err(FAILED.to_owned());
        }
        let scratch = crate::writing_tasks::agent_scratch(&app, task_id.as_deref(), task_copy)
            .map_err(|_| FAILED.to_owned())?;
        let reply = run_codex(
            &current.path,
            access,
            &request,
            &scratch,
            cli_paths(&app),
            &stopped,
            progress.as_ref(),
        )?;
        // Forgetting or replacing a connection during a request must not restore its access.
        let _ = update_registry(&app, |records| {
            if let Some(index) = records.iter().position(|stored| {
                stored.path == current.path
                    && stored.revision == revision
                    && stored.approved.contains(&access)
            }) {
                let mut stored = records.remove(index);
                if reply.finish_reason.is_none()
                    && (access != AgentAccess::TaskCopy || reply.task_copy.is_some())
                    && !stored.verified.contains(&access)
                {
                    stored.verified.push(access);
                }
                stored.preferred_access = access;
                records.insert(0, stored);
            }
            Ok(())
        });
        Ok(reply)
    })
    .await;
    if let Some(events) = on_event {
        let (reply, error) = match result {
            Ok(reply) => (Some(reply), None),
            Err(error) => (None, Some(error)),
        };
        events
            .send(AgentEvent::Done { reply, error })
            .map_err(|_| "stopped".to_owned())?;
        Ok(None)
    } else {
        result.map(Some)
    }
}

/// Codex exec: https://learn.chatgpt.com/docs/non-interactive-mode
/// Arguments are fixed; task material and conversation travel through stdin. Configured
/// mode deliberately leaves the CLI's policy in place, including its tools.
fn run_codex(
    path: &Path,
    access: AgentAccess,
    request: &WritingRequest,
    scratch: &crate::writing_tasks::AgentScratch,
    paths: Vec<PathBuf>,
    stopped: &AtomicBool,
    events: Option<&Channel<AgentEvent>>,
) -> Result<WritingReply, String> {
    let failed = || FAILED.to_owned();
    let input = serde_json::to_vec(request).map_err(|_| failed())?;
    if input.len() > MAX_INPUT {
        return Err("materialCapacity".to_owned());
    }
    if request.instruction.trim().is_empty() {
        return Err(failed());
    }
    let file_access = access == AgentAccess::TaskCopy;
    let private = scratch.private_spool(file_access).map_err(|_| failed())?;
    let workspace = fs::canonicalize(scratch.path()).map_err(|_| failed())?;
    let (copy, input) = if file_access {
        let spool = fs::canonicalize(private.path()).map_err(|_| failed())?;
        task_copy::verify(codex_command(path, &paths), &workspace, &spool, stopped)?;
        if request.task_copy.is_some() || request.folder_documents.is_some() {
            let (copy, input) = task_copy::TaskCopy::stage(&workspace, request)?;
            (Some(copy), input)
        } else {
            (None, input)
        }
    } else {
        (None, input)
    };
    // Independent offsets allow live reads. Keep the spool outside the Agent task copy.
    let stdin = temporary_input(&input, private.path()).map_err(|_| failed())?;
    let output = tempfile::NamedTempFile::new_in(private.path()).map_err(|_| failed())?;
    let stdout = output.reopen().map_err(|_| failed())?;
    let mut reader = BufReader::new(output.reopen().map_err(|_| failed())?);
    let mut problems = tempfile::tempfile_in(private.path()).map_err(|_| failed())?;
    let stderr = problems.try_clone().map_err(|_| failed())?;
    let mut command = codex_command(path, &paths);
    command.args([
        "--ask-for-approval",
        "never",
        "exec",
        "--json",
        "--ephemeral",
        "--skip-git-repo-check",
    ]);
    if file_access {
        task_copy::configure(&mut command, path)?;
    } else if access == AgentAccess::ReadOnly {
        command.args([
            "--sandbox",
            "read-only",
            "--ignore-user-config",
            "--ignore-rules",
        ]);
    }
    if stopped.load(Ordering::Relaxed) {
        return Err("stopped".to_owned());
    }
    command
        .arg("-")
        .current_dir(workspace.as_path())
        .stdin(Stdio::from(stdin))
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr));
    let mut child = AgentProcess::spawn(&mut command).map_err(|_| failed())?;
    let mut heard = Instant::now();
    let mut output = AgentOutput::default();
    let result = loop {
        if stopped.load(Ordering::Relaxed) {
            break Err("stopped".to_owned());
        }
        let status = child.try_wait().map_err(|_| failed());
        match output.read(&mut reader, events) {
            Ok(true) => heard = Instant::now(),
            Ok(false) if heard.elapsed() >= SILENCE => break Err("timeout".to_owned()),
            Ok(false) => {}
            Err(error) => break Err(error),
        }
        match status {
            Err(error) => break Err(error),
            Ok(Some(status)) => {
                break if status.success() && output.completed {
                    if let Some(text) = output.text.take() {
                        Ok(text)
                    } else if copy.is_some() {
                        Ok(String::new())
                    } else {
                        Err(failed())
                    }
                } else if output.text.is_some() {
                    Err("interrupted".to_owned())
                } else {
                    Err(failure(&last_text(&mut problems)))
                };
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
        }
    };
    // Reap tools before inspecting the task copy or dropping its scratch directory.
    drop(child);
    let (task_copy, file_changes, ignored) = match copy {
        Some(copy) => copy.result()?,
        None => (None, None, false),
    };
    let (text, finish_reason) = match result {
        Ok(text) => (text, None),
        Err(error)
            if task_copy.is_some()
                || file_changes.as_ref().is_some_and(|items| !items.is_empty()) =>
        {
            (
                output.text.unwrap_or_default(),
                Some(match error.as_str() {
                    "stopped" => "stopped",
                    _ => "interrupted",
                }),
            )
        }
        Err(error) => return Err(error),
    };
    Ok(WritingReply {
        text,
        task_copy,
        file_changes,
        ignored_changes: ignored.then_some(true),
        finish_reason,
    })
}

fn codex_command(path: &Path, paths: &[PathBuf]) -> Command {
    let mut command = Command::new(path);
    if let Ok(path_env) = env::join_paths(paths) {
        command.env("PATH", path_env);
    }
    command
}

#[derive(Default)]
struct AgentOutput {
    line: Vec<u8>,
    /// How much text the messages so far hold.
    received: usize,
    text: Option<String>,
    completed: bool,
}

impl AgentOutput {
    /// Read what Codex has written since; returns whether there was anything.
    /// One event and all the messages have a limit, but not the output as a whole:
    /// most of it reports the commands Codex runs.
    fn read(
        &mut self,
        reader: &mut BufReader<File>,
        events: Option<&Channel<AgentEvent>>,
    ) -> Result<bool, String> {
        let mut heard = false;
        loop {
            let bytes = (&mut *reader)
                .take(MAX_OUTPUT + 1 - self.line.len() as u64)
                .read_until(b'\n', &mut self.line)
                .map_err(|_| FAILED.to_owned())?;
            heard |= bytes > 0;
            if self.line.len() as u64 > MAX_OUTPUT {
                return Err(FAILED.to_owned());
            }
            if bytes == 0 || self.line.last() != Some(&b'\n') {
                return Ok(heard);
            }
            if let Ok(event) = serde_json::from_slice::<Value>(&self.line) {
                match event["type"].as_str() {
                    Some("item.completed") if event["item"]["type"] == "agent_message" => {
                        if let Some(text) = event["item"]["text"]
                            .as_str()
                            .filter(|s| !s.trim().is_empty())
                        {
                            self.received += text.len();
                            if self.received as u64 > MAX_OUTPUT {
                                return Err(FAILED.to_owned());
                            }
                            if let Some(events) = events {
                                let delta = if self.text.is_some() {
                                    format!("\n\n{text}")
                                } else {
                                    text.to_owned()
                                };
                                events
                                    .send(AgentEvent::Text { text: delta })
                                    .map_err(|_| "stopped")?;
                            }
                            self.text = Some(text.to_owned());
                        }
                    }
                    Some("turn.completed") => self.completed = true,
                    Some("turn.failed") => {
                        return Err(if self.text.is_some() {
                            "interrupted".to_owned()
                        } else {
                            failure(event["error"]["message"].as_str().unwrap_or_default())
                        })
                    }
                    _ => {}
                }
            }
            self.line.clear();
        }
    }
}

/// The end of what Codex wrote to its standard error.
fn last_text(problems: &mut File) -> String {
    let mut bytes = Vec::new();
    let length = problems.seek(SeekFrom::End(0)).unwrap_or_default();
    let _ = problems
        .seek(SeekFrom::Start(length.saturating_sub(4096)))
        .and_then(|_| problems.read_to_end(&mut bytes));
    String::from_utf8_lossy(&bytes).into_owned()
}

fn temporary_input(input: &[u8], directory: &Path) -> std::io::Result<File> {
    use std::io::Write;
    let mut stdin = tempfile::tempfile_in(directory)?;
    stdin.write_all(input)?;
    stdin.rewind()?;
    Ok(stdin)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn read(output: &str) -> Result<AgentOutput, String> {
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(output.as_bytes()).unwrap();
        file.rewind().unwrap();
        let mut agent = AgentOutput::default();
        agent.read(&mut BufReader::new(file), None).map(|_| agent)
    }

    #[test]
    fn a_long_run_is_not_cut_off_for_what_its_commands_print() {
        let command = format!(
            "{{\"type\":\"item.completed\",\"item\":{{\"type\":\"command_execution\",\"aggregated_output\":\"{}\"}}}}\n",
            "x".repeat(1024 * 1024)
        );
        let message = "{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"Done\"}}\n{\"type\":\"turn.completed\"}\n";

        let agent = read(&(command.repeat(9) + message)).unwrap();

        assert_eq!(agent.text.as_deref(), Some("Done"));
        assert!(agent.completed);
    }

    #[test]
    fn a_failed_turn_says_why() {
        let output = "{\"type\":\"turn.failed\",\"error\":{\"message\":\"You have hit your usage limit.\"}}\n";

        assert_eq!(
            read(output).err().unwrap(),
            "agentFailed: You have hit your usage limit."
        );
    }
}
