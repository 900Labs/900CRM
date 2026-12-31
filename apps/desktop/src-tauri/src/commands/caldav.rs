//! Publish one reviewed activity to a user-provided CalDAV collection.

use chrono::{DateTime, Datelike, Utc};
use crm_core::{
    errors::CrmError,
    services::calendar::CaldavPublishCandidate,
    storage::activities::Activity,
    utils::datetime::{parse_date_only, parse_due_datetime},
};
use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    header::{CONTENT_TYPE, IF_NONE_MATCH},
    Client, Method, Request, StatusCode, Url,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{future::ready, net::SocketAddr, sync::Arc, time::Duration};
use tauri::State;
use zeroize::Zeroizing;

use super::{lock_core, mail_network};
use crate::AppState;

#[cfg(test)]
mod tests;

const DNS_TIMEOUT: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_COLLECTION_URL_BYTES: usize = 4096;
const MAX_TITLE_BYTES: usize = 8192;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CaldavError {
    NotConfirmed,
    InvalidDestination,
    InvalidCredentials,
    ActivityUnavailable,
    ReviewChanged,
    InvalidEvent,
    AuthRejected,
    CalendarRejected,
    RequestFailed,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum PublishStatus {
    Published,
    AlreadyExists,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct CaldavPublishResult {
    status: PublishStatus,
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_caldav_publish_candidates(
    state: State<'_, AppState>,
    query: Option<String>,
) -> Result<Vec<CaldavPublishCandidate>, CaldavError> {
    let core = lock_core(&state).map_err(|_| CaldavError::ActivityUnavailable)?;
    core.list_caldav_publish_candidates(query.as_deref())
        .map_err(|error| match error {
            CrmError::InvalidInput(_) => CaldavError::InvalidEvent,
            _ => CaldavError::ActivityUnavailable,
        })
}

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)] // Preserve the reviewed fields and separate credentials in IPC.
pub async fn publish_activity_to_caldav(
    state: State<'_, AppState>,
    activity_id: String,
    collection_url: String,
    username: String,
    password: String,
    expected_title: String,
    expected_due_date: String,
    confirmed: bool,
) -> Result<CaldavPublishResult, CaldavError> {
    let username = Zeroizing::new(username);
    let password = Zeroizing::new(password);
    if !confirmed {
        return Err(CaldavError::NotConfirmed);
    }
    validate_credentials(&username, &password)?;
    let collection = collection(&collection_url)?;
    let host = collection
        .domain()
        .ok_or(CaldavError::InvalidDestination)?
        .to_owned();
    let activity =
        read_reviewed_activity(&state, &activity_id, &expected_title, &expected_due_date)?;
    let key = event_key(&activity.id);
    let body = calendar_body(&activity.title, &expected_due_date, &key, Utc::now())?;
    let target = event_target(collection, &key)?;
    let addresses = tokio::time::timeout(DNS_TIMEOUT, mail_network::resolve_public(&host, 443))
        .await
        .map_err(|_| CaldavError::RequestFailed)?
        .map_err(|_| CaldavError::InvalidDestination)?;
    if addresses.is_empty() {
        return Err(CaldavError::InvalidDestination);
    }
    // Recheck the reviewed fields after resolving and release the SQLite lock before any request.
    read_reviewed_activity(&state, &activity_id, &expected_title, &expected_due_date)?;
    let client = pinned_client(host, addresses)?;
    let request = publish_request(&client, target, &username, &password, body)?;
    drop((username, password));
    let response = client
        .execute(request)
        .await
        .map_err(|_| CaldavError::RequestFailed)?;
    outcome(response.status())
}

fn read_reviewed_activity(
    state: &State<'_, AppState>,
    activity_id: &str,
    expected_title: &str,
    expected_due_date: &str,
) -> Result<Activity, CaldavError> {
    let core = lock_core(state).map_err(|_| CaldavError::ActivityUnavailable)?;
    let activity = core
        .get_activity(activity_id)
        .map_err(|_| CaldavError::ActivityUnavailable)?;
    verify_review(&activity, expected_title, expected_due_date)?;
    Ok(activity)
}

fn verify_review(
    activity: &Activity,
    expected_title: &str,
    expected_due_date: &str,
) -> Result<(), CaldavError> {
    if activity.completed || activity.deleted_at.is_some() || activity.due_date.is_none() {
        return Err(CaldavError::ActivityUnavailable);
    }
    if activity.title != expected_title || activity.due_date.as_deref() != Some(expected_due_date) {
        return Err(CaldavError::ReviewChanged);
    }
    Ok(())
}

fn collection(raw: &str) -> Result<Url, CaldavError> {
    let (scheme, address) = raw
        .split_once("://")
        .ok_or(CaldavError::InvalidDestination)?;
    let authority = address.split('/').next().unwrap_or_default();
    if !scheme.eq_ignore_ascii_case("https")
        || authority.is_empty()
        || authority.contains(['@', '%'])
        || raw.len() > MAX_COLLECTION_URL_BYTES
        || raw.contains(['\\', '?', '#'])
        || raw
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err(CaldavError::InvalidDestination);
    }
    let url = Url::parse(raw).map_err(|_| CaldavError::InvalidDestination)?;
    if url.port_or_known_default() != Some(443)
        || !url
            .domain()
            .is_some_and(mail_network::valid_public_hostname)
    {
        return Err(CaldavError::InvalidDestination);
    }
    Ok(url)
}

