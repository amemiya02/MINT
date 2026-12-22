//! Native Streamable HTTP transport for a task's explicitly selected MCP endpoint.
use crate::model::{require_document_window, service_client, service_url};
use crate::writing_requests::until_stopped;
use reqwest::{header, Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;
use tauri::ipc::Channel;

const MAX_BODY: usize = 1024 * 1024;
/// A tool may search or compute for a while before it answers.
const SILENCE: Duration = Duration::from_secs(2 * 60);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct McpRequest {
    endpoint: String,
    method: McpMethod,
    body: Option<Value>,
    response_id: Option<u32>,
    session: Option<String>,
    version: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum McpMethod {
    Post,
    Delete,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpResponse {
    body: String,
    content_type: Option<String>,
    session: Option<String>,
}

#[tauri::command]
pub(crate) async fn send_mcp_request(
    window: tauri::WebviewWindow,
    request: McpRequest,
    request_id: Option<String>,
    on_started: Channel<()>,
) -> Result<McpResponse, &'static str> {
    require_document_window(&window).map_err(|_| "denied")?;
    let url = service_url(&request.endpoint).map_err(|_| "invalidAddress")?;
    if url.query().is_some() {
        return Err("invalidAddress");
    }
    let started = || {
        let _ = on_started.send(());
    };
    until_stopped(&window, request_id, started, send(url, request)).await
}

async fn send(url: Url, request: McpRequest) -> Result<McpResponse, &'static str> {
    let client = service_client(&url, SILENCE)
        .retry(reqwest::retry::never())
        .build()
        .map_err(|_| "mcpFailed")?;
    let method = match request.method {
        McpMethod::Post => Method::POST,
        McpMethod::Delete => Method::DELETE,
    };
    let mut outbound = client
        .request(method, url)
        .header(header::ACCEPT, "application/json, text/event-stream");
    if let Some(session) = request.session {
        outbound = outbound.header("mcp-session-id", session);
    }
    if let Some(version) = request.version {
        outbound = outbound.header("mcp-protocol-version", version);
    }
    if let Some(body) = request.body {
        let bytes = serde_json::to_vec(&body).map_err(|_| "mcpFailed")?;
        if bytes.len() > MAX_BODY {
            return Err("mcpFailed");
        }
        outbound = outbound
            .header(header::CONTENT_TYPE, "application/json")
            .body(bytes);
    }
    let mut response = outbound.send().await.map_err(|_| "mcpFailed")?;
    if !response.status().is_success() {
        return Err("mcpFailed");
    }
    let get_header = |name| {
        response
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    };
    let content_type = get_header("content-type");
    let session = get_header("mcp-session-id");
    let mut body = Vec::new();
    if let Some(id) = request.response_id {
        let streaming = content_type.as_deref().is_some_and(|value| {
            value
                .split(';')
                .next()
                .unwrap_or_default()
                .trim()
                .eq_ignore_ascii_case("text/event-stream")
        });
        let mut lines = 0;
        let mut event = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "mcpFailed")? {
            if body.len() + chunk.len() > MAX_BODY {
                return Err("mcpFailed");
            }
            body.extend_from_slice(&chunk);
            if streaming && keep_response_event(&mut body, &mut lines, &mut event, id) {
                break;
            }
        }
    }
    Ok(McpResponse {
        body: String::from_utf8(body).map_err(|_| "mcpFailed")?,
        content_type,
        session,
    })
}

// POST event streams may remain open. Stop reading after the matching JSON-RPC response,
// and drop progress messages, other unsolicited ones and heartbeats, however many there
// are. Returns whether `body` is that response.
fn keep_response_event(
    body: &mut Vec<u8>,
    scanned: &mut usize,
    event: &mut Vec<u8>,
    id: u32,
) -> bool {
    while let Some(newline) = body[*scanned..].iter().position(|byte| *byte == b'\n') {
        let line = &body[*scanned..*scanned + newline];
        *scanned += newline + 1;
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if line.is_empty() {
            if !event.is_empty()
                && serde_json::from_slice::<Value>(event).is_ok_and(|value| {
                    value["jsonrpc"] == "2.0" && value["id"].as_u64() == Some(u64::from(id))
                })
            {
                body.truncate(*scanned);
                return true;
            }
            event.clear();
            body.drain(..*scanned);
            *scanned = 0;
        } else if let Some(data) = line.strip_prefix(b"data:") {
            event.extend_from_slice(data.strip_prefix(b" ").unwrap_or(data));
            event.push(b'\n');
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_messages_do_not_count_towards_the_response() {
        let answer = "event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":7,\"result\":{}}\r\n\r\n";
        let progress = ": still here\n\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"progress\"}\n\n";
        let (mut body, mut scanned, mut event) = (Vec::new(), 0, Vec::new());
        for byte in progress.repeat(3).bytes() {
            body.push(byte);
            assert!(!keep_response_event(&mut body, &mut scanned, &mut event, 7));
            assert!(body.len() <= progress.len());
        }
        body.extend_from_slice(answer.as_bytes());
        body.extend_from_slice(progress.as_bytes());

        assert!(keep_response_event(&mut body, &mut scanned, &mut event, 7));
        assert_eq!(String::from_utf8(body).unwrap(), answer);
    }
}
