//! Public endpoint validation for optional network integrations.

use std::net::{IpAddr, SocketAddr, ToSocketAddrs};

use tokio::sync::Semaphore;

const MAX_DNS_ADDRESSES: usize = 32;
static DNS_LOOKUPS: Semaphore = Semaphore::const_new(2);

/// A fully qualified ASCII domain name for use with DNS and TLS SNI.
pub(super) fn valid_public_hostname(host: &str) -> bool {
    if host.len() > 253 {
        return false;
    }
    let Some((_, suffix)) = host.rsplit_once('.') else {
        return false;
    };
    const LOCAL_SUFFIXES: &[&str] = &[
        "arpa",
        "example",
        "home",
        "internal",
        "invalid",
        "lan",
        "local",
        "localdomain",
        "localhost",
        "onion",
        "test",
    ];
    suffix.bytes().any(|byte| byte.is_ascii_alphabetic())
        && !LOCAL_SUFFIXES
            .iter()
            .any(|local| suffix.eq_ignore_ascii_case(local))
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
}

/// Return only a complete, validated DNS answer. Use these addresses directly
/// so later connections cannot resolve the hostname a second time.
pub(super) async fn resolve_public(host: &str, port: u16) -> Result<Vec<SocketAddr>, &'static str> {
    if !valid_public_hostname(host) {
        return Err("Invalid public server hostname");
    }
    let permit = DNS_LOOKUPS
        .try_acquire()
        .map_err(|_| "Too many server lookups are in progress")?;
    let host = host.to_owned();
    tokio::task::spawn_blocking(move || {
        // A caller timeout cannot cancel libc name resolution. Keep the permit
        // with the resolver until it exits so stalled lookups cannot stack up.
        let _permit = permit;
        let addresses = (host.as_str(), port)
            .to_socket_addrs()
            .map_err(|_| "Unable to resolve the server hostname")?
            .take(MAX_DNS_ADDRESSES + 1)
            .collect::<Vec<_>>();
        validate_dns_answers(addresses)
    })
    .await
    .map_err(|_| "Unable to resolve the server hostname")?
}

fn validate_dns_answers(mut addresses: Vec<SocketAddr>) -> Result<Vec<SocketAddr>, &'static str> {
    if addresses.len() > MAX_DNS_ADDRESSES || select_allowed_address(&addresses).is_none() {
        return Err("Server addresses are missing or disallowed");
    }
    // Keep the system resolver's order while removing duplicate results.
    let mut seen = std::collections::HashSet::new();
    addresses.retain(|address| seen.insert(*address));
    Ok(addresses)
}

pub(super) fn select_allowed_address(addrs: &[SocketAddr]) -> Option<SocketAddr> {
    if addrs.is_empty() || addrs.iter().any(|addr| is_disallowed_address(addr.ip())) {
        return None;
    }
    addrs.first().copied()
}

/// Returns `true` unless an address is an ordinary global-unicast destination.
/// This deliberately denies special-purpose, transition, and documentation
/// ranges as well as local/private addresses, including mapped IPv4 forms.
pub(super) fn is_disallowed_address(addr: IpAddr) -> bool {
    match canonicalize_ip(addr) {
        IpAddr::V4(v4) => is_disallowed_ipv4(v4),
        IpAddr::V6(v6) => is_disallowed_ipv6(v6),
    }
}

fn canonicalize_ip(addr: IpAddr) -> IpAddr {
    match addr {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(addr),
        other => other,
    }
}

fn is_disallowed_ipv4(addr: std::net::Ipv4Addr) -> bool {
    let octets = addr.octets();
    addr.is_loopback()
        || addr.is_unspecified()
        || addr.is_multicast()
        || addr.is_private()
        || addr.is_link_local()
        || addr.is_broadcast()
        || is_carrier_grade_nat(addr)
        || octets[0] == 0
        || octets[0] >= 240
        || ipv4_in_cidr(addr, [192, 0, 0, 0], 24)
        || ipv4_in_cidr(addr, [192, 0, 2, 0], 24)
        || ipv4_in_cidr(addr, [192, 88, 99, 0], 24)
        || ipv4_in_cidr(addr, [198, 18, 0, 0], 15)
        || ipv4_in_cidr(addr, [198, 51, 100, 0], 24)
        || ipv4_in_cidr(addr, [203, 0, 113, 0], 24)
}

fn is_disallowed_ipv6(addr: std::net::Ipv6Addr) -> bool {
    if addr.is_loopback() || addr.is_unspecified() || addr.is_multicast() {
        return true;
    }
    if let Some(v4) = addr.to_ipv4_mapped() {
        return is_disallowed_ipv4(v4);
    }
    let segments = addr.segments();
    // Global unicast is 2000::/3. This rejects ::/96 and NAT64
    // 64:ff9b::/96 as well as unspecified, loopback, ULA and link-local.
    let outside_global_unicast = segments[0] & 0xE000 != 0x2000;
    let special_purpose = (segments[0] == 0x2001
        && (segments[1] <= 0x01ff || segments[1] == 0x0db8))
        || (segments[0] == 0x2002)
        || (segments[0] == 0x3fff && segments[1] >> 12 == 0);
    outside_global_unicast || special_purpose
}

fn ipv4_in_cidr(addr: std::net::Ipv4Addr, network: [u8; 4], prefix: u32) -> bool {
    let addr = u32::from(addr);
    let network = u32::from(std::net::Ipv4Addr::from(network));
    let mask = u32::MAX << (32 - prefix);
    addr & mask == network & mask
}

fn is_carrier_grade_nat(addr: std::net::Ipv4Addr) -> bool {
    let octets = addr.octets();
    octets[0] == 100 && (octets[1] & 0xC0) == 64
}

#[cfg(test)]
mod tests {
    use super::{valid_public_hostname, validate_dns_answers, MAX_DNS_ADDRESSES};

    #[test]
    fn requires_a_public_dns_name_before_resolution() {
        for invalid in [
            "localhost",
            "smtp.localhost",
            "router.internal",
            "smtp.test",
            "169.254.169.254",
            "metadata.google.internal",
            "[::1]",
            "::ffff:10.0.0.1",
            "smtp.example.com.",
            "https://smtp.example.com",
            "user@smtp.example.com",
            "smtp.example.com:465",
            "mail_.example.com",
            "mail..example.com",
            "-mail.example.com",
            "mail-.example.com",
        ] {
            assert!(!valid_public_hostname(invalid), "{invalid}");
        }
        assert!(valid_public_hostname("smtp.example.com"));
        assert!(valid_public_hostname("MAIL.XN--EXAMPLE-9D0B.COM"));
    }

    #[test]
    fn rejects_missing_oversized_and_mixed_answers_and_preserves_safe_order() {
        let public_v4 = "8.8.8.8:465".parse().unwrap();
        let public_v6 = "[2606:4700:4700::1111]:465".parse().unwrap();
        let private_v4 = "10.1.2.3:465".parse().unwrap();
        let private_mapped = "[::ffff:127.0.0.1]:465".parse().unwrap();
        assert!(validate_dns_answers(vec![]).is_err());
        assert!(validate_dns_answers(vec![public_v4; MAX_DNS_ADDRESSES + 1]).is_err());
        assert!(validate_dns_answers(vec![public_v4, private_v4]).is_err());
        assert!(validate_dns_answers(vec![public_v6, private_mapped]).is_err());
        assert_eq!(
            validate_dns_answers(vec![public_v6, public_v4, public_v6]).unwrap(),
            [public_v6, public_v4]
        );
    }
}
