//! Local, opt-in task suggestions. Previewing a rule never persists a draft.
use chrono::{DateTime, Days, Local, TimeDelta};
use rusqlite::{named_params, params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};

use super::{
    activity_relationships::add_activity_link_in_transaction, create_activity_in_transaction,
    record_audit_json, CrmCore,
};
use crate::{
    audit::{ACTOR_DESKTOP_APP, ACTOR_IMPORT},
    result::CrmResult,
    storage::{
        self,
        activities::{Activity, ActivityLinkEntityType},
    },
    utils::errors::CrmError,
};

const SETTING: &str = "seller_rules";
const LIMIT: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SellerRule {
    StaleDeal,
    WonDeal,
    ImportDuplicate,
    LeadWaiting,
    ClosingSoon,
}

#[derive(Debug, Clone, Serialize)]
pub struct SellerRuleDraft {
    pub id: String,
    pub rule: SellerRule,
    pub display_name: String,
    pub related_name: Option<String>,
    pub due_date: String,
    pub contact_id: Option<String>,
    pub deal_id: Option<String>,
    pub related_contact_id: Option<String>,
    // Independent of the review date and edited task title, even after task completion.
    #[serde(skip)]
    source_key: String,
}

impl CrmCore {
    pub fn get_seller_rules(&self) -> CrmResult<Vec<SellerRule>> {
        enabled_rules(&self.db.conn)
    }

    pub fn save_seller_rules(
        &mut self,
        mut enabled: Vec<SellerRule>,
    ) -> CrmResult<Vec<SellerRule>> {
        enabled.sort_unstable();
        enabled.dedup();
        let value = serde_json::to_string(&enabled)?;
        let tx = self
            .db
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let before = storage::settings::get_setting(&tx, SETTING)?;
        let old_value = before.as_ref().map(|setting| setting.value.as_str());
        if old_value != Some(&value) {
            let after = storage::settings::set_setting(&tx, SETTING, &value)?;
            storage::sync::record_change(
                &tx,
                "setting",
                SETTING,
                SETTING,
                old_value,
                Some(&value),
                &self.device_id,
            )?;
            record_audit_json(
                &tx,
                ACTOR_DESKTOP_APP,
                "update",
                Some("setting"),
                Some(SETTING),
                before.as_ref(),
                Some(&after),
                &self.device_id,
            )?;
        }
        tx.commit()?;
        Ok(enabled)
    }

    pub fn list_seller_rule_drafts(&self) -> CrmResult<Vec<SellerRuleDraft>> {
        let tx = self.db.conn.unchecked_transaction()?;
        let drafts = drafts_at(&tx, Local::now())?;
        tx.commit()?;
        Ok(drafts)
    }

    /// The caller can edit the title only. Re-evaluate the saved rules and all links
    /// under the same write lock as the activity, its history and the confirmation.
    pub fn confirm_seller_rule_draft(&mut self, id: &str, title: &str) -> CrmResult<Activity> {
        let tx = self
            .db
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let draft = drafts_at(&tx, Local::now())?
            .into_iter()
            .find(|draft| draft.id == id)
            .ok_or_else(|| CrmError::InvalidInput(
                "This suggestion has changed or is no longer available. Refresh and review it again.".into()
            ))?;
        let activity = create_activity_in_transaction(
            &tx,
            &self.device_id,
            "task",
            title.trim(),
            None,
            Some(&draft.due_date),
            draft.contact_id.as_deref(),
            draft.deal_id.as_deref(),
        )?;
        if let Some(other_id) = draft.related_contact_id.as_deref() {
            add_activity_link_in_transaction(
                &tx,
                &activity.id,
                ActivityLinkEntityType::Contact,
                other_id,
                &self.device_id,
            )?;
        }
        record_audit_json(
            &tx,
            ACTOR_DESKTOP_APP,
            "confirm",
            Some("seller_rule"),
            Some(&draft.source_key),
            None::<&()>,
            Some(serde_json::json!({"rule": draft.rule, "activity_id": activity.id})),
            &self.device_id,
        )?;
        tx.commit()?;
        Ok(activity)
    }
}

