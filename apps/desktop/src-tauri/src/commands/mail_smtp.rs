use std::fmt::Write as _;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use time::{format_description::well_known::Rfc2822, OffsetDateTime};
use tokio::io::{AsyncRead, AsyncWrite};
use zeroize::Zeroizing;

use super::{plain_auth, MailResult, MailWire, INVALID_REPLY};

pub(in crate::commands) const SMTP_DELIVERY_UNCERTAIN: &str = "smtp_delivery_uncertain";
const SMTP_REJECTED: &str = "The SMTP server did not accept the request";
const MAX_REPLY_LINES: usize = 50;
const MAX_SUBJECT_BYTES: usize = 240;
const MAX_BODY_BYTES: usize = 16 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(in crate::commands) enum DeliveryState {
    BeforeData,
    Submitting,
    Accepted,
}

pub(in crate::commands) fn valid_message(subject: &str, body: &str) -> bool {
    subject.len() <= MAX_SUBJECT_BYTES
        && body.len() <= MAX_BODY_BYTES
        && !subject.trim().is_empty()
        && !subject.chars().any(char::is_control)
        && !body.trim().is_empty()
        && body
            .chars()
            .all(|ch| !ch.is_control() || matches!(ch, '\r' | '\n' | '\t'))
}

#[allow(clippy::too_many_arguments)]
pub(in crate::commands) async fn send<S: AsyncRead + AsyncWrite + Unpin>(
    stream: S,
    login: &str,
    password: &str,
    sender: &str,
    recipient: &str,
    subject: &str,
    body: &str,
    authorize: impl Fn() -> MailResult<()>,
    delivery: &mut DeliveryState,
) -> MailResult<()> {
    let message = make_message(sender, recipient, subject, body)?;
    let mut wire = MailWire::new(stream);
    expect_status(&mut wire, &[220]).await?;
    wire.write(b"EHLO [127.0.0.1]\r\n").await?;
    let (status, features) = reply(&mut wire).await?;
    if status != 250 {
        return Err(SMTP_REJECTED);
    }
    authenticate(&mut wire, &features, login, password, &authorize).await?;

    authorize()?;
    wire.write(format!("MAIL FROM:<{sender}>\r\n").as_bytes())
        .await?;
    expect_status(&mut wire, &[250]).await?;
    wire.write(format!("RCPT TO:<{recipient}>\r\n").as_bytes())
        .await?;
    expect_status(&mut wire, &[250, 251]).await?;
    wire.write(b"DATA\r\n").await?;
    expect_status(&mut wire, &[354]).await?;

    authorize()?;
    *delivery = DeliveryState::Submitting;
    wire.write(message.as_bytes())
        .await
        .map_err(|_| SMTP_DELIVERY_UNCERTAIN)?;
    let (status, _) = reply(&mut wire)
        .await
        .map_err(|_| SMTP_DELIVERY_UNCERTAIN)?;
    match status {
        250 => *delivery = DeliveryState::Accepted,
        400..=599 => {
            *delivery = DeliveryState::BeforeData;
            return Err(SMTP_REJECTED);
        }
        _ => return Err(SMTP_DELIVERY_UNCERTAIN),
    }
    let _ = tokio::time::timeout(Duration::from_millis(200), async {
        wire.write(b"QUIT\r\n").await?;
        expect_status(&mut wire, &[221]).await
    })
    .await;
    Ok(())
}

async fn reply<S: AsyncRead + AsyncWrite + Unpin>(
    wire: &mut MailWire<S>,
) -> MailResult<(u16, Vec<Vec<u8>>)> {
    let mut status = None;
    let mut text = Vec::new();
    for _ in 0..MAX_REPLY_LINES {
        let line = wire.line().await?;
        let digits = line.get(..3).ok_or(INVALID_REPLY)?;
        if !matches!(digits[0], b'2'..=b'5') || !digits.iter().all(u8::is_ascii_digit) {
            return Err(INVALID_REPLY);
        }
        let code = digits
            .iter()
            .fold(0, |result, digit| result * 10 + u16::from(digit - b'0'));
        if status.is_some_and(|earlier| earlier != code) {
            return Err(INVALID_REPLY);
        }
        status = Some(code);
        match line.get(3) {
            None => return Ok((code, text)),
            Some(b' ') => {
                text.push(line[4..].to_vec());
                return Ok((code, text));
            }
            Some(b'-') => text.push(line[4..].to_vec()),
            _ => return Err(INVALID_REPLY),
        }
    }
    Err(INVALID_REPLY)
}

