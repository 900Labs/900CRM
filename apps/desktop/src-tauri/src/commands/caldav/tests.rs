use super::*;
use reqwest::header::AUTHORIZATION;

fn timestamp() -> DateTime<Utc> {
    "2026-01-03T08:14:15Z".parse().unwrap()
}

fn activity() -> Activity {
    Activity {
        id: "activity-21".into(),
        activity_type: "task".into(),
        title: "Review estimate".into(),
        description: "Private details".into(),
        due_date: Some("2026-01-02".into()),
        completed: false,
        contact_id: Some("private-contact".into()),
        deal_id: Some("private-deal".into()),
        created_at: "2026-01-01T10:00:00Z".into(),
        updated_at: "2026-01-01T10:00:00Z".into(),
        deleted_at: None,
        device_id: "private-device".into(),
    }
}

#[test]
fn event_matches_the_review_and_requires_pending_and_dated() {
    let active = activity();
    assert_eq!(
        verify_review(&active, "Review estimate", "2026-01-02"),
        Ok(())
    );
    assert_eq!(
        verify_review(&active, "Changed", "2026-01-02"),
        Err(CaldavError::ReviewChanged),
    );
    assert_eq!(
        verify_review(&active, "Review estimate", "2026-01-05"),
        Err(CaldavError::ReviewChanged),
    );
    for ineligible in [
        Activity {
            completed: true,
            ..activity()
        },
        Activity {
            due_date: None,
            ..activity()
        },
        Activity {
            deleted_at: Some("2026-01-02".into()),
            ..activity()
        },
    ] {
        assert_eq!(
            verify_review(&ineligible, "Review estimate", "2026-01-02"),
            Err(CaldavError::ActivityUnavailable),
        );
    }
}

#[test]
fn only_plain_https_collections_on_port_443_are_accepted() {
    assert_eq!(
        collection("HTTPS://Cal.GENERAL.org:443/calendars/shared%20team")
            .unwrap()
            .as_str(),
        "https://cal.general.org/calendars/shared%20team",
    );
    for endpoint in [
        "http://calendar.general.org/remote",
        "https://calendar.general.org:8443/remote",
        "https://user:password@calendar.general.org/remote",
        "https://@calendar.general.org/remote",
        "https://calendar.general.org/remote?token=private",
        "https://calendar.general.org/remote#fragment",
        "https://calendar.general.org/remote\r\n",
        "https://calendar.general.org\\remote",
        "https://calendar.local/remote",
        "https://localhost/remote",
        "https://127.0.0.1/remote",
        "https://2130706433/remote",
        "https://[::1]/remote",
        "https:///calendar.general.org/remote",
    ] {
        assert_eq!(collection(endpoint), Err(CaldavError::InvalidDestination));
    }
}

#[tokio::test]
async fn pinned_resolver_returns_only_the_validated_socket_addresses() {
    let addresses: Vec<SocketAddr> = ["192.0.2.4:443", "[2001:db8::4]:443"]
        .iter()
        .map(|address| address.parse().unwrap())
        .collect();
    let resolver = PinnedResolver {
        host: "calendar.general.org".into(),
        addresses: addresses.clone(),
    };
    let pinned = resolver
        .resolve("calendar.general.org".parse().unwrap())
        .await
        .unwrap()
        .collect::<Vec<_>>();
    assert_eq!(pinned, addresses);
    assert!(resolver
        .resolve("no-fallback.invalid".parse().unwrap())
        .await
        .is_err());
}