fn enabled_rules(conn: &Connection) -> CrmResult<Vec<SellerRule>> {
    let value = storage::settings::get_setting_or_default(conn, SETTING, "[]")?;
    let mut rules: Vec<SellerRule> = serde_json::from_str(&value)?;
    rules.sort_unstable();
    rules.dedup();
    Ok(rules)
}

// The audit index on (entity_type, entity_id) lets us skip a confirmed source revision
// *before* applying the limit. Closing soon takes precedence over stale on the same deal.
// CROSS JOIN keeps the indexed relationship lookup first. With an IN subquery
// SQLite can start by rescanning every pending activity once per record.
fn deals_query() -> String {
    let stage = storage::reporting::canonical_stage_sql("stage");
    format!(
        r#"
    WITH candidates AS (
        SELECT id, title, contact_id, {stage} AS stage, updated_at, expected_close,
               json_array(CASE WHEN :won THEN 'won_deal' WHEN :closing THEN 'closing_soon'
                               ELSE 'stale_deal' END, id, updated_at) AS source_key
        FROM deals WHERE deleted_at IS NULL
    )
    SELECT d.source_key, d.title, c.id, d.id, NULL, NULL
    FROM candidates d
    LEFT JOIN contacts c ON c.id = d.contact_id AND c.deleted_at IS NULL
    WHERE CASE d.stage
        WHEN 'Closed Won' THEN :won
        WHEN 'Closed Lost' THEN 0
        ELSE CASE
            WHEN :check_close AND d.expected_close BETWEEN :today AND :week
              AND date(d.expected_close, '+0 days') = d.expected_close THEN :closing
            ELSE :stale AND julianday(d.updated_at) <= julianday(:cutoff)
        END
      END
      AND NOT EXISTS (
        SELECT 1 FROM (
            SELECT id FROM activities WHERE deal_id = d.id
            UNION ALL
            SELECT activity_id FROM activity_links
            WHERE entity_type = 'deal' AND entity_id = d.id AND deleted_at IS NULL
        ) refs CROSS JOIN activities a ON a.id = refs.id
        WHERE a.deleted_at IS NULL
          AND (a.completed = 0 OR (:stale AND julianday(a.updated_at) > julianday(:cutoff)))
      )
      AND NOT EXISTS (
        SELECT 1 FROM audit_log
        WHERE entity_type = 'seller_rule' AND entity_id = d.source_key
          AND action = 'confirm'
      )
    ORDER BY CASE WHEN :closing THEN d.expected_close ELSE d.updated_at END, d.id
    LIMIT :limit
"#
    )
}

const AVAILABLE_CONTACTS: &str = r#"
    WITH available AS (
        SELECT c.id, c.created_at, c.updated_at, c.lifecycle, c.contact_type,
               trim(c.email) AS email, trim(c.phone) AS phone,
               coalesce(nullif(trim(c.first_name || ' ' || c.last_name), ''),
                        nullif(trim(c.org_name), ''), nullif(trim(c.email), ''),
                        nullif(trim(c.phone), ''), c.id) AS name
        FROM contacts c
        WHERE c.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM (
                SELECT id FROM activities WHERE contact_id = c.id
                UNION ALL
                SELECT activity_id FROM activity_links
                WHERE entity_type = 'contact' AND entity_id = c.id AND deleted_at IS NULL
            ) refs CROSS JOIN activities a ON a.id = refs.id
            WHERE a.deleted_at IS NULL AND a.completed = 0
          )
    )
"#;

const LEADS: &str = r#"
    SELECT json_array('lead', c.id, c.updated_at), c.name, c.id, NULL, NULL, NULL
    FROM available c
    WHERE c.contact_type = 'person' AND c.lifecycle = 'lead'
      AND NOT EXISTS (
        SELECT 1 FROM audit_log
        WHERE entity_type = 'seller_rule' AND entity_id = json_array('lead', c.id, c.updated_at)
          AND action = 'confirm'
      )
    ORDER BY c.created_at, c.id
    LIMIT :limit
"#;

