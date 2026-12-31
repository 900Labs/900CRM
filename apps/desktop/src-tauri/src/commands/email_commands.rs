//! Tauri IPC commands for user-initiated mail operations and reachability checks.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::sync::Semaphore;
use zeroize::Zeroizing;

use crate::AppState;

#[cfg(test)]
use super::mail_network::is_disallowed_address;
use super::mail_network::{select_allowed_address, valid_public_hostname};
use super::mail_protocol::{self, DeliveryState, InboxHeader, SMTP_DELIVERY_UNCERTAIN};

const MAIL_ACTION_TIMEOUT: Duration = Duration::from_secs(15);
const MAIL_ACTION_IN_PROGRESS: &str = "A mail action is already in progress";
const MAIL_ACTION_TIMED_OUT: &str = "The mail server action timed out";
static MAIL_ACTIONS: Semaphore = Semaphore::const_new(1);

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/// Supported email protocols for connection checks.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EmailProtocol {
    Smtp,
    Imap,
}

/// Request payload for testing an email server endpoint.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmailConnectionTestRequest {
    pub protocol: EmailProtocol,
    pub host: String,
    pub port: u16,
    pub timeout_ms: Option<u64>,
}

/// Response payload for endpoint test results.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmailConnectionTestResult {
    pub protocol: EmailProtocol,
    pub host: String,
    pub port: u16,
    pub success: bool,
    pub latency_ms: u128,
    pub details: String,
    pub banner: Option<String>,
}

/// Send one confirmed plain-text message through the saved SMTP server.
#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "snake_case")]
pub async fn send_smtp_message(
    state: State<'_, AppState>,
    login: String,
    app_password: String,
    recipient: String,
    subject: String,
    body: String,
    expected_host: String,
    expected_port: u16,
    expected_from: String,
) -> Result<(), String> {
    let login = Zeroizing::new(login);
    let password = Zeroizing::new(app_password);
    let body = Zeroizing::new(body);
    if !mail_protocol::valid_credentials(&login, &password) {
        return Err("The mail login or app password is invalid".into());
    }
    if !mail_protocol::valid_mailbox(&recipient) || !mail_protocol::valid_mailbox(&expected_from) {
        return Err("The sender or recipient address is invalid".into());
    }
    if !mail_protocol::valid_message(&subject, &body) {
        return Err("The mail subject or body is invalid".into());
    }
    let _permit = MAIL_ACTIONS
        .try_acquire()
        .map_err(|_| MAIL_ACTION_IN_PROGRESS)?;
    let host = configured_mail_host(
        &state,
        &EmailProtocol::Smtp,
        &expected_host,
        expected_port,
        Some(&expected_from),
    )?;
    let authorize = || {
        configured_mail_host(
            &state,
            &EmailProtocol::Smtp,
            &expected_host,
            expected_port,
            Some(&expected_from),
        )
        .map(|_| ())
    };

    let mut delivery = DeliveryState::BeforeData;
    match tokio::time::timeout(MAIL_ACTION_TIMEOUT, async {
        let stream = mail_protocol::connect(&host, expected_port).await?;
        mail_protocol::send(
            stream,
            &login,
            &password,
            &expected_from,
            &recipient,
            &subject,
            &body,
            authorize,
            &mut delivery,
        )
        .await
    })
    .await
    {
        Ok(result) => result.map_err(str::to_owned),
        Err(_) => match delivery {
            DeliveryState::Accepted => Ok(()),
            DeliveryState::Submitting => Err(SMTP_DELIVERY_UNCERTAIN.into()),
            DeliveryState::BeforeData => Err(MAIL_ACTION_TIMED_OUT.into()),
        },
    }
}

