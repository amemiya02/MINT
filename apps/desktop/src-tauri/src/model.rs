//! Send an OpenAI-compatible request from a document window using the system TLS
//! configuration. The renderer owns the message format and reply interpretation.
use crate::writing_requests::until_stopped;
use reqwest::header::{HeaderValue, CONTENT_TYPE};
use reqwest::{Client, ClientBuilder, StatusCode, Url};
use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::WebviewWindow;

/// A reasoning model can think for minutes before it sends anything.
const SILENCE: Duration = Duration::from_secs(5 * 60);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelRequest {
    url: String,
    api_key: Option<String>,
    body: Completion,
}

#[derive(Deserialize, Serialize)]
struct Completion {
    model: String,
    messages: Vec<Message>,
    stream: bool,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    stream_options: Option<StreamOptions>,
}

#[derive(Serialize)]
struct StreamOptions {
    include_usage: bool,
}

#[derive(Deserialize)]
pub(crate) struct ConnectedCompletion {
    messages: Vec<Message>,
    stream: bool,
}

#[derive(Deserialize, Serialize)]
struct Message {
    role: String,
    content: MessageContent,
}

#[derive(Deserialize, Serialize)]
#[serde(untagged)]
enum MessageContent {
    Text(String),
    Parts(Vec<MessagePart>),
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum MessagePart {
    Text { text: String },
    ImageUrl { image_url: ImageUrl },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ImageUrl {
    url: String,
}

fn validate_images(messages: &[Message]) -> Result<(), ModelError> {
    let mut total = 0;
    for message in messages {
        if let MessageContent::Parts(parts) = &message.content {
            if message.role != "user" || parts.is_empty() {
                return Err(ModelError::Request("invalidRequest"));
            }
            for part in parts {
                let MessagePart::ImageUrl { image_url } = part else {
                    continue;
                };
                let url = &image_url.url;
                total += url.len();
                if url.len() > 4 * 1024 * 1024
                    || total > 12 * 1024 * 1024
                    || !url.starts_with("data:image/png;base64,")
                {
                    return Err(ModelError::Request("invalidRequest"));
                }
            }
        }
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ModelEvent {
    Started,
    Headers { content_type: String },
    Data { bytes: Vec<u8> },
    Done { error: Option<ModelError> },
}

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum ModelError {
    Status(u16),
    Request(&'static str),
}

impl From<&'static str> for ModelError {
    fn from(code: &'static str) -> Self {
        Self::Request(code)
    }
}

fn network_error(error: reqwest::Error) -> ModelError {
    ModelError::Request(if error.is_timeout() {
        "timeout"
    } else {
        "network"
    })
}

/// Print windows show a document, but are not one of MINT's document windows.
pub(crate) fn is_document_window(label: &str) -> bool {
    label == "main" || label.starts_with("window-")
}

pub(crate) fn require_document_window(window: &WebviewWindow) -> Result<(), ModelError> {
    if !is_document_window(window.label()) {
        return Err(ModelError::Request("denied"));
    }
    Ok(())
}

/// Enforce the same recipient rules for trials and connected requests,
/// including HTTPS except on loopback.
pub(crate) fn service_url(address: &str) -> Result<Url, ModelError> {
    let url = Url::parse(address.trim()).map_err(|_| ModelError::Request("invalidAddress"))?;
    let host = url.host_str().unwrap_or_default();
    if !(url.scheme() == "https" || url.scheme() == "http" && is_loopback(host))
        || host.is_empty()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err(ModelError::Request("invalidAddress"));
    }
    Ok(url)
}

pub(crate) fn completion_url(address: &str) -> Result<Url, ModelError> {
    let url = service_url(address)?;
    if url.query().is_some() {
        return Err(ModelError::Request("invalidAddress"));
    }
    Ok(completion_path(url))
}

pub(crate) fn completion_path(mut url: Url) -> Url {
    let path = url.path().trim_end_matches('/');
    let path = if path.ends_with("/chat/completions") {
        path.to_owned()
    } else {
        format!("{path}/chat/completions")
    };
    url.set_path(&path);
    url
}

fn is_loopback(host: &str) -> bool {
    host == "localhost"
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

#[tauri::command]
pub(crate) async fn send_model_request(
    window: WebviewWindow,
    request: ModelRequest,
    on_event: Channel<ModelEvent>,
    request_id: Option<String>,
) -> Result<(), ModelError> {
    require_document_window(&window)?;
    let url = service_url(&request.url)?;
    if url.query().is_some() || !url.path().ends_with("/chat/completions") {
        return Err(ModelError::Request("invalidAddress"));
    }
    send_until_stopped(
        window,
        request_id,
        url,
        request.api_key,
        request.body,
        on_event,
    )
    .await
}

#[tauri::command]
pub(crate) async fn send_connected_model_request(
    window: WebviewWindow,
    connection_id: String,
    body: ConnectedCompletion,
    on_event: Channel<ModelEvent>,
    request_id: Option<String>,
) -> Result<(), ModelError> {
    let (endpoint, model, key) =
        crate::model_connections::with_connections(window.clone(), move |store| {
            store.resolve(&connection_id)
        })
        .await?;
    let body = Completion {
        model,
        messages: body.messages,
        stream: body.stream,
        stream_options: None,
    };
    send_until_stopped(window, request_id, endpoint, key, body, on_event).await
}

async fn send_until_stopped(
    window: WebviewWindow,
    request_id: Option<String>,
    url: Url,
    api_key: Option<String>,
    completion: Completion,
    on_event: Channel<ModelEvent>,
) -> Result<(), ModelError> {
    let started = || {
        // A page that is gone cannot stop the request; the window's end does.
        let _ = on_event.send(ModelEvent::Started);
    };
    let reply = send(url, api_key, completion, on_event.clone());
    let result = until_stopped(&window, request_id, started, reply).await;
    // Send failures on the same ordered channel so their preceding deltas are retained.
    on_event
        .send(ModelEvent::Done {
            error: result.err(),
        })
        .map_err(|_| ModelError::Request("network"))
}

/// A client for one of the services the author connects. Its requests have no
/// deadline, only a limit on how long the service may stay silent: a long reply
/// takes minutes to stream.
pub(crate) fn service_client(url: &Url, silence: Duration) -> ClientBuilder {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(silence);
    if url.host_str().is_some_and(is_loopback) {
        client.no_proxy()
    } else {
        client
    }
}

async fn send(
    url: Url,
    api_key: Option<String>,
    mut completion: Completion,
    on_event: Channel<ModelEvent>,
) -> Result<(), ModelError> {
    validate_images(&completion.messages)?;
    if completion.stream && url.host_str() == Some("api.openai.com") {
        completion.stream_options = Some(StreamOptions {
            include_usage: true,
        });
    }
    let body =
        serde_json::to_vec(&completion).map_err(|_| ModelError::Request("invalidRequest"))?;
    let mut post = service_client(&url, SILENCE)
        .build()
        .map_err(network_error)?
        .post(url)
        .header(CONTENT_TYPE, HeaderValue::from_static("application/json"))
        .body(body);
    if let Some(key) = api_key.filter(|key| !key.is_empty()) {
        // Bearer authorization is attached for this one request only.
        post = post.bearer_auth(key);
    }
    let mut response = post.send().await.map_err(network_error)?;
    if !response.status().is_success() {
        let status = response.status();
        if status == StatusCode::PAYLOAD_TOO_LARGE
            || status == StatusCode::BAD_REQUEST && rejects_context(&mut response).await
        {
            return Err(ModelError::Request("materialCapacity"));
        }
        return Err(ModelError::Status(status.as_u16()));
    }
    let send = |event| {
        on_event
            .send(event)
            .map_err(|_| ModelError::Request("network"))
    };
    send(ModelEvent::Headers {
        content_type: response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_owned(),
    })?;
    // The renderer limits the text of the reply; most of a stream is the JSON around it.
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        send(ModelEvent::Data {
            bytes: chunk.to_vec(),
        })?;
    }
    Ok(())
}

/// Some compatible services report context-window overflow as a structured HTTP 400.
async fn rejects_context(response: &mut reqwest::Response) -> bool {
    let mut body = Vec::new();
    while let Ok(Some(chunk)) = response.chunk().await {
        if body.len() + chunk.len() > 16 * 1024 {
            return false;
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice::<serde_json::Value>(&body)
        .ok()
        .is_some_and(|value| {
            value.pointer("/error/code").and_then(|code| code.as_str())
                == Some("context_length_exceeded")
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// A service on this computer that answers one request with `reply`.
    fn serve(reply: impl FnOnce(&mut dyn Write) + Send + 'static) -> Url {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 64 * 1024];
            let _ = stream.read(&mut request);
            reply(&mut stream);
        });
        Url::parse(&format!("http://127.0.0.1:{port}/v1/chat/completions")).unwrap()
    }

    fn completion() -> Completion {
        Completion {
            model: "test".into(),
            messages: vec![Message {
                role: "user".into(),
                content: MessageContent::Text("Hello".into()),
            }],
            stream: true,
            stream_options: None,
        }
    }

    const STREAM: &[u8] =
        b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";

    #[test]
    fn a_long_streamed_reply_arrives_whole() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        // What an OpenAI-compatible service wraps around each token.
        let event = format!(
            "data: {{\"id\":\"chatcmpl-{}\",\"object\":\"chat.completion.chunk\",\"model\":\"m\",\"choices\":[{{\"index\":0,\"delta\":{{\"content\":\"word \"}},\"logprobs\":null,\"finish_reason\":null}}]}}\n\n",
            "x".repeat(180)
        );
        let url = serve(move |out| {
            out.write_all(STREAM).unwrap();
            for _ in 0..10_000 {
                if out.write_all(event.as_bytes()).is_err() {
                    return;
                }
            }
            let _ = out.write_all(b"data: [DONE]\n\n");
        });
        let received = Arc::new(Mutex::new(0));
        let count = received.clone();
        let channel = Channel::new(move |_| {
            *count.lock().unwrap() += 1;
            Ok(())
        });

        let result = tauri::async_runtime::block_on(send(url, None, completion(), channel));

        assert!(
            result.is_ok(),
            "stopped after {} events",
            received.lock().unwrap()
        );
    }
}