fn validate_credentials(username: &str, password: &str) -> Result<(), CaldavError> {
    if username.trim().is_empty()
        || username.len() > 1024
        || username.contains(':')
        || username.chars().any(char::is_control)
        || password.is_empty()
        || password.len() > 4096
        || password.chars().any(char::is_control)
    {
        return Err(CaldavError::InvalidCredentials);
    }
    Ok(())
}

struct PinnedResolver {
    host: String,
    addresses: Vec<SocketAddr>,
}

impl Resolve for PinnedResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let addrs = (name.as_str() == self.host)
            .then(|| Box::new(self.addresses.clone().into_iter()) as Addrs)
            .ok_or_else(|| "Unrecognized calendar endpoint".into());
        Box::pin(ready(addrs))
    }
}

fn pinned_client(host: String, addresses: Vec<SocketAddr>) -> Result<Client, CaldavError> {
    // Use the same provider as the desktop updater, including before its first request.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        #[allow(deprecated)] // Keep the updater's ring provider for this desktop build.
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    // Keep the hostname in the HTTPS URL for SNI and certificate verification.
    Client::builder()
        .tls_backend_rustls()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .dns_resolver(Arc::new(PinnedResolver { host, addresses }))
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|_| CaldavError::RequestFailed)
}

fn publish_request(
    client: &Client,
    target: Url,
    username: &str,
    password: &str,
    body: String,
) -> Result<Request, CaldavError> {
    client
        .request(Method::PUT, target)
        .basic_auth(username, Some(password))
        .header(IF_NONE_MATCH, "*")
        .header(CONTENT_TYPE, "text/calendar; charset=utf-8")
        .body(body)
        .build()
        .map_err(|_| CaldavError::RequestFailed)
}

fn outcome(status: StatusCode) -> Result<CaldavPublishResult, CaldavError> {
    let status = match status {
        StatusCode::CREATED => PublishStatus::Published,
        StatusCode::PRECONDITION_FAILED => PublishStatus::AlreadyExists,
        StatusCode::UNAUTHORIZED => return Err(CaldavError::AuthRejected),
        status if status.is_success() || status.is_server_error() => {
            return Err(CaldavError::RequestFailed);
        }
        _ => return Err(CaldavError::CalendarRejected),
    };
    Ok(CaldavPublishResult { status })
}

fn event_key(activity_id: &str) -> String {
    let mut digest = Sha256::new();
    digest.update(b"900CRM CalDAV event v1\0");
    digest.update(activity_id.as_bytes());
    format!("900crm-{:x}", digest.finalize())
}

fn event_target(mut collection: Url, key: &str) -> Result<Url, CaldavError> {
    collection
        .path_segments_mut()
        .map_err(|_| CaldavError::InvalidDestination)?
        .pop_if_empty()
        .push(&format!("{key}.ics"));
    Ok(collection)
}

fn calendar_body(
    title: &str,
    due_date: &str,
    key: &str,
    now: DateTime<Utc>,
) -> Result<String, CaldavError> {
    if title.trim().is_empty() || title.len() > MAX_TITLE_BYTES || !due_date.is_ascii() {
        return Err(CaldavError::InvalidEvent);
    }
    let mut escaped = String::new();
    for character in title.replace("\r\n", "\n").chars() {
        match character {
            '\\' => escaped.push_str("\\\\"),
            ',' => escaped.push_str("\\,"),
            ';' => escaped.push_str("\\;"),
            '\r' | '\n' => escaped.push_str("\\n"),
            character if character.is_control() && character != '\t' => {
                return Err(CaldavError::InvalidEvent);
            }
            character => escaped.push(character),
        }
    }

    let mut output = String::from(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//900 Labs//900CRM//EN\r\nBEGIN:VEVENT\r\n",
    );
    fold_line(&mut output, &format!("UID:{key}@900crm.invalid"));
    fold_line(
        &mut output,
        &format!("DTSTAMP:{}", now.format("%Y%m%dT%H%M%SZ")),
    );
    let due_date = due_date.trim();
    if due_date.len() == 10 {
        let date = parse_date_only(due_date).map_err(|_| CaldavError::InvalidEvent)?;
        let end = date.succ_opt().ok_or(CaldavError::InvalidEvent)?;
        if date.year() < 1 || end.year() > 9999 {
            return Err(CaldavError::InvalidEvent);
        }
        fold_line(
            &mut output,
            &format!("DTSTART;VALUE=DATE:{}", date.format("%Y%m%d")),
        );
        fold_line(
            &mut output,
            &format!("DTEND;VALUE=DATE:{}", end.format("%Y%m%d")),
        );
    } else {
        let due = parse_due_datetime(due_date).map_err(|_| CaldavError::InvalidEvent)?;
        if !(1..=9999).contains(&due.year()) {
            return Err(CaldavError::InvalidEvent);
        }
        fold_line(
            &mut output,
            &format!("DTSTART:{}", due.format("%Y%m%dT%H%M%SZ")),
        );
    }
    fold_line(&mut output, &format!("SUMMARY:{escaped}"));
    output.push_str("END:VEVENT\r\nEND:VCALENDAR\r\n");
    Ok(output)
}

fn fold_line(output: &mut String, line: &str) {
    let mut bytes = 0;
    for character in line.chars() {
        if bytes + character.len_utf8() > 75 {
            output.push_str("\r\n ");
            bytes = 1;
        }
        output.push(character);
        bytes += character.len_utf8();
    }
    output.push_str("\r\n");
}