#[test]
fn put_uses_stable_target_if_none_match_and_only_calendar_fields() {
    let activity = activity();
    let key = event_key(&activity.id);
    assert_eq!(key, event_key(&activity.id));
    assert_ne!(key, event_key("another-activity"));
    let base = "https://calendar.general.org/shared%20team/";
    let target = event_target(collection(base).unwrap(), &key).unwrap();
    assert_eq!(target.as_str(), format!("{base}{key}.ics"));
    assert_eq!(
        target,
        event_target(collection(base.trim_end_matches('/')).unwrap(), &key).unwrap()
    );

    let client = pinned_client(
        "calendar.general.org".into(),
        vec!["192.0.2.4:443".parse().unwrap()],
    )
    .unwrap();
    let body = calendar_body(
        &activity.title,
        activity.due_date.as_deref().unwrap(),
        &key,
        timestamp(),
    )
    .unwrap();
    let request = publish_request(&client, target, "dummy", "secret", body).unwrap();
    assert_eq!(request.method(), Method::PUT);
    assert_eq!(request.url().domain(), Some("calendar.general.org"));
    assert_eq!(request.headers()[IF_NONE_MATCH], "*");
    assert_eq!(
        request.headers()[CONTENT_TYPE],
        "text/calendar; charset=utf-8"
    );
    assert_eq!(request.headers()[AUTHORIZATION], "Basic ZHVtbXk6c2VjcmV0");
    assert!(request.headers()[AUTHORIZATION].is_sensitive());
    let body = std::str::from_utf8(request.body().unwrap().as_bytes().unwrap()).unwrap();
    let unfolded = body.replace("\r\n ", "");
    assert!(unfolded.contains(&format!("UID:{key}@900crm.invalid\r\n")));
    assert!(unfolded.contains("SUMMARY:Review estimate\r\n"));
    for absent in [
        "DESCRIPTION",
        "ATTENDEE",
        "Private details",
        "private-contact",
        "private-deal",
        "private-device",
        "secret",
    ] {
        assert!(!unfolded.contains(absent));
    }
}

#[test]
fn all_day_calendar_representation_is_an_exact_one_day_event() {
    assert_eq!(
        calendar_body(
            "Review, update; path\\next\r\nsecond",
            "2026-01-02",
            "key",
            timestamp()
        )
        .unwrap(),
        concat!(
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//900 Labs//900CRM//EN\r\n",
            "BEGIN:VEVENT\r\nUID:key@900crm.invalid\r\nDTSTAMP:20260103T081415Z\r\n",
            "DTSTART;VALUE=DATE:20260102\r\nDTEND;VALUE=DATE:20260103\r\n",
            "SUMMARY:Review\\, update\\; path\\\\next\\nsecond\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
        )
    );
}

#[test]
fn timed_event_uses_utc_and_text_folds_on_utf8_character_boundaries() {
    let title = format!("{}\r\nBEGIN:VEVENT", "会議".repeat(34));
    let body = calendar_body(&title, "2026-01-02T00:15:00+02:00", "key", timestamp()).unwrap();
    assert!(body.contains("DTSTART:20260101T221500Z\r\n"));
    assert!(!body.contains("DTEND"));
    assert!(body.split("\r\n").all(|line| line.len() <= 75));
    assert_eq!(body.matches("\r\nBEGIN:VEVENT\r\n").count(), 1);
    assert!(body
        .replace("\r\n ", "")
        .contains(&title.replace("\r\n", "\\n")));
    for (title, due_date) in [
        ("", "2026-01-01"),
        ("Null\0title", "2026-01-01"),
        ("Bad date", "2026-02-31"),
        ("Bad date", "not a date"),
        ("Bad date", "9999-12-31"),
        ("Unicode date", "1999-12-ℤ"),
    ] {
        assert_eq!(
            calendar_body(title, due_date, "key", timestamp()),
            Err(CaldavError::InvalidEvent)
        );
    }
}

#[test]
fn status_distinguishes_creation_precondition_auth_and_generic_failures() {
    assert_eq!(
        outcome(StatusCode::CREATED).unwrap().status,
        PublishStatus::Published
    );
    assert_eq!(
        outcome(StatusCode::PRECONDITION_FAILED).unwrap().status,
        PublishStatus::AlreadyExists
    );
    assert_eq!(
        outcome(StatusCode::UNAUTHORIZED),
        Err(CaldavError::AuthRejected)
    );
    for status in [
        StatusCode::CONFLICT,
        StatusCode::FORBIDDEN,
        StatusCode::TEMPORARY_REDIRECT,
    ] {
        assert_eq!(outcome(status), Err(CaldavError::CalendarRejected));
    }
    for status in [StatusCode::NO_CONTENT, StatusCode::INTERNAL_SERVER_ERROR] {
        assert_eq!(outcome(status), Err(CaldavError::RequestFailed));
    }
}