async fn expect_status<S: AsyncRead + AsyncWrite + Unpin>(
    wire: &mut MailWire<S>,
    expected: &[u16],
) -> MailResult<()> {
    let (status, _) = reply(wire).await?;
    if expected.contains(&status) {
        Ok(())
    } else {
        Err(SMTP_REJECTED)
    }
}

fn supports_auth(features: &[Vec<u8>], mechanism: &[u8]) -> bool {
    features.iter().any(|feature| {
        let mut words = feature
            .split(|byte| byte.is_ascii_whitespace() || *byte == b'=')
            .filter(|word| !word.is_empty());
        words
            .next()
            .is_some_and(|name| name.eq_ignore_ascii_case(b"AUTH"))
            && words.any(|name| name.eq_ignore_ascii_case(mechanism))
    })
}

async fn authenticate<S: AsyncRead + AsyncWrite + Unpin>(
    wire: &mut MailWire<S>,
    features: &[Vec<u8>],
    login: &str,
    password: &str,
    authorize: &impl Fn() -> MailResult<()>,
) -> MailResult<()> {
    if supports_auth(features, b"PLAIN") {
        wire.write(b"AUTH PLAIN\r\n").await?;
        expect_status(wire, &[334]).await?;
        authorize()?;
        wire.write_sasl(&plain_auth(login, password)).await?;
    } else if supports_auth(features, b"LOGIN") {
        wire.write(b"AUTH LOGIN\r\n").await?;
        expect_status(wire, &[334]).await?;
        authorize()?;
        wire.write_sasl(login.as_bytes()).await?;
        expect_status(wire, &[334]).await?;
        authorize()?;
        wire.write_sasl(password.as_bytes()).await?;
    } else {
        return Err("The SMTP server has no supported authentication method");
    }
    expect_status(wire, &[235]).await
}

fn make_message(
    sender: &str,
    recipient: &str,
    subject: &str,
    body: &str,
) -> MailResult<Zeroizing<String>> {
    let date = OffsetDateTime::now_utc()
        .format(&Rfc2822)
        .map_err(|_| "Could not format the mail date")?;
    let (_, domain) = sender.split_once('@').ok_or("Invalid sender address")?;
    let mut message = Zeroizing::new(String::with_capacity(2 * body.len() + 1024));
    let message_id = uuid::Uuid::new_v4();
    write!(message, "From: {sender}\r\nTo: {recipient}\r\nDate: {date}\r\nMessage-ID: <{message_id}@{domain}>\r\nSubject:")
        .map_err(|_| "Could not format the mail message")?;
    let mut rest = subject;
    while !rest.is_empty() {
        let mut end = rest.len().min(42);
        while !rest.is_char_boundary(end) {
            end -= 1;
        }
        let (word, remaining) = rest.split_at(end);
        write!(message, " =?UTF-8?B?{}?=\r\n", STANDARD.encode(word))
            .map_err(|_| "Could not format the mail subject")?;
        rest = remaining;
    }
    message.push_str("MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n");

    let mut canonical_body = Zeroizing::new(Vec::with_capacity(2 * body.len()));
    let mut bytes = body.bytes().peekable();
    while let Some(byte) = bytes.next() {
        match byte {
            b'\r' => {
                bytes.next_if_eq(&b'\n');
                canonical_body.extend_from_slice(b"\r\n");
            }
            b'\n' => canonical_body.extend_from_slice(b"\r\n"),
            other => canonical_body.push(other),
        }
    }
    let encoded = Zeroizing::new(STANDARD.encode(&*canonical_body));
    // Base64 is ASCII and no encoded line can start with SMTP's dot marker.
    for line in encoded.as_bytes().chunks(76) {
        message.push_str(std::str::from_utf8(line).map_err(|_| "Could not format the mail body")?);
        message.push_str("\r\n");
    }
    message.push_str(".\r\n");
    Ok(message)
}

#[cfg(test)]
mod tests {
    use super::{make_message, send, valid_message, DeliveryState, SMTP_DELIVERY_UNCERTAIN};
    use tokio::io::{duplex, AsyncBufReadExt, AsyncWriteExt, BufReader};

