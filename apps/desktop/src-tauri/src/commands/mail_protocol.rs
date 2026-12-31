//! Bounded SMTP submission and IMAP Inbox preview over verified implicit TLS.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use rustls::{pki_types::ServerName, ClientConfig, RootCertStore};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::Semaphore;
use tokio_rustls::{client::TlsStream, TlsConnector};
use zeroize::Zeroizing;

use super::mail_network::{resolve_public, valid_public_hostname};

#[path = "mail_imap.rs"]
mod imap;
#[path = "mail_smtp.rs"]
mod smtp;

pub(super) use imap::{preview, InboxHeader};
pub(super) use smtp::{send, valid_message, DeliveryState, SMTP_DELIVERY_UNCERTAIN};

type MailResult<T> = Result<T, &'static str>;

const MAX_REPLY_LINE: usize = 4 * 1024;
const MAX_REPLY_BYTES: usize = 128 * 1024;
const MAX_CONNECT_ADDRESSES: usize = 4;
const CONNECT_ATTEMPT_TIMEOUT: Duration = Duration::from_secs(2);
const INVALID_REPLY: &str = "The mail server returned an invalid response";
const CONNECTION_LOST: &str = "The mail connection was interrupted";
const TRUST_UNAVAILABLE: &str = "Mail server TLS trust is unavailable";

static TLS_CONFIG: OnceLock<Arc<ClientConfig>> = OnceLock::new();
static TLS_SETUP: Semaphore = Semaphore::const_new(1);

pub(super) async fn connect(host: &str, port: u16) -> MailResult<TlsStream<TcpStream>> {
    let server =
        ServerName::try_from(host.to_owned()).map_err(|_| "Invalid mail server hostname")?;
    let mut addresses = resolve_public(host, port).await?;
    let config = tls_config().await?;
    // Give the other address family a chance before exhausting the attempt cap.
    if let Some(alternate) = addresses
        .iter()
        .position(|address| address.is_ipv4() != addresses[0].is_ipv4())
    {
        addresses.swap(1, alternate);
    }
    for address in addresses.into_iter().take(MAX_CONNECT_ADDRESSES) {
        if let Ok(Ok(socket)) =
            tokio::time::timeout(CONNECT_ATTEMPT_TIMEOUT, TcpStream::connect(address)).await
        {
            // Once TLS starts, any failure ends the operation.
            return TlsConnector::from(config)
                .connect(server, socket)
                .await
                .map_err(|_| "Could not verify the mail server TLS connection");
        }
    }
    Err("Could not connect to the mail server")
}

async fn tls_config() -> MailResult<Arc<ClientConfig>> {
    if let Some(config) = TLS_CONFIG.get() {
        return Ok(Arc::clone(config));
    }
    let permit = TLS_SETUP.try_acquire().map_err(|_| TRUST_UNAVAILABLE)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let mut roots = RootCertStore::empty();
        let native = rustls_native_certs::load_native_certs();
        if roots.add_parsable_certificates(native.certs).0 == 0 {
            return Err(TRUST_UNAVAILABLE);
        }
        // Use the same provider as the desktop updater, without global configuration.
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        let mut config = ClientConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .map_err(|_| TRUST_UNAVAILABLE)?
            .with_root_certificates(roots)
            .with_no_client_auth();
        config.resumption = rustls::client::Resumption::disabled();
        let config = Arc::new(config);
        let _ = TLS_CONFIG.set(Arc::clone(&config));
        Ok(config)
    })
    .await
    .map_err(|_| TRUST_UNAVAILABLE)?
}

pub(super) fn valid_credentials(login: &str, password: &str) -> bool {
    login.len() <= 254
        && password.len() <= 1024
        && !login.trim().is_empty()
        && !password.trim().is_empty()
        && login
            .bytes()
            .chain(password.bytes())
            .all(|byte| !byte.is_ascii_control())
}

pub(super) fn valid_mailbox(mailbox: &str) -> bool {
    let Some((local, domain)) = mailbox.split_once('@') else {
        return false;
    };
    mailbox.len() <= 254
        && local.len() <= 64
        && local.split('.').all(|segment| {
            !segment.is_empty()
                && segment.bytes().all(|byte| {
                    byte.is_ascii_alphanumeric() || b"!#$%&'*+-/=?^_`{|}~".contains(&byte)
                })
        })
        && valid_public_hostname(domain)
}

