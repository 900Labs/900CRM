use std::cmp::Reverse;
use std::str::FromStr;
use std::time::Duration;

use imap_proto::{
    parser::core::{astring, parenthesized_list},
    AttributeValue, MessageSection, Response, SectionPath,
};
use mailparse::MailHeaderMap;
use serde::Serialize;
use tokio::io::{AsyncRead, AsyncWrite};
use zeroize::Zeroizing;

use super::{plain_auth, MailResult, MailWire, INVALID_REPLY};

const MAX_REPLY_LINES: usize = 160;
const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_HEADER_CHARS: usize = 320;
const MAX_MESSAGES: u32 = 5;
const IMAP_REJECTED: &str = "The IMAP server did not accept the request";

/// The selected, sanitized mail headers shown in the Inbox preview.
#[derive(Serialize)]
pub struct InboxHeader {
    from: String,
    subject: String,
    date: String,
}

pub(in crate::commands) async fn preview<S: AsyncRead + AsyncWrite + Unpin>(
    stream: S,
    login: &str,
    password: &str,
    authorize: impl Fn() -> MailResult<()>,
) -> MailResult<Vec<InboxHeader>> {
    let mut wire = MailWire::new(stream);
    let greeting = wire.line().await?;
    let greeting = greeting.strip_prefix(b"* ").ok_or(INVALID_REPLY)?;
    if !split_atom(greeting).0.eq_ignore_ascii_case(b"OK") || has_literal(greeting) {
        return Err(IMAP_REJECTED);
    }
    authenticate(&mut wire, login, password, &authorize).await?;

    authorize()?;
    wire.write(b"A3 EXAMINE INBOX\r\n").await?;
    let mut exists = None;
    let examined = read_completion(&mut wire, b"A3", |line| {
        let (count, kind) = split_atom(line);
        if kind.eq_ignore_ascii_case(b"EXISTS") {
            exists = Some(decimal(count).ok_or(INVALID_REPLY)?);
        }
        Ok(())
    })
    .await?;
    if !starts_ignore_case(&examined, b"[READ-ONLY]") {
        return Err("The IMAP server did not confirm read-only Inbox access");
    }
    let count: u32 = exists.ok_or(INVALID_REPLY)?;
    let headers = if count == 0 {
        Vec::new()
    } else {
        authorize()?;
        read_recent_headers(&mut wire, count).await?
    };

    let _ = tokio::time::timeout(Duration::from_millis(100), wire.write(b"A5 LOGOUT\r\n")).await;
    Ok(headers)
}

async fn authenticate<S: AsyncRead + AsyncWrite + Unpin>(
    wire: &mut MailWire<S>,
    login: &str,
    password: &str,
    authorize: &impl Fn() -> MailResult<()>,
) -> MailResult<()> {
    wire.write(b"A1 CAPABILITY\r\n").await?;
    let mut has_capabilities = false;
    let mut plain_supported = false;
    let mut login_disabled = false;
    read_completion(wire, b"A1", |line| {
        let (kind, capabilities) = split_atom(line);
        if kind.eq_ignore_ascii_case(b"CAPABILITY") {
            has_capabilities = true;
            for name in capabilities.split(u8::is_ascii_whitespace) {
                plain_supported |= name.eq_ignore_ascii_case(b"AUTH=PLAIN");
                login_disabled |= name.eq_ignore_ascii_case(b"LOGINDISABLED");
            }
        }
        Ok(())
    })
    .await?;
    if !has_capabilities {
        return Err(INVALID_REPLY);
    }

    if plain_supported {
        wire.write(b"A2 AUTHENTICATE PLAIN\r\n").await?;
        let challenge = wire.line().await?;
        if challenge != b"+" && challenge != b"+ " {
            return Err(IMAP_REJECTED);
        }
        authorize()?;
        wire.write_sasl(&plain_auth(login, password)).await?;
    } else if !login_disabled && login.is_ascii() && password.is_ascii() {
        let mut command = Zeroizing::new(String::with_capacity(
            2 * (login.len() + password.len()) + 20,
        ));
        command.push_str("A2 LOGIN ");
        push_quoted(&mut command, login);
        command.push(' ');
        push_quoted(&mut command, password);
        command.push_str("\r\n");
        authorize()?;
        wire.write(command.as_bytes()).await?;
    } else {
        return Err("The IMAP server has no supported authentication method");
    }
    read_completion(wire, b"A2", |_| Ok(())).await?;
    Ok(())
}