    #[test]
    fn emits_single_plaintext_mime_message_and_rejects_header_injection() {
        assert!(!valid_message("Report\r\nBcc: other@example.com", "Hello"));
        assert!(!valid_message("Report", &"x".repeat(16 * 1024 + 1)));
        let message =
            make_message("sender@example.com", "reader@example.com", "Ämne", ".\nHej").unwrap();
        assert!(message.contains("Subject: =?UTF-8?B?w4RtbmU=?=\r\n"));
        assert!(message.contains("Content-Type: text/plain; charset=UTF-8\r\n"));
        assert!(message.ends_with("Lg0KSGVq\r\n.\r\n"));
        assert_eq!(
            message
                .lines()
                .filter(|line| line.starts_with("To:"))
                .count(),
            1
        );
    }

    #[tokio::test]
    async fn sends_once_and_distinguishes_a_missing_final_acceptance() {
        for accepted in [true, false] {
            let (client, server) = duplex(8192);
            let mock = tokio::spawn(async move {
                let mut server = BufReader::new(server);
                let mut line = String::new();
                for (response, expected) in [
                    ("220 Mail ready\r\n", "EHLO [127.0.0.1]\r\n"),
                    (
                        "250-mail.example.com\r\n250 AUTH PLAIN\r\n",
                        "AUTH PLAIN\r\n",
                    ),
                    ("334 \r\n", "AGxvZ2luAHNlY3JldA==\r\n"),
                    (
                        "235 Authenticated\r\n",
                        "MAIL FROM:<sender@example.com>\r\n",
                    ),
                    ("250 OK\r\n", "RCPT TO:<reader@example.com>\r\n"),
                    ("250 OK\r\n", "DATA\r\n"),
                ] {
                    server.write_all(response.as_bytes()).await.unwrap();
                    line.clear();
                    server.read_line(&mut line).await.unwrap();
                    assert_eq!(line, expected);
                }
                server.write_all(b"354 Send message\r\n").await.unwrap();
                loop {
                    line.clear();
                    assert_ne!(server.read_line(&mut line).await.unwrap(), 0);
                    if line == ".\r\n" {
                        break;
                    }
                }
                if accepted {
                    server.write_all(b"250 Queued\r\n").await.unwrap();
                    line.clear();
                    server.read_line(&mut line).await.unwrap();
                    assert_eq!(line, "QUIT\r\n");
                    server.write_all(b"221 Goodbye\r\n").await.unwrap();
                }
            });
            let mut delivery = DeliveryState::BeforeData;
            let result = send(
                client,
                "login",
                "secret",
                "sender@example.com",
                "reader@example.com",
                "Hi",
                "Hello",
                || Ok(()),
                &mut delivery,
            )
            .await;
            mock.await.unwrap();
            if accepted {
                assert!(result.is_ok() && delivery == DeliveryState::Accepted);
            } else {
                assert_eq!(result.unwrap_err(), SMTP_DELIVERY_UNCERTAIN);
                assert!(delivery == DeliveryState::Submitting);
            }
        }
    }

    #[tokio::test]
    async fn revoked_settings_stop_the_authentication_response() {
        let (client, server) = duplex(1024);
        let mock = tokio::spawn(async move {
            let mut server = BufReader::new(server);
            let mut line = String::new();
            for (response, expected) in [
                ("220 Mail ready\r\n", "EHLO [127.0.0.1]\r\n"),
                (
                    "250-mail.example.com\r\n250 AUTH PLAIN\r\n",
                    "AUTH PLAIN\r\n",
                ),
            ] {
                server.write_all(response.as_bytes()).await.unwrap();
                line.clear();
                server.read_line(&mut line).await.unwrap();
                assert_eq!(line, expected);
            }
            server.write_all(b"334 \r\n").await.unwrap();
            line.clear();
            assert_eq!(server.read_line(&mut line).await.unwrap(), 0);
        });
        let mut delivery = DeliveryState::BeforeData;
        let result = send(
            client,
            "login",
            "secret",
            "sender@example.com",
            "reader@example.com",
            "Hi",
            "Hello",
            || Err("Settings changed"),
            &mut delivery,
        )
        .await;
        assert_eq!(result, Err("Settings changed"));
        assert!(delivery == DeliveryState::BeforeData);
        mock.await.unwrap();
    }
}