/// Read a handful of recent Inbox headers over the saved IMAP server.
#[tauri::command(rename_all = "snake_case")]
pub async fn preview_imap_inbox(
    state: State<'_, AppState>,
    login: String,
    app_password: String,
    expected_host: String,
    expected_port: u16,
) -> Result<Vec<InboxHeader>, String> {
    let login = Zeroizing::new(login);
    let password = Zeroizing::new(app_password);
    if !mail_protocol::valid_credentials(&login, &password) {
        return Err("The mail login or app password is invalid".into());
    }
    let _permit = MAIL_ACTIONS
        .try_acquire()
        .map_err(|_| MAIL_ACTION_IN_PROGRESS)?;
    let host = configured_mail_host(
        &state,
        &EmailProtocol::Imap,
        &expected_host,
        expected_port,
        None,
    )?;
    let authorize = || {
        configured_mail_host(
            &state,
            &EmailProtocol::Imap,
            &expected_host,
            expected_port,
            None,
        )
        .map(|_| ())
    };
    tokio::time::timeout(MAIL_ACTION_TIMEOUT, async {
        let stream = mail_protocol::connect(&host, expected_port).await?;
        mail_protocol::preview(stream, &login, &password, authorize).await
    })
    .await
    .map_err(|_| MAIL_ACTION_TIMED_OUT)?
    .map_err(str::to_owned)
}

fn configured_mail_host(
    state: &State<'_, AppState>,
    protocol: &EmailProtocol,
    expected_host: &str,
    expected_port: u16,
    expected_from: Option<&str>,
) -> Result<String, &'static str> {
    let (host_key, port_key, secure_port) = match protocol {
        EmailProtocol::Smtp => ("smtp_host", "smtp_port", 465),
        EmailProtocol::Imap => ("imap_host", "imap_port", 993),
    };
    if expected_port != secure_port || !valid_public_hostname(expected_host) {
        return Err("Mail actions require a public hostname with the implicit TLS port");
    }

    const SETTINGS_UNAVAILABLE: &str = "The saved mail settings are unavailable";
    const SETTINGS_MISMATCH: &str = "The saved mail settings changed before the request";
    let core = super::lock_core(state).map_err(|_| SETTINGS_UNAVAILABLE)?;
    let setting = |key| {
        core.get_setting(key)
            .map(|record| record.map(|setting| setting.value))
            .map_err(|_| SETTINGS_UNAVAILABLE)
    };
    if !is_email_integration_enabled(setting("email_integration_enabled")?.as_deref()) {
        return Err("Email integration is disabled in Settings");
    }
    let host = setting(host_key)?.ok_or(SETTINGS_UNAVAILABLE)?;
    let saved_port = setting(port_key)?.and_then(|value| value.trim().parse::<u16>().ok());
    if host.trim() != expected_host || saved_port != Some(secure_port) {
        return Err(SETTINGS_MISMATCH);
    }
    if let Some(expected_from) = expected_from {
        let sender = setting("smtp_from")?;
        if sender.as_deref().map(str::trim) != Some(expected_from) {
            return Err(SETTINGS_MISMATCH);
        }
    }
    Ok(host.trim().to_owned())
}

// ─────────────────────────────────────────────────────────────────────────────
// Command
// ─────────────────────────────────────────────────────────────────────────────