fn push_quoted(command: &mut String, value: &str) {
    command.push('"');
    for ch in value.chars() {
        if matches!(ch, '\\' | '"') {
            command.push('\\');
        }
        command.push(ch);
    }
    command.push('"');
}

async fn read_recent_headers<S: AsyncRead + AsyncWrite + Unpin>(
    wire: &mut MailWire<S>,
    count: u32,
) -> MailResult<Vec<InboxHeader>> {
    let first = count.saturating_sub(MAX_MESSAGES - 1).max(1);
    let request =
        format!("A4 FETCH {first}:{count} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])\r\n");
    wire.write(request.as_bytes()).await?;

    let mut records = Vec::new();
    for _ in 0..MAX_REPLY_LINES {
        let line = wire.line().await?;
        let Some(detail) = untagged(&line)? else {
            tagged_ok(&line, b"A4")?;
            if records.is_empty() {
                return Err("The IMAP server returned no headers for the selected messages");
            }
            records.sort_unstable_by_key(|(sequence, _)| Reverse(*sequence));
            return Ok(records.into_iter().map(|(_, header)| header).collect());
        };
        if let Some((sequence, length)) = header_literal(detail)? {
            if !(first..=count).contains(&sequence) || records.iter().any(|(id, _)| *id == sequence)
            {
                return Err(INVALID_REPLY);
            }
            let bytes = wire.literal(length).await?;
            let suffix = wire.line().await?;
            records.push((sequence, fetched_headers(line, &bytes, &suffix, sequence)?));
        }
    }
    Err(INVALID_REPLY)
}

/// Only accept a literal for the exact header fields we requested.
fn header_literal(detail: &[u8]) -> MailResult<Option<(u32, usize)>> {
    let (sequence, attributes) = split_atom(detail);
    let (kind, fields) = split_atom(attributes);
    if !kind.eq_ignore_ascii_case(b"FETCH") || !has_literal(fields) {
        return if has_literal(detail) {
            Err(INVALID_REPLY)
        } else {
            Ok(None)
        };
    }
    const PREFIX: &[u8] = b"BODY[HEADER.FIELDS ";
    let start = fields
        .windows(PREFIX.len())
        .rposition(|window| window.eq_ignore_ascii_case(PREFIX))
        .ok_or(INVALID_REPLY)?;
    let (tail, names) =
        parenthesized_list(astring)(&fields[start + PREFIX.len()..]).map_err(|_| INVALID_REPLY)?;
    if names.len() != 3
        || ![b"FROM".as_slice(), b"SUBJECT", b"DATE"]
            .iter()
            .all(|wanted| names.iter().any(|name| name.eq_ignore_ascii_case(wanted)))
    {
        return Err(INVALID_REPLY);
    }
    let length = tail
        .strip_prefix(b"] {")
        .and_then(|tail| tail.strip_suffix(b"}"))
        .and_then(decimal::<usize>)
        .filter(|length| *length <= MAX_HEADER_BYTES)
        .ok_or(INVALID_REPLY)?;
    Ok(Some((decimal(sequence).ok_or(INVALID_REPLY)?, length)))
}

fn fetched_headers(
    mut line: Vec<u8>,
    bytes: &[u8],
    suffix: &[u8],
    sequence: u32,
) -> MailResult<InboxHeader> {
    // The requested response has only the FETCH list, header field list, and
    // optional scalar attributes or flags. Bound nesting before parsing.
    let parentheses = line
        .iter()
        .chain(suffix)
        .filter(|byte| matches!(byte, b'(' | b')'))
        .count();
    if has_literal(suffix) || parentheses > 32 {
        return Err(INVALID_REPLY);
    }
    line.extend_from_slice(b"\r\n");
    line.extend_from_slice(bytes);
    line.extend_from_slice(suffix);
    line.extend_from_slice(b"\r\n");

    let (remaining, response) = Response::from_bytes(&line).map_err(|_| INVALID_REPLY)?;
    let Response::Fetch(parsed_sequence, attributes) = response else {
        return Err(INVALID_REPLY);
    };
    if !remaining.is_empty() || parsed_sequence != sequence {
        return Err(INVALID_REPLY);
    }
    let mut matched = false;
    for attribute in attributes {
        match attribute {
            AttributeValue::BodySection {
                section: Some(SectionPath::Full(MessageSection::Header)),
                index: None,
                data: Some(data),
            } if !matched && data.as_ref() == bytes => matched = true,
            AttributeValue::Uid(_) | AttributeValue::Flags(_) | AttributeValue::ModSeq(_) => (),
            _ => return Err(INVALID_REPLY),
        }
    }
    if !matched {
        return Err(INVALID_REPLY);
    }
    decode_headers(bytes)
}