// Each matching email or phone group has one imported anchor. A field shared by
// thousands of rows therefore produces linear work after sorting, never all pairs.
const DUPLICATES: &str = r#"
    , provenance AS (
        SELECT id, email, phone, CASE WHEN EXISTS (
            SELECT 1 FROM audit_log
            WHERE entity_type = 'contact' AND entity_id = c.id AND actor_type = :import
              AND action IN ('import_row', 'import_row_merge')
        ) THEN id END AS imported_id
        FROM available c WHERE email <> '' OR phone <> ''
    ), identities AS (
        SELECT id, imported_id, 'email' AS field, email AS value FROM provenance WHERE email <> ''
        UNION ALL
        SELECT id, imported_id, 'phone', phone FROM provenance WHERE phone <> ''
    ), pairs AS (
        SELECT DISTINCT id, min(imported_id) OVER (PARTITION BY field, value) AS anchor
        FROM identities
    )
    SELECT json_array('pair', a.id, a.updated_at, b.id, b.updated_at), a.name, a.id, NULL, b.id, b.name
    FROM pairs p
    JOIN available a ON a.id = p.anchor
    JOIN available b ON b.id = p.id
    WHERE p.anchor <> p.id
      AND NOT EXISTS (
        SELECT 1 FROM audit_log
        WHERE entity_type = 'seller_rule' AND action = 'confirm'
          AND entity_id = json_array('pair', a.id, a.updated_at, b.id, b.updated_at)
      )
    ORDER BY a.id, b.id
    LIMIT :limit
"#;

fn drafts_at(conn: &Connection, now: DateTime<Local>) -> CrmResult<Vec<SellerRuleDraft>> {
    let enabled = enabled_rules(conn)?;
    if enabled.is_empty() {
        return Ok(Vec::new());
    }
    let today = now.date_naive().to_string();
    let week = (now.date_naive() + Days::new(7)).to_string();
    let cutoff = (now - TimeDelta::days(14)).to_rfc3339();
    let mut ranked = Vec::new();
    for &rule in &enabled {
        let mut stmt = conn.prepare(&match rule {
            SellerRule::LeadWaiting => format!("{AVAILABLE_CONTACTS}{LEADS}"),
            SellerRule::ImportDuplicate => format!("{AVAILABLE_CONTACTS}{DUPLICATES}"),
            _ => deals_query(),
        })?;
        let mut rows = match rule {
            SellerRule::LeadWaiting => stmt.query(named_params! { ":limit": LIMIT })?,
            SellerRule::ImportDuplicate => stmt.query(named_params! {
                ":import": ACTOR_IMPORT, ":limit": LIMIT,
            })?,
            _ => stmt.query(named_params! {
                ":won": rule == SellerRule::WonDeal,
                ":check_close": enabled.contains(&SellerRule::ClosingSoon),
                ":closing": rule == SellerRule::ClosingSoon,
                ":stale": rule == SellerRule::StaleDeal,
                ":today": today, ":week": week, ":cutoff": cutoff, ":limit": LIMIT,
            })?,
        };
        let mut rank = 0;
        while let Some(row) = rows.next()? {
            ranked.push((
                rank,
                SellerRuleDraft {
                    id: String::new(),
                    source_key: row.get(0)?,
                    display_name: row.get(1)?,
                    contact_id: row.get(2)?,
                    deal_id: row.get(3)?,
                    related_contact_id: row.get(4)?,
                    related_name: row.get(5)?,
                    due_date: today.clone(),
                    rule,
                },
            ));
            rank += 1;
        }
    }

    // Round-robin across enabled rules so one busy category cannot hide the rest.
    ranked.sort_by_key(|(rank, _)| *rank);
    let mut drafts: Vec<_> = ranked
        .into_iter()
        .take(LIMIT)
        .map(|(_, draft)| draft)
        .collect();

    // Only the visible batch needs revision checks. Include completed work in
    // the preview ID so logging an interaction while reviewing invalidates it.
    let mut history = conn.prepare(
        "SELECT count(*), max(a.updated_at), max((
            SELECT max(rowid) FROM audit_log
            WHERE entity_type = 'activity' AND entity_id = a.id
        )) FROM (
            SELECT id FROM activities WHERE deal_id = ?1
            UNION SELECT id FROM activities WHERE contact_id IN (?2, ?3)
            UNION SELECT activity_id FROM activity_links
                WHERE entity_type = 'deal' AND entity_id = ?1 AND deleted_at IS NULL
            UNION SELECT activity_id FROM activity_links
                WHERE entity_type = 'contact' AND entity_id IN (?2, ?3) AND deleted_at IS NULL
        ) refs CROSS JOIN activities a ON a.id = refs.id
        WHERE a.deleted_at IS NULL",
    )?;
    for draft in &mut drafts {
        let contact = draft
            .contact_id
            .as_deref()
            .filter(|_| draft.deal_id.is_none());
        let revision = history.query_row(
            params![draft.deal_id, contact, draft.related_contact_id],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<i64>>(2)?,
                ))
            },
        )?;
        draft.id = serde_json::to_string(&(
            draft.rule,
            &today,
            &draft.source_key,
            &draft.contact_id,
            revision,
        ))?;
    }
    Ok(drafts)
}

