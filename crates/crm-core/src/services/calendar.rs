//! Minimal activity choices for the one-way calendar publisher.

use rusqlite::Connection;
use serde::Serialize;
use unicase::UniCase;

use super::CrmCore;
use crate::{errors::CrmError, result::CrmResult};

const CANDIDATE_LIMIT: usize = 50;
const MAX_QUERY_BYTES: usize = 512;

#[derive(Debug, Serialize)]
pub struct CaldavPublishCandidate {
    pub id: String,
    pub title: String,
    pub due_date: String,
}

impl CrmCore {
    pub fn list_caldav_publish_candidates(
        &self,
        query: Option<&str>,
    ) -> CrmResult<Vec<CaldavPublishCandidate>> {
        list_candidates(&self.db.conn, query.unwrap_or("").trim())
    }
}

fn list_candidates(conn: &Connection, query: &str) -> CrmResult<Vec<CaldavPublishCandidate>> {
    if query.len() > MAX_QUERY_BYTES {
        return Err(CrmError::InvalidInput(
            "Calendar activity search is too long.".into(),
        ));
    }
    let mut statement = conn.prepare(
        "SELECT id, title, due_date FROM activities
         WHERE completed = 0 AND deleted_at IS NULL AND due_date > '' AND trim(due_date) <> ''
         ORDER BY due_date, id
         LIMIT ?1",
    )?;
    let folded = UniCase::new(query).to_folded_case();
    // Stream title search before the result limit so later eligible rows can match.
    let mut rows = statement.query([if folded.is_empty() {
        CANDIDATE_LIMIT as i64
    } else {
        -1
    }])?;
    let mut candidates = Vec::new();
    while candidates.len() < CANDIDATE_LIMIT {
        let Some(row) = rows.next()? else {
            break;
        };
        let title: String = row.get(1)?;
        if !folded.is_empty()
            && !UniCase::new(title.as_str())
                .to_folded_case()
                .contains(&folded)
        {
            continue;
        }
        candidates.push(CaldavPublishCandidate {
            id: row.get(0)?,
            title,
            due_date: row.get(2)?,
        });
    }
    Ok(candidates)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_candidates_include_overdue_and_filter_before_the_result_limit() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE activities (id TEXT, title TEXT, due_date TEXT, completed INTEGER, deleted_at TEXT);
             WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<51)
             INSERT INTO activities SELECT printf('a%02d', i), 'Past due', '2001-01-01', 0, NULL FROM seq;
             INSERT INTO activities VALUES
                ('completed', 'Case% match', '2001-01-01', 1, NULL),
                ('deleted', 'Case% match', '2001-01-01', 0, '2001-01-01'),
                ('undated', 'Case% match', NULL, 0, NULL),
                ('blank', 'Case% match', '   ', 0, NULL),
                ('match', 'Case% match', '2099-01-01T10:00:00Z', 0, NULL),
                ('unicode', 'Ärger Straße', '2099-01-02', 0, NULL);",
        )
        .unwrap();
        let pending = list_candidates(&conn, "").unwrap();
        assert_eq!(pending.len(), 50);
        assert_eq!(pending.first().unwrap().id, "a01");
        assert_eq!(pending.last().unwrap().id, "a50");
        let matched = list_candidates(&conn, "cASE%").unwrap();
        assert_eq!(matched.len(), 1);
        assert_eq!(matched[0].id, "match");
        assert_eq!(matched[0].due_date, "2099-01-01T10:00:00Z");
        let unicode = list_candidates(&conn, "ärger STRASSE").unwrap();
        assert_eq!(unicode.len(), 1);
        assert_eq!(unicode[0].id, "unicode");
    }
}
