//! Reporting metrics queries for pipeline conversion and activity funnels.
//!
//! This module exposes lightweight aggregate queries used by analytics/reporting
//! endpoints. Queries are read-only and designed to stay efficient on older
//! hardware by relying on indexed columns and grouped scans.

use std::collections::HashMap;

use chrono::Local;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::storage::{
    activities::{ActivityDueWindow, CLASSIFIED_ACTIVITY_DUES},
    deals::{self, PipelineSummary},
};
use crate::utils::{datetime::now_iso8601, errors::CrmResult};

const CANONICAL_STAGES: [&str; 6] = [
    "Lead",
    "Qualified",
    "Proposal",
    "Negotiation",
    "Closed Won",
    "Closed Lost",
];

/// Match the desktop's known import aliases after JavaScript-style trimming.
/// Preserve every other stage verbatim. Only pass trusted SQL column names.
pub(crate) fn canonical_stage_sql(column: &str) -> String {
    format!(
        r#"CASE lower(trim({column}, char(
            9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,
            8199,8200,8201,8202,8232,8233,8239,8287,12288,65279
        )))
            WHEN 'lead' THEN 'Lead'
            WHEN 'qualified' THEN 'Qualified'
            WHEN 'proposal' THEN 'Proposal'
            WHEN 'negotiation' THEN 'Negotiation'
            WHEN 'closed won' THEN 'Closed Won'
            WHEN 'closedwon' THEN 'Closed Won'
            WHEN 'closed lost' THEN 'Closed Lost'
            WHEN 'closedlost' THEN 'Closed Lost'
            ELSE {column} END"#
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipelineStageMetric {
    pub stage: String,
    pub count: i64,
    pub total_value: f64,
    pub weighted_value: f64,
    pub stage_share: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StageTransitionMetric {
    pub from_stage: String,
    pub to_stage: String,
    /// Distinct undeleted deals observed at the origin since tracking began.
    pub from_count: i64,
    /// The subset that moved directly from the origin to this destination.
    pub to_count: i64,
    /// Fraction in [0, 1], or zero when no deals were observed at the origin.
    pub ratio: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipelineConversionReport {
    pub generated_at: String,
    pub total_deals: i64,
    pub open_deals: i64,
    pub closed_won: i64,
    pub closed_lost: i64,
    pub overall_win_rate: f64,
    pub stage_metrics: Vec<PipelineStageMetric>,
    pub transition_metrics: Vec<StageTransitionMetric>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityTypeMetric {
    pub activity_type: String,
    pub total: i64,
    pub completed: i64,
    pub pending: i64,
    pub overdue: i64,
    pub completion_rate: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityDueBuckets {
    pub overdue: i64,
    pub due_today: i64,
    pub due_next_7_days: i64,
    pub due_later: i64,
    pub no_due_date: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityFunnelReport {
    pub generated_at: String,
    pub total_activities: i64,
    pub completed_activities: i64,
    pub pending_activities: i64,
    pub overdue_activities: i64,
    pub completion_rate: f64,
    pub overdue_rate: f64,
    pub by_type: Vec<ActivityTypeMetric>,
    pub due_buckets: ActivityDueBuckets,
}

pub fn get_pipeline_conversion_report(conn: &Connection) -> CrmResult<PipelineConversionReport> {
    // Keep current totals and all five historical rates on one read snapshot,
    // including when another local process is editing the same workspace.
    let snapshot = conn
        .is_autocommit()
        .then(|| conn.unchecked_transaction())
        .transpose()?;
    let summaries = deals::get_pipeline_summary(conn)?;
    let transition_metrics = stage_transitions(conn)?;
    if let Some(snapshot) = snapshot {
        snapshot.commit()?;
    }

    let mut summary_by_stage: HashMap<String, PipelineSummary> = summaries
        .into_iter()
        .map(|summary| (summary.stage.clone(), summary))
        .collect();

    let mut stage_metrics: Vec<PipelineStageMetric> = CANONICAL_STAGES
        .iter()
        .map(|stage| {
            summary_by_stage.remove(*stage).unwrap_or(PipelineSummary {
                stage: (*stage).to_string(),
                count: 0,
                total_value: 0.0,
                weighted_value: 0.0,
            })
        })
        .map(|summary| PipelineStageMetric {
            stage: summary.stage,
            count: summary.count,
            total_value: summary.total_value,
            weighted_value: summary.weighted_value,
            stage_share: 0.0,
        })
        .collect();

    let mut extra_stage_metrics: Vec<PipelineStageMetric> = summary_by_stage
        .into_values()
        .map(|summary| PipelineStageMetric {
            stage: summary.stage,
            count: summary.count,
            total_value: summary.total_value,
            weighted_value: summary.weighted_value,
            stage_share: 0.0,
        })
        .collect();

    extra_stage_metrics.sort_by(|a, b| a.stage.cmp(&b.stage));
    stage_metrics.extend(extra_stage_metrics);

    let total_deals: i64 = stage_metrics.iter().map(|metric| metric.count).sum();
    for metric in &mut stage_metrics {
        metric.stage_share = if total_deals > 0 {
            metric.count as f64 / total_deals as f64
        } else {
            0.0
        };
    }

    let count_for = |stage_name: &str| -> i64 {
        stage_metrics
            .iter()
            .find(|metric| metric.stage == stage_name)
            .map(|metric| metric.count)
            .unwrap_or(0)
    };

    let closed_won = count_for("Closed Won");
    let closed_lost = count_for("Closed Lost");
    let open_deals = (total_deals - closed_won - closed_lost).max(0);

    let overall_win_rate = if closed_won + closed_lost > 0 {
        closed_won as f64 / (closed_won + closed_lost) as f64
    } else {
        0.0
    };

    Ok(PipelineConversionReport {
        generated_at: now_iso8601(),
        total_deals,
        open_deals,
        closed_won,
        closed_lost,
        overall_win_rate,
        stage_metrics,
        transition_metrics,
    })
}

fn stage_transitions(conn: &Connection) -> CrmResult<Vec<StageTransitionMetric>> {
    let transition_pairs = [
        ("Lead", "Qualified"),
        ("Qualified", "Proposal"),
        ("Proposal", "Negotiation"),
        ("Negotiation", "Closed Won"),
        ("Negotiation", "Closed Lost"),
    ];

    // Each observed deal contributes at most one vote per pair, even after a
    // regression and a second conversion. A skip never implies a direct move.
    let mut statement = conn.prepare(
        r#"
        SELECT COUNT(*), COUNT(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM deal_stage_history movement
            WHERE movement.deal_id = visits.deal_id
              AND movement.from_stage = ?1 AND movement.to_stage = ?2
        ))
        FROM (
            SELECT DISTINCT deal_id FROM deal_stage_history WHERE to_stage = ?1
        ) visits
        JOIN deals d ON d.id = visits.deal_id
        WHERE d.deleted_at IS NULL
        "#,
    )?;
    transition_pairs
        .into_iter()
        .map(|(from_stage, to_stage)| {
            let (from_count, to_count): (i64, i64) = statement
                .query_row([from_stage, to_stage], |row| Ok((row.get(0)?, row.get(1)?)))?;
            let ratio = if from_count > 0 {
                to_count as f64 / from_count as f64
            } else {
                0.0
            };

            Ok(StageTransitionMetric {
                from_stage: from_stage.to_string(),
                to_stage: to_stage.to_string(),
                from_count,
                to_count,
                ratio,
            })
        })
        .collect()
}

pub fn get_activity_funnel_report(conn: &Connection) -> CrmResult<ActivityFunnelReport> {
    get_activity_funnel_report_at(conn, &ActivityDueWindow::at(Local::now())?)
}

fn get_activity_funnel_report_at(
    conn: &Connection,
    window: &ActivityDueWindow,
) -> CrmResult<ActivityFunnelReport> {
    let row = conn.query_row(
        &format!(
            r#"
        {CLASSIFIED_ACTIVITY_DUES}
        SELECT
            COUNT(*) AS total,
            COUNT(CASE WHEN completed = 1 THEN 1 END) AS completed,
            COUNT(CASE WHEN due_bucket = 'overdue' THEN 1 END) AS overdue,
            COUNT(CASE WHEN due_bucket = 'today' THEN 1 END) AS due_today,
            COUNT(CASE WHEN due_bucket = 'next_7_days' THEN 1 END) AS due_next_7_days,
            COUNT(CASE WHEN due_bucket = 'later' THEN 1 END) AS due_later,
            COUNT(CASE WHEN due_bucket = 'unscheduled' THEN 1 END) AS no_due_date
        FROM classified
        "#
        ),
        window.params(),
        |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, i64>(6)?,
            ))
        },
    )?;

    let total_activities = row.0;
    let completed_activities = row.1;
    let overdue_activities = row.2;
    let pending_activities = (total_activities - completed_activities - overdue_activities).max(0);

    let completion_rate = if total_activities > 0 {
        completed_activities as f64 / total_activities as f64
    } else {
        0.0
    };

    let overdue_rate = if total_activities > 0 {
        overdue_activities as f64 / total_activities as f64
    } else {
        0.0
    };

    let due_buckets = ActivityDueBuckets {
        overdue: row.2,
        due_today: row.3,
        due_next_7_days: row.4,
        due_later: row.5,
        no_due_date: row.6,
    };

    let mut stmt = conn.prepare(&format!(
        r#"
        {CLASSIFIED_ACTIVITY_DUES}
        SELECT
            activity_type,
            COUNT(*) AS total,
            COUNT(CASE WHEN completed = 1 THEN 1 END) AS completed,
            COUNT(CASE WHEN due_bucket = 'overdue' THEN 1 END) AS overdue
        FROM classified
        GROUP BY activity_type
        ORDER BY total DESC, activity_type ASC
        "#
    ))?;

    let rows = stmt.query_map(window.params(), |row| {
        let total = row.get::<_, i64>(1)?;
        let completed = row.get::<_, i64>(2)?;
        let overdue = row.get::<_, i64>(3)?;
        let pending = (total - completed - overdue).max(0);

        Ok(ActivityTypeMetric {
            activity_type: row.get(0)?,
            total,
            completed,
            pending,
            overdue,
            completion_rate: if total > 0 {
                completed as f64 / total as f64
            } else {
                0.0
            },
        })
    })?;

    let by_type = rows.collect::<Result<_, _>>()?;

    Ok(ActivityFunnelReport {
        generated_at: window.generated_at.clone(),
        total_activities,
        completed_activities,
        pending_activities,
        overdue_activities,
        completion_rate,
        overdue_rate,
        by_type,
        due_buckets,
    })
}

#[cfg(test)]
mod tests {
    use super::{get_activity_funnel_report_at, ActivityDueWindow, CLASSIFIED_ACTIVITY_DUES};
    use crate::storage::activities::{get_activity_stats_counts_at, register_due_instant_function};
    use chrono::{DateTime, FixedOffset, TimeDelta, TimeZone, Utc};
    use rusqlite::{params, Connection};

    fn assert_activity_due_buckets(now: DateTime<FixedOffset>) {
        let conn = Connection::open_in_memory().unwrap();
        register_due_instant_function(&conn).unwrap();
        conn.execute_batch(
            "CREATE TABLE activities (
                id TEXT, activity_type TEXT, due_date TEXT, completed INTEGER, deleted_at TEXT
            )",
        )
        .unwrap();

        let timezone = now.timezone();
        let local = |day, hour, minute, seconds| {
            timezone
                .with_ymd_and_hms(2026, 3, day, hour, minute, seconds)
                .unwrap()
                .with_timezone(&Utc)
                .to_rfc3339()
        };
        let earlier = (now - TimeDelta::milliseconds(1)).to_rfc3339();
        let at_now = now.to_rfc3339();
        let today_late = local(8, 23, 59, 59);
        let tomorrow = local(9, 0, 0, 0);
        let last_next_week = local(15, 23, 59, 59);
        let later = local(16, 0, 0, 0);

        let rows = [
            (
                "01-date-overdue",
                Some("2026-03-07"),
                0,
                None,
                Some("overdue"),
            ),
            (
                "02-timed-overdue",
                Some(earlier.as_str()),
                0,
                None,
                Some("overdue"),
            ),
            ("03-date-today", Some("2026-03-08"), 0, None, Some("today")),
            ("04-at-now", Some(at_now.as_str()), 0, None, Some("today")),
            (
                "05-last-today",
                Some(today_late.as_str()),
                0,
                None,
                Some("today"),
            ),
            (
                "06-tomorrow",
                Some(tomorrow.as_str()),
                0,
                None,
                Some("next_7_days"),
            ),
            (
                "07-last-next-week",
                Some(last_next_week.as_str()),
                0,
                None,
                Some("next_7_days"),
            ),
            (
                "08-date-next-week",
                Some("2026-03-15"),
                0,
                None,
                Some("next_7_days"),
            ),
            ("09-later", Some(later.as_str()), 0, None, Some("later")),
            ("10-date-later", Some("2026-03-16"), 0, None, Some("later")),
            ("11-no-date", None, 0, None, Some("unscheduled")),
            (
                "12-invalid-date",
                Some("invalid"),
                0,
                None,
                Some("unscheduled"),
            ),
            ("13-completed", Some("2026-03-07"), 1, None, None),
            ("14-deleted", Some("2026-03-07"), 0, Some("deleted"), None),
        ];
        for (id, due_date, completed, deleted_at, _) in rows {
            conn.execute(
                "INSERT INTO activities VALUES (?1, 'call', ?2, ?3, ?4)",
                params![id, due_date, completed, deleted_at],
            )
            .unwrap();
        }

        let window = ActivityDueWindow::at(now).unwrap();
        let mut stmt = conn
            .prepare(&format!(
                "{CLASSIFIED_ACTIVITY_DUES} SELECT id, due_bucket FROM classified ORDER BY id"
            ))
            .unwrap();
        let classified = stmt
            .query_map(window.params(), |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        let expected = rows
            .into_iter()
            .filter(|(_, _, _, deleted_at, _)| deleted_at.is_none())
            .map(|(id, _, _, _, bucket)| (id.to_string(), bucket.map(str::to_string)))
            .collect::<Vec<_>>();
        assert_eq!(classified, expected);

        let report = get_activity_funnel_report_at(&conn, &window).unwrap();
        let buckets = report.due_buckets;
        assert_eq!(report.total_activities, 13);
        assert_eq!(report.completed_activities, 1);
        assert_eq!(report.pending_activities, 10);
        assert_eq!(report.overdue_activities, 2);
        assert_eq!(report.by_type[0].overdue, 2);
        assert_eq!(buckets.overdue, 2);
        assert_eq!(buckets.due_today, 3);
        assert_eq!(buckets.due_next_7_days, 3);
        assert_eq!(buckets.due_later, 2);
        assert_eq!(buckets.no_due_date, 2);

        let dashboard = get_activity_stats_counts_at(&conn, &window).unwrap();
        assert_eq!(dashboard.overdue, buckets.overdue);
        assert_eq!(dashboard.due_today, buckets.due_today);
    }

    #[test]
    fn activity_buckets_are_exclusive_just_after_midnight_east_of_utc() {
        assert_activity_due_buckets(
            DateTime::parse_from_rfc3339("2026-03-08T00:30:00+05:30").unwrap(),
        );
    }

    #[test]
    fn activity_buckets_are_exclusive_just_before_midnight_west_of_utc() {
        assert_activity_due_buckets(
            DateTime::parse_from_rfc3339("2026-03-08T23:30:00-07:00").unwrap(),
        );
    }

    #[test]
    fn original_activity_due_regressions() {
        for (now, due, overdue, today) in [
            ("2026-12-13T12:00:00Z", "2026-12-13T11:00:00Z", 1, 0),
            ("2026-12-13T00:15:00+01:00", "2026-12-13T08:00:00Z", 0, 1),
            ("2026-12-13T21:30:00-08:00", "2026-12-14T04:30:00Z", 1, 0),
        ] {
            let conn = Connection::open_in_memory().unwrap();
            register_due_instant_function(&conn).unwrap();
            conn.execute_batch(
                "CREATE TABLE activities (
                    activity_type TEXT, due_date TEXT, completed INTEGER, deleted_at TEXT
                )",
            )
            .unwrap();
            conn.execute("INSERT INTO activities VALUES ('call', ?1, 0, NULL)", [due])
                .unwrap();
            let window = ActivityDueWindow::at(DateTime::parse_from_rfc3339(now).unwrap()).unwrap();
            let result = get_activity_funnel_report_at(&conn, &window)
                .unwrap()
                .due_buckets;
            assert_eq!(result.overdue, overdue, "now={now}, due={due}");
            assert_eq!(result.due_today, today, "now={now}, due={due}");
            assert_eq!(
                result.due_next_7_days + result.due_later + result.no_due_date,
                0
            );
            println!(
                "now={now} due={due} overdue={} today={}",
                result.overdue, result.due_today
            );
        }
    }
}