fn decode_headers(bytes: &[u8]) -> MailResult<InboxHeader> {
    let (headers, _) = mailparse::parse_headers(bytes).map_err(|_| INVALID_REPLY)?;
    let clean = |name| {
        headers.get_first_value(name).unwrap_or_default()
            .chars()
            .filter(|ch| !matches!(ch, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
            .map(|ch| if ch.is_control() || matches!(ch, '\u{2028}' | '\u{2029}') { ' ' } else { ch })
            .take(MAX_HEADER_CHARS)
            .collect::<String>()
    };
    Ok(InboxHeader {
        from: clean("From"),
        subject: clean("Subject"),
        date: clean("Date"),
    })
}

async fn read_completion<S: AsyncRead + AsyncWrite + Unpin>(
    wire: &mut MailWire<S>,
    tag: &[u8],
    mut handle_untagged: impl FnMut(&[u8]) -> MailResult<()>,
) -> MailResult<Vec<u8>> {
    for _ in 0..MAX_REPLY_LINES {
        let line = wire.line().await?;
        if let Some(detail) = untagged(&line)? {
            if has_literal(detail) {
                return Err(INVALID_REPLY);
            }
            handle_untagged(detail)?;
        } else {
            return Ok(tagged_ok(&line, tag)?.to_vec());
        }
    }
    Err(INVALID_REPLY)
}

fn untagged(line: &[u8]) -> MailResult<Option<&[u8]>> {
    let detail = line.strip_prefix(b"* ");
    if detail.is_some_and(|detail| split_atom(detail).0.eq_ignore_ascii_case(b"BYE")) {
        return Err(IMAP_REJECTED);
    }
    Ok(detail)
}

fn tagged_ok<'a>(line: &'a [u8], tag: &[u8]) -> MailResult<&'a [u8]> {
    let (name, rest) = split_atom(line);
    if name != tag || has_literal(line) {
        return Err(INVALID_REPLY);
    }
    let (status, detail) = split_atom(rest);
    if !status.eq_ignore_ascii_case(b"OK") {
        return Err(IMAP_REJECTED);
    }
    Ok(detail)
}

fn split_atom(line: &[u8]) -> (&[u8], &[u8]) {
    match line.iter().position(|byte| *byte == b' ') {
        Some(index) => (&line[..index], &line[index + 1..]),
        None => (line, b""),
    }
}

fn has_literal(line: &[u8]) -> bool {
    let Some(end) = line.strip_suffix(b"}") else {
        return false;
    };
    let Some(start) = end.iter().rposition(|byte| *byte == b'{') else {
        return false;
    };
    let size = &end[start + 1..];
    let digits = size.strip_suffix(b"+").unwrap_or(size);
    !digits.is_empty() && digits.iter().all(u8::is_ascii_digit)
}

fn starts_ignore_case(value: &[u8], prefix: &[u8]) -> bool {
    value
        .get(..prefix.len())
        .is_some_and(|start| start.eq_ignore_ascii_case(prefix))
}