#[cfg(test)]
mod tests {
    use super::{SellerRule::*, *};
    use crate::{services::NewActivity, utils::uuid::new_uuid};
    use std::{fs, path::PathBuf};

    struct Fixture(PathBuf);

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn fixture() -> (Fixture, CrmCore) {
        let dir = Fixture(std::env::temp_dir().join(format!("900crm-rules-{}", new_uuid())));
        let core = CrmCore::open(&dir.0).unwrap();
        (dir, core)
    }

    fn count(core: &CrmCore, sql: &str) -> i64 {
        core.db.conn.query_row(sql, [], |row| row.get(0)).unwrap()
    }

    fn only_draft(core: &CrmCore) -> SellerRuleDraft {
        let mut drafts = core.list_seller_rule_drafts().unwrap();
        assert_eq!(drafts.len(), 1);
        drafts.pop().unwrap()
    }

    fn rejected(core: &mut CrmCore, id: &str) {
        let before = count(core, "SELECT total_changes()");
        assert!(matches!(
            core.confirm_seller_rule_draft(id, "Review"),
            Err(CrmError::InvalidInput(_))
        ));
        assert_eq!(count(core, "SELECT total_changes()"), before);
    }

    const WON: &str = "
        INSERT INTO contacts (id,first_name,created_at,updated_at) VALUES ('person','Kim','2024-01-01','2024-01-01');
        INSERT INTO deals (id,title,stage,contact_id,created_at,updated_at)
        VALUES ('won','Renewal','Closed Won','person','2024-01-01','2024-01-01');";

    #[test]
    fn rules_are_opt_in_persisted_and_read_only_until_saved_or_confirmed() {
        let (dir, mut core) = fixture();
        core.db.conn.execute_batch(WON).unwrap();
        let before = count(&core, "SELECT total_changes()");
        assert!(core.get_seller_rules().unwrap().is_empty());
        assert!(core.list_seller_rule_drafts().unwrap().is_empty());
        assert!(core.get_setting(SETTING).unwrap().is_none());
        assert!(serde_json::from_str::<SellerRule>("\"send_email\"").is_err());
        assert!(core
            .update_setting(SETTING.into(), "[\"won_deal\"]".into())
            .is_err());
        assert_eq!(count(&core, "SELECT total_changes()"), before);

        let enabled = core.save_seller_rules(vec![WonDeal, WonDeal]).unwrap();
        assert_eq!(enabled, vec![WonDeal]);
        assert_eq!(
            core.get_setting(SETTING).unwrap().unwrap().value,
            r#"["won_deal"]"#
        );
        for table in ["audit_log", "sync_changelog"] {
            assert_eq!(
                count(
                    &core,
                    &format!("SELECT count(*) FROM {table} WHERE entity_id='seller_rules'")
                ),
                1
            );
        }
        drop(core);
        let mut core = CrmCore::open(&dir.0).unwrap();
        let before = count(&core, "SELECT total_changes()");
        assert_eq!(core.get_seller_rules().unwrap(), enabled);
        let draft = only_draft(&core);
        assert_eq!(only_draft(&core).id, draft.id);
        core.save_seller_rules(enabled).unwrap();
        assert_eq!(count(&core, "SELECT total_changes()"), before);
        rejected(&mut core, "unknown");
        assert!(core.confirm_seller_rule_draft(&draft.id, "   ").is_err());
        core.save_seller_rules(vec![]).unwrap();
        rejected(&mut core, &draft.id);
        assert!(core.list_activities().unwrap().is_empty());
    }