fn plain_auth(login: &str, password: &str) -> Zeroizing<Vec<u8>> {
    let mut credentials = Zeroizing::new(Vec::with_capacity(login.len() + password.len() + 2));
    credentials.push(0);
    credentials.extend_from_slice(login.as_bytes());
    credentials.push(0);
    credentials.extend_from_slice(password.as_bytes());
    credentials
}

struct MailWire<S> {
    stream: BufReader<S>,
    remaining: usize,
}

impl<S: AsyncRead + AsyncWrite + Unpin> MailWire<S> {
    fn new(stream: S) -> Self {
        Self {
            stream: BufReader::with_capacity(MAX_REPLY_LINE, stream),
            remaining: MAX_REPLY_BYTES,
        }
    }

    async fn write(&mut self, data: &[u8]) -> MailResult<()> {
        self.stream
            .write_all(data)
            .await
            .map_err(|_| CONNECTION_LOST)?;
        self.stream.flush().await.map_err(|_| CONNECTION_LOST)
    }

    async fn write_sasl(&mut self, value: &[u8]) -> MailResult<()> {
        let mut encoded = Zeroizing::new(STANDARD.encode(value));
        encoded.push_str("\r\n");
        self.write(encoded.as_bytes()).await
    }

    async fn line(&mut self) -> MailResult<Vec<u8>> {
        let mut line = Vec::new();
        loop {
            let chunk = self.stream.fill_buf().await.map_err(|_| CONNECTION_LOST)?;
            if chunk.is_empty() {
                return Err(CONNECTION_LOST);
            }
            let newline = chunk.iter().position(|byte| *byte == b'\n');
            let count = newline.map_or(chunk.len(), |index| index + 1);
            if count > self.remaining || line.len() + count > MAX_REPLY_LINE {
                return Err(INVALID_REPLY);
            }
            self.remaining -= count;
            line.extend_from_slice(&chunk[..count]);
            self.stream.consume(count);
            if newline.is_some() {
                if !line.ends_with(b"\r\n") {
                    return Err(INVALID_REPLY);
                }
                line.truncate(line.len() - 2);
                return Ok(line);
            }
        }
    }

    async fn literal(&mut self, count: usize) -> MailResult<Vec<u8>> {
        if count > self.remaining {
            return Err(INVALID_REPLY);
        }
        self.remaining -= count;
        let mut bytes = vec![0; count];
        self.stream
            .read_exact(&mut bytes)
            .await
            .map_err(|_| CONNECTION_LOST)?;
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::{valid_credentials, valid_mailbox, MailWire, INVALID_REPLY, MAX_REPLY_LINE};
    use tokio::io::{duplex, AsyncWriteExt};

    #[test]
    fn mailbox_and_credential_validation_rejects_command_boundaries() {
        assert!(valid_mailbox("Ada+news@example.com"));
        for invalid in [
            "Ada <ada@example.com>",
            "a@b.com,c@d.com",
            "a@b.com\r\nBcc:x",
            ".a@b.com",
            "a..b@b.com",
        ] {
            assert!(!valid_mailbox(invalid), "{invalid}");
        }
        assert!(valid_credentials(
            "person+crm@example.com",
            "abcdefghijklmnop"
        ));
        assert!(!valid_credentials("login", "app\rpassword"));
        assert!(!valid_credentials("login", &"x".repeat(1025)));
    }

    #[tokio::test]
    async fn bounds_lines_and_response_bytes_before_allocating() {
        let (client, mut server) = duplex(MAX_REPLY_LINE + 5);
        server
            .write_all(&vec![b'a'; MAX_REPLY_LINE + 1])
            .await
            .unwrap();
        let mut wire = MailWire::new(client);
        assert_eq!(wire.line().await.unwrap_err(), INVALID_REPLY);
        assert_eq!(
            wire.literal(super::MAX_REPLY_BYTES + 1).await.unwrap_err(),
            INVALID_REPLY
        );
    }
}