fn decimal<T: FromStr>(value: &[u8]) -> Option<T> {
    if value.is_empty() || !value.iter().all(u8::is_ascii_digit) {
        return None;
    }
    std::str::from_utf8(value).ok()?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::{decode_headers, header_literal, preview, push_quoted, MAX_HEADER_BYTES};
    use tokio::io::{duplex, AsyncBufReadExt, AsyncWriteExt, BufReader};

    #[test]
    fn limits_literal_bytes_to_the_requested_header_fields() {
        assert_eq!(
            header_literal(b"16 FETCH (BODY[HEADER.FIELDS (Subject From Date)] {23}").unwrap(),
            Some((16, 23))
        );
        assert!(header_literal(b"16 FETCH (BODY[] {23}").is_err());
        assert!(
            header_literal(b"16 FETCH (BODY[HEADER.FIELDS (Subject From Other)] {23}").is_err()
        );
        let large = format!(
            "16 FETCH (BODY[HEADER.FIELDS (From Subject Date)] {{{}}}",
            MAX_HEADER_BYTES + 1
        );
        assert!(header_literal(large.as_bytes()).is_err());
        let header = decode_headers(
            b"From: Ada\r\nSubject: =?UTF-8?B?w4RtbmU=?=\r\n\r\nX-Private: do not show\r\n",
        )
        .unwrap();
        assert_eq!(header.from, "Ada");
        assert_eq!(header.subject, "Ämne");
        assert_eq!(header.date, "");
        let mut quoted = String::new();
        push_quoted(&mut quoted, "user\"name\\suffix");
        assert_eq!(quoted, "\"user\\\"name\\\\suffix\"");
    }

    #[tokio::test]
    async fn uses_read_only_and_header_peek_for_at_most_five_messages() {
        let (client, server) = duplex(8192);
        let mock = tokio::spawn(async move {
            let mut server = BufReader::new(server);
            let mut line = String::new();
            for (response, expected) in [
                ("* OK Mail ready\r\n", "A1 CAPABILITY\r\n"),
                (
                    "* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\nA1 OK Capabilities\r\n",
                    "A2 AUTHENTICATE PLAIN\r\n",
                ),
                ("+ \r\n", "AGxvZ2luAHNlY3JldA==\r\n"),
                ("A2 OK Authenticated\r\n", "A3 EXAMINE INBOX\r\n"),
                (
                    "* 10 EXISTS\r\nA3 OK [READ-ONLY] Examine completed\r\n",
                    "A4 FETCH 6:10 (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])\r\n",
                ),
            ] {
                server.write_all(response.as_bytes()).await.unwrap();
                line.clear();
                server.read_line(&mut line).await.unwrap();
                assert_eq!(line, expected);
            }
            for (sequence, subject) in [(7, "Earlier"), (10, "Latest")] {
                let headers = format!(
                    "From: ada@example.com\r\nSubject: {subject}\r\nDate: 1 Jan 2026\r\n\r\n"
                );
                let response = format!("* {sequence} FETCH (UID {sequence} BODY[HEADER.FIELDS (\"From\" SUBJECT DATE)] {{{}}}\r\n{headers} FLAGS (\\Seen))\r\n", headers.len());
                server.write_all(response.as_bytes()).await.unwrap();
            }
            server.write_all(b"A4 OK Done\r\n").await.unwrap();
            line.clear();
            server.read_line(&mut line).await.unwrap();
            assert_eq!(line, "A5 LOGOUT\r\n");
        });
        let headers = preview(client, "login", "secret", || Ok(())).await.unwrap();
        mock.await.unwrap();
        assert_eq!(headers.len(), 2);
        assert_eq!(headers[0].subject, "Latest");
        assert_eq!(headers[1].subject, "Earlier");
    }

    #[tokio::test]
    async fn refuses_to_fetch_from_a_read_write_mailbox() {
        let (client, server) = duplex(1024);
        let mock = tokio::spawn(async move {
            let mut server = BufReader::new(server);
            let mut line = String::new();
            for (response, expected) in [
                ("* OK Mail ready\r\n", "A1 CAPABILITY\r\n"),
                (
                    "* CAPABILITY IMAP4rev1\r\nA1 OK Capabilities\r\n",
                    "A2 LOGIN \"login\" \"secret\"\r\n",
                ),
                ("A2 OK Authenticated\r\n", "A3 EXAMINE INBOX\r\n"),
            ] {
                server.write_all(response.as_bytes()).await.unwrap();
                line.clear();
                server.read_line(&mut line).await.unwrap();
                assert_eq!(line, expected);
            }
            server
                .write_all(b"* 10 EXISTS\r\nA3 OK [READ-WRITE] Unexpected\r\n")
                .await
                .unwrap();
            line.clear();
            assert_eq!(server.read_line(&mut line).await.unwrap(), 0);
        });
        assert_eq!(
            preview(client, "login", "secret", || Ok(())).await.err(),
            Some("The IMAP server did not confirm read-only Inbox access")
        );
        mock.await.unwrap();
    }
}