/// Tests TCP reachability for an SMTP/IMAP endpoint.
///
/// This is intentionally a lightweight integration check:
/// - verifies DNS resolution + TCP connect
/// - attempts a best-effort protocol probe on plaintext ports
/// - does not perform credential login or full TLS negotiation
#[tauri::command(rename_all = "snake_case")]
pub async fn test_email_server_connection(
    state: State<'_, AppState>,
    request: EmailConnectionTestRequest,
) -> Result<EmailConnectionTestResult, String> {
    let integration_enabled = {
        let core = super::lock_core(&state)?;
        core.get_setting("email_integration_enabled")
            .map_err(|err| err.to_string())?
            .map(|setting| is_email_integration_enabled(Some(&setting.value)))
            .unwrap_or(false)
    };
    if !integration_enabled {
        return Err("Email integration is disabled in Settings".to_string());
    }

    let host = request.host.trim().to_string();
    if host.is_empty() {
        return Err("Host is required".to_string());
    }
    if !is_allowed_protocol_port(&request.protocol, request.port) {
        return Err(format!(
            "Port {} is not allowed for {:?}",
            request.port, request.protocol
        ));
    }

    let timeout_ms = request.timeout_ms.unwrap_or(2_500).clamp(500, 10_000);
    let protocol = request.protocol.clone();
    let host_for_task = host.clone();
    let port = request.port;

    let result = tokio::task::spawn_blocking(move || {
        let started = Instant::now();
        let addr_string = format!("{}:{}", host_for_task, port);

        let addrs: Vec<SocketAddr> = match addr_string.to_socket_addrs() {
            Ok(it) => it.collect(),
            Err(err) => {
                return EmailConnectionTestResult {
                    protocol,
                    host: host_for_task,
                    port,
                    success: false,
                    latency_ms: started.elapsed().as_millis(),
                    details: format!("DNS resolution failed: {}", err),
                    banner: None,
                };
            }
        };

        let addr = match select_allowed_address(&addrs) {
            Some(a) => a,
            None => {
                return EmailConnectionTestResult {
                    protocol,
                    host: host_for_task,
                    port,
                    success: false,
                    latency_ms: started.elapsed().as_millis(),
                    details: "Host resolves to a disallowed (private/loopback/metadata) address"
                        .to_string(),
                    banner: None,
                };
            }
        };

        let timeout = Duration::from_millis(timeout_ms);
        let mut stream = match TcpStream::connect_timeout(&addr, timeout) {
            Ok(s) => s,
            Err(err) => {
                return EmailConnectionTestResult {
                    protocol,
                    host: host_for_task,
                    port,
                    success: false,
                    latency_ms: started.elapsed().as_millis(),
                    details: format!("Connection failed: {}", err),
                    banner: None,
                };
            }
        };

        let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
        let _ = stream.set_write_timeout(Some(Duration::from_millis(700)));

        let banner = probe_banner(&mut stream, &protocol, port);
        let details = match protocol {
            EmailProtocol::Smtp => {
                if port == 465 {
                    "SMTP endpoint reachable (implicit TLS port; TCP probe only)".to_string()
                } else {
                    "SMTP endpoint reachable".to_string()
                }
            }
            EmailProtocol::Imap => {
                if port == 993 {
                    "IMAP endpoint reachable (implicit TLS port; TCP probe only)".to_string()
                } else {
                    "IMAP endpoint reachable".to_string()
                }
            }
        };

        EmailConnectionTestResult {
            protocol,
            host: host_for_task,
            port,
            success: true,
            latency_ms: started.elapsed().as_millis(),
            details,
            banner,
        }
    })
    .await
    .map_err(|err| format!("Email test task failed: {}", err))?;

    Ok(result)
}

fn is_email_integration_enabled(value: Option<&str>) -> bool {
    matches!(value, Some(value) if value.trim().eq_ignore_ascii_case("true"))
}

fn is_allowed_protocol_port(protocol: &EmailProtocol, port: u16) -> bool {
    match protocol {
        EmailProtocol::Smtp => matches!(port, 25 | 465 | 587),
        EmailProtocol::Imap => matches!(port, 143 | 993),
    }
}