    #[test]
    fn all_five_rules_respect_idle_and_calendar_boundaries_and_precedence() {
        let (_dir, mut core) = fixture();
        let now = DateTime::parse_from_rfc3339("2026-03-19T13:00:00Z")
            .unwrap()
            .with_timezone(&Local);
        let today = now.date_naive();
        let cutoff = (now - TimeDelta::days(14)).to_rfc3339();
        core.db.conn.execute(
            "INSERT INTO deals (id,title,stage,expected_close,created_at,updated_at,deleted_at) VALUES
            ('idle','Idle','Proposal',NULL,?1,?1,NULL),
            ('recent','Recent','Lead',NULL,?1,datetime(?1,'+1 second'),NULL),
            ('won','Won','Closed Won',?2,?1,?1,NULL),
            ('lost','Lost','Closed Lost',?2,?1,?1,NULL),
            ('deleted','Gone','Lead',?2,?1,?1,?2),
            ('today','Today','Lead',?2,?1,?1,NULL),
            ('week','Week','Lead',date(?2,'+7 days'),?2,?2,NULL),
            ('later','Later','Lead',date(?2,'+8 days'),?2,?2,NULL),
            ('past','Past','Lead',date(?2,'-1 day'),?2,?2,NULL)",
            params![cutoff, today.to_string()],
        ).unwrap();
        core.db
            .conn
            .execute_batch(
                "INSERT INTO contacts(id,first_name,lifecycle,email,created_at,updated_at) VALUES
            ('lead','Sam','lead','','2020-01-01','2020-01-01'),
            ('a','Lee','customer','lee@example.test','2020-01-01','2020-01-01'),
            ('b','Kim','customer','lee@example.test','2020-01-01','2020-01-01');",
            )
            .unwrap();
        core.record_import_row("contact", "a", true).unwrap();
        core.save_seller_rules(vec![
            StaleDeal,
            WonDeal,
            ImportDuplicate,
            LeadWaiting,
            ClosingSoon,
        ])
        .unwrap();
        let drafts = drafts_at(&core.db.conn, now).unwrap();
        assert!(drafts.iter().all(|d| d.due_date == today.to_string()));
        assert_eq!(
            drafts
                .iter()
                .map(|d| (d.rule, d.display_name.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (StaleDeal, "Idle"),
                (WonDeal, "Won"),
                (ImportDuplicate, "Lee"),
                (LeadWaiting, "Sam"),
                (ClosingSoon, "Today"),
                (ClosingSoon, "Week")
            ]
        );
    }

    #[test]
    fn imported_stage_aliases_match_the_pipeline_without_rewriting_custom_labels() {
        let (_dir, mut core) = fixture();
        core.save_seller_rules(vec![StaleDeal, WonDeal, ClosingSoon])
            .unwrap();
        let now = Local::now();
        core.db
            .conn
            .execute(
                "INSERT INTO deals (id,title,stage,created_at,updated_at,expected_close) VALUES
             ('a','Lead','lead','2000-01-01','2000-01-01',NULL),
             ('b','Spaced win','closed won','2000-01-01','2000-01-01',?1),
             ('c','Compact win',char(9)||'ClosedWon ','2000-01-01','2000-01-01',NULL),
             ('d','Spaced loss',' CLOSED LOST ','2000-01-01','2000-01-01',NULL),
             ('e','Compact loss','ClosedLost','2000-01-01','2000-01-01',?1),
             ('f','Custom','Closed Won Pending','2000-01-01','2000-01-01',?1)",
                [now.date_naive().to_string()],
            )
            .unwrap();
        let drafts = drafts_at(&core.db.conn, now).unwrap();
        assert_eq!(
            drafts
                .iter()
                .map(|d| (d.rule, d.display_name.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (StaleDeal, "Lead"),
                (WonDeal, "Spaced win"),
                (ClosingSoon, "Custom"),
                (WonDeal, "Compact win")
            ]
        );
        assert_eq!(core.get_deal("f").unwrap().stage, "Closed Won Pending");
        assert_eq!(core.get_deal("b").unwrap().stage, "closed won");
    }

    #[test]
    fn pending_direct_or_normalized_links_and_recent_completed_activity_prevent_stale_follow_up() {
        let (_dir, mut core) = fixture();
        core.save_seller_rules(vec![StaleDeal, LeadWaiting])
            .unwrap();
        core.db.conn.execute_batch(
            "INSERT INTO deals (id,title,created_at,updated_at) VALUES ('d','Idle','2000-01-01','2000-01-01');
             INSERT INTO contacts (id,lifecycle,created_at,updated_at) VALUES ('c','lead','2000-01-01','2000-01-01');"
        ).unwrap();
        let old = core.list_seller_rule_drafts().unwrap();
        assert_eq!(old.len(), 2);
        let activity = core
            .create_activity(
                "call".into(),
                "Call".into(),
                None,
                None,
                Some("c".into()),
                Some("d".into()),
            )
            .unwrap();
        core.db
            .conn
            .execute_batch(
                "UPDATE activities SET contact_id=NULL;
             UPDATE activity_links SET deleted_at='2024-01-01' WHERE entity_type='deal';",
            )
            .unwrap();
        assert!(core.list_seller_rule_drafts().unwrap().is_empty());
        for draft in &old {
            rejected(&mut core, &draft.id);
        }
        core.mark_activity_complete(&activity.id).unwrap();
        assert_eq!(only_draft(&core).rule, LeadWaiting);
        for draft in &old {
            rejected(&mut core, &draft.id);
        }
        core.delete_activity(&activity.id).unwrap();
        assert_eq!(core.list_seller_rule_drafts().unwrap().len(), 2);
    }

    #[test]
    fn stale_review_after_linked_activity_or_source_change_must_be_refreshed() {
        let (_dir, mut core) = fixture();
        core.db.conn.execute_batch(WON).unwrap();
        core.save_seller_rules(vec![WonDeal]).unwrap();
        let initial = only_draft(&core);
        let activity = core
            .create_activity_with_context(NewActivity {
                activity_type: "call".into(),
                title: "Called".into(),
                completed: true,
                deal_id: initial.deal_id.clone(),
                ..Default::default()
            })
            .unwrap();
        rejected(&mut core, &initial.id);
        let after_call = only_draft(&core);
        core.update_activity(
            &activity.id,
            None,
            Some("Updated".into()),
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        // Even writes sharing one clock tick have distinct audit entries.
        core.db
            .conn
            .execute(
                "UPDATE activities SET updated_at = ?1 WHERE id = ?2",
                params![activity.updated_at, activity.id],
            )
            .unwrap();
        rejected(&mut core, &after_call.id);
        let after_edit = only_draft(&core);
        core.move_deal_stage("won", "Closed Lost", None).unwrap();
        rejected(&mut core, &after_edit.id);
        assert!(core.list_seller_rule_drafts().unwrap().is_empty());
    }

    #[test]
    fn approvals_only_apply_to_the_reviewed_day_and_record() {
        let (_dir, mut core) = fixture();
        core.save_seller_rules(vec![StaleDeal, ClosingSoon, LeadWaiting])
            .unwrap();
        let today = Local::now().date_naive().to_string();
        core.db
            .conn
            .execute(
                "INSERT INTO deals (id,title,created_at,updated_at,expected_close) VALUES
                ('d','Idle','2000-01-01','2000-01-01',NULL),
                ('e','Closing',?1,?1,?1)",
                [&today],
            )
            .unwrap();
        core.db
            .conn
            .execute_batch(
                "INSERT INTO contacts (id,lifecycle,created_at,updated_at)
             VALUES ('c','lead','2000-01-01','2000-01-01')",
            )
            .unwrap();
        let yesterday = drafts_at(&core.db.conn, Local::now() - Days::new(1)).unwrap();
        for draft in yesterday {
            rejected(&mut core, &draft.id);
        }
        let drafts = core.list_seller_rule_drafts().unwrap();
        assert_eq!(drafts.len(), 3);
        for draft in drafts {
            let task = core.confirm_seller_rule_draft(&draft.id, "Review").unwrap();
            assert_eq!(task.contact_id, draft.contact_id);
            assert_eq!(task.deal_id, draft.deal_id);
            assert_eq!(task.due_date.as_deref(), Some(today.as_str()));
            core.mark_activity_complete(&task.id).unwrap();
        }
        assert!(core.list_seller_rule_drafts().unwrap().is_empty());
        assert_eq!(core.list_activities().unwrap().len(), 3);
    }

    #[test]
    fn completed_stale_reminder_does_not_hide_a_later_closing_window() {
        let (_dir, mut core) = fixture();
        core.save_seller_rules(vec![StaleDeal, ClosingSoon])
            .unwrap();
        let now = Local::now();
        let close = (now.date_naive() + Days::new(16)).to_string();
        core.db
            .conn
            .execute(
                "INSERT INTO deals (id,title,created_at,updated_at,expected_close)
             VALUES ('d','Open','2000-01-01','2000-01-01',?1)",
                [close],
            )
            .unwrap();
        let stale = only_draft(&core);
        assert_eq!(stale.rule, StaleDeal);
        let task = core
            .confirm_seller_rule_draft(&stale.id, "Follow up")
            .unwrap();
        let closing = now + TimeDelta::days(10);
        assert!(drafts_at(&core.db.conn, closing).unwrap().is_empty());
        core.mark_activity_complete(&task.id).unwrap();
        let drafts = drafts_at(&core.db.conn, closing).unwrap();
        assert_eq!(drafts.len(), 1);
        assert_eq!(drafts[0].rule, ClosingSoon);
        assert_eq!(drafts[0].deal_id, stale.deal_id);
        // Once the window passes, the same stale revision stays acknowledged.
        assert!(drafts_at(&core.db.conn, now + TimeDelta::days(20))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn confirmed_task_records_both_links_and_suppresses_replay_until_source_changes() {
        let (dir, mut core) = fixture();
        core.db.conn.execute_batch(WON).unwrap();
        core.save_seller_rules(vec![WonDeal]).unwrap();
        let draft = only_draft(&core);
        let task = core
            .confirm_seller_rule_draft(&draft.id, "  Ring kunden  ")
            .unwrap();
        assert_eq!(task.title, "Ring kunden");
        assert_eq!(task.activity_type, "task");
        assert_eq!(task.description, "");
        assert_eq!(task.due_date.as_deref(), Some(draft.due_date.as_str()));
        assert!(!task.completed);
        assert_eq!(task.contact_id.as_deref(), Some("person"));
        assert_eq!(task.deal_id.as_deref(), Some("won"));
        assert_eq!(core.list_activity_links(&task.id).unwrap().len(), 2);
        for table in ["audit_log", "sync_changelog"] {
            assert_eq!(
                count(
                    &core,
                    &format!("SELECT count(*) FROM {table} WHERE entity_type='activity'")
                ),
                1
            );
            assert_eq!(
                count(
                    &core,
                    &format!("SELECT count(*) FROM {table} WHERE entity_type='activity_link'")
                ),
                2
            );
        }
        rejected(&mut core, &draft.id);
        core.mark_activity_complete(&task.id).unwrap();
        drop(core);
        let mut core = CrmCore::open(&dir.0).unwrap();
        rejected(&mut core, &draft.id);
        assert!(drafts_at(&core.db.conn, Local::now() + Days::new(1))
            .unwrap()
            .is_empty());
        core.move_deal_stage("won", "Proposal", None).unwrap();
        core.move_deal_stage("won", "Closed Won", None).unwrap();
        assert_ne!(only_draft(&core).id, draft.id);
        rejected(&mut core, &draft.id);
        assert_eq!(core.list_activities().unwrap().len(), 1);
    }

    #[test]
    fn duplicate_review_requires_import_provenance_links_both_contacts_and_never_merges() {
        let (_dir, mut core) = fixture();
        core.save_seller_rules(vec![ImportDuplicate]).unwrap();
        core.db
            .conn
            .execute_batch(
                "INSERT INTO contacts(id,first_name,email,phone,created_at,updated_at) VALUES
            ('a','Alex',' a@example.test ','123','2020-01-01','2020-01-01'),
            ('b','Bo','a@example.test',' 123 ','2020-01-01','2020-01-01'),
            ('c','Cam','','','2020-01-01','2020-01-01');",
            )
            .unwrap();
        core.record_import_row("contact", "c", false).unwrap();
        assert!(core.list_seller_rule_drafts().unwrap().is_empty());
        core.record_import_row("contact", "b", false).unwrap();
        let draft = only_draft(&core);
        assert_eq!(draft.display_name, "Bo");
        assert_eq!(draft.related_name.as_deref(), Some("Alex"));
        let task = core
            .confirm_seller_rule_draft(&draft.id, "Review both records")
            .unwrap();
        let links = core.list_activity_links(&task.id).unwrap();
        assert_eq!(links.len(), 2);
        for id in ["a", "b"] {
            assert!(links.iter().any(|link| link.entity_id == id));
            assert_eq!(core.get_contact(id).unwrap().updated_at, "2020-01-01");
        }
        core.mark_activity_complete(&task.id).unwrap();
        assert!(core.list_seller_rule_drafts().unwrap().is_empty());
        core.db
            .conn
            .execute_batch("UPDATE contacts SET email='', updated_at='2021-01-01' WHERE id='a'")
            .unwrap();
        let phone_only = only_draft(&core);
        rejected(&mut core, &draft.id);
        core.delete_contact("a").unwrap();
        rejected(&mut core, &phone_only.id);
    }

    #[test]
    fn failed_confirmation_audit_rolls_back_task_links_and_all_history() {
        let (_dir, mut core) = fixture();
        core.db.conn.execute_batch(WON).unwrap();
        core.save_seller_rules(vec![WonDeal]).unwrap();
        let draft = only_draft(&core);
        core.db.conn.execute_batch(
            "CREATE TEMP TRIGGER fail_confirmation BEFORE INSERT ON audit_log
             WHEN NEW.entity_type='seller_rule' BEGIN SELECT RAISE(ABORT,'late confirmation failure'); END;"
        ).unwrap();
        let result = core
            .confirm_seller_rule_draft(&draft.id, "Review")
            .unwrap_err();
        assert!(result.to_string().contains("late confirmation failure"));
        for table in ["activities", "activity_links"] {
            assert_eq!(count(&core, &format!("SELECT count(*) FROM {table}")), 0);
        }
        for table in ["audit_log", "sync_changelog"] {
            assert_eq!(
                count(
                    &core,
                    &format!("SELECT count(*) FROM {table} WHERE entity_type <> 'setting'")
                ),
                0
            );
        }
        assert_eq!(only_draft(&core).id, draft.id);
    }

    #[test]
    fn one_large_duplicate_group_cannot_hide_other_rules_or_exceed_the_batch_limit() {
        let (_dir, mut core) = fixture();
        core.db.conn.execute_batch(WON).unwrap();
        core.db
            .conn
            .execute_batch(
                "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i < 1000)
             INSERT INTO contacts(id,first_name,email,created_at,updated_at)
             SELECT 'c'||i, 'Person '||i, 'shared@example.test','2000-01-01','2000-01-01' FROM n;",
            )
            .unwrap();
        core.record_import_row("contact", "c1", false).unwrap();
        core.save_seller_rules(vec![WonDeal, ImportDuplicate])
            .unwrap();
        let drafts = core.list_seller_rule_drafts().unwrap();
        assert_eq!(drafts.len(), LIMIT);
        assert_eq!(drafts[0].rule, WonDeal);
        assert!(drafts[1..]
            .iter()
            .all(|draft| draft.contact_id.as_deref() == Some("c1")));
    }
}