fn probe_banner(stream: &mut TcpStream, protocol: &EmailProtocol, port: u16) -> Option<String> {
    if matches!(protocol, EmailProtocol::Smtp) && port != 465 {
        let _ = stream.write_all(b"EHLO 900crm.local\r\nQUIT\r\n");
    }
    if matches!(protocol, EmailProtocol::Imap) && port != 993 {
        let _ = stream.write_all(b"a1 CAPABILITY\r\na2 LOGOUT\r\n");
    }

    let mut buf = [0u8; 256];
    match stream.read(&mut buf) {
        Ok(n) if n > 0 => {
            let raw = String::from_utf8_lossy(&buf[..n]).trim().to_string();
            if raw.is_empty() {
                None
            } else {
                Some(raw.chars().take(120).collect())
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        is_allowed_protocol_port, is_disallowed_address, is_email_integration_enabled,
        select_allowed_address, EmailProtocol,
    };
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

    #[test]
    fn rejects_loopback_and_private_v4() {
        assert!(is_disallowed_address(IpAddr::V4(Ipv4Addr::LOCALHOST)));
        assert!(is_disallowed_address(IpAddr::V4(Ipv4Addr::new(
            10, 0, 0, 1
        ))));
        assert!(is_disallowed_address(IpAddr::V4(Ipv4Addr::new(
            192, 168, 1, 1
        ))));
        assert!(is_disallowed_address(IpAddr::V4(Ipv4Addr::new(
            172, 16, 0, 1
        ))));
    }

    #[test]
    fn rejects_link_local_metadata_and_cgnat() {
        assert!(is_disallowed_address(IpAddr::V4(Ipv4Addr::new(
            169, 254, 169, 254
        ))));
        assert!(is_disallowed_address(IpAddr::V4(Ipv4Addr::new(
            100, 64, 0, 1
        ))));
        assert!(is_disallowed_address(IpAddr::V4(Ipv4Addr::new(0, 1, 2, 3))));
        assert!(is_disallowed_address(IpAddr::V4(Ipv4Addr::new(
            198, 51, 100, 25
        ))));
    }

    #[test]
    fn rejects_ipv4_mapped_loopback_and_metadata() {
        assert!(is_disallowed_address(IpAddr::V6(Ipv6Addr::new(
            0, 0, 0, 0, 0, 0xffff, 0x7f00, 1
        ))));
        assert!(is_disallowed_address(IpAddr::V6(
            Ipv4Addr::new(127, 0, 0, 1).to_ipv6_mapped()
        )));
        assert!(is_disallowed_address(IpAddr::V6(
            Ipv4Addr::new(169, 254, 169, 254).to_ipv6_mapped()
        )));
        assert!(is_disallowed_address(IpAddr::V6(
            Ipv4Addr::new(10, 1, 2, 3).to_ipv6_mapped()
        )));
    }

    #[test]
    fn allows_public_v4_and_v6() {
        assert!(!is_disallowed_address(IpAddr::V4(Ipv4Addr::new(
            8, 8, 8, 8
        ))));
        assert!(!is_disallowed_address(IpAddr::V6(Ipv6Addr::new(
            0x2001, 0x4860, 0x4860, 0, 0, 0, 0, 0x8888
        ))));
    }

    #[test]
    fn rejects_ipv6_nat64_compatible_and_non_global_ranges() {
        for value in [
            "64:ff9b::c000:201",
            "::c000:201",
            "fd00::1",
            "fe80::1",
            "2001:db8::1",
        ] {
            let address = value.parse::<Ipv6Addr>().expect("valid synthetic address");
            assert!(is_disallowed_address(IpAddr::V6(address)), "{value}");
        }
    }

    #[test]
    fn email_probe_requires_explicit_settings_enablement() {
        assert!(!is_email_integration_enabled(None));
        assert!(!is_email_integration_enabled(Some("false")));
        assert!(is_email_integration_enabled(Some(" true ")));
    }

    #[test]
    fn allows_only_standard_ports_for_each_email_protocol() {
        for port in [25, 465, 587] {
            assert!(is_allowed_protocol_port(&EmailProtocol::Smtp, port));
            assert!(!is_allowed_protocol_port(&EmailProtocol::Imap, port));
        }
        for port in [143, 993] {
            assert!(is_allowed_protocol_port(&EmailProtocol::Imap, port));
            assert!(!is_allowed_protocol_port(&EmailProtocol::Smtp, port));
        }
        assert!(!is_allowed_protocol_port(&EmailProtocol::Smtp, 25_252));
        assert!(!is_allowed_protocol_port(&EmailProtocol::Imap, 0));
    }

    #[test]
    fn rejects_dns_answers_mixed_with_non_global_addresses() {
        let public = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8)), 587);
        let private = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 587);
        assert_eq!(select_allowed_address(&[public]), Some(public));
        assert_eq!(select_allowed_address(&[public, private]), None);
        assert_eq!(select_allowed_address(&[]), None);
    }
}
