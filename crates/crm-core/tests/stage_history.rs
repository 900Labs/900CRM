use std::{fs, path::PathBuf};

use crm_core::{storage::Database, utils::uuid::new_uuid, CrmCore};
use rusqlite::Connection;

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("900crm-stage-history-{}", new_uuid())))
    }

    fn connection(&self) -> Connection {
        Connection::open(self.0.join(Database::database_filename())).unwrap()
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn assert_rates(core: &CrmCore, expected: [(i64, i64); 5]) {
    let report = core.get_pipeline_conversion_report().unwrap();
    assert_eq!(report.transition_metrics.len(), expected.len());
    for (metric, (observed, moved)) in report.transition_metrics.iter().zip(expected) {
        assert_eq!(
            (metric.from_count, metric.to_count),
            (observed, moved),
            "{metric:?}"
        );
        assert!((0.0..=1.0).contains(&metric.ratio));
        assert_eq!(metric.ratio, moved as f64 / observed.max(1) as f64);
    }
}

#[test]
fn conversions_count_distinct_direct_moves_even_after_loss_and_reopening() {
    let workspace = Workspace::new();
    let mut core = CrmCore::open(&workspace.0).unwrap();
    assert_rates(&core, [(0, 0); 5]);
    let path = workspace.0.join("deals.csv");
    fs::write(
        &path,
        "title,stage\nTracked,Lead\nSkip,Lead\nLost,Lead\nImported,Qualified\nLate,Closed Won\n",
    )
    .unwrap();
    assert_eq!(
        core.import_deals_csv(path.to_str().unwrap())
            .unwrap()
            .created,
        5
    );
    let deals = core.list_deals().unwrap();
    let id = |title| {
        deals
            .iter()
            .find(|deal| deal.title == title)
            .unwrap()
            .id
            .as_str()
    };
    assert_rates(&core, [(3, 0), (1, 0), (0, 0), (0, 0), (0, 0)]);

    core.update_deal(
        id("Tracked"),
        Some("Edited".into()),
        None,
        None,
        Some("Qualified".into()),
        None,
        None,
        None,
        None,
        None,
    )
    .unwrap();
    assert_rates(&core, [(3, 1), (2, 0), (0, 0), (0, 0), (0, 0)]);
    for stage in [
        "Qualified",
        "Lead",
        "Qualified",
        "Proposal",
        "Negotiation",
        "Closed Lost",
        "Negotiation",
        "Closed Won",
    ] {
        core.move_deal_stage(id("Tracked"), stage, None).unwrap();
    }
    core.set_deal_owner(id("Tracked"), Some("Owner")).unwrap();
    core.move_deal_stage(id("Skip"), "Proposal", None).unwrap();
    core.move_deal_stage(id("Skip"), "Closed Won", None)
        .unwrap();
    core.move_deal_stage(id("Lost"), "Closed Lost", None)
        .unwrap();
    drop(core);

    let mut core = CrmCore::open(&workspace.0).unwrap();
    let observations: i64 = workspace
        .connection()
        .query_row(
            "SELECT COUNT(*) FROM deal_stage_history WHERE deal_id = ?1",
            [id("Tracked")],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(observations, 9); // Initial stage and eight actual changes.
    assert_rates(&core, [(3, 1), (2, 1), (2, 1), (1, 1), (1, 1)]);
    let report = core.get_pipeline_conversion_report().unwrap();
    assert_eq!(
        (report.open_deals, report.closed_won, report.closed_lost),
        (1, 3, 1)
    );
    assert_eq!(report.overall_win_rate, 0.75);
    assert_eq!(report.stage_metrics[0].count, 0);

    core.delete_deal(id("Tracked")).unwrap();
    assert_rates(&core, [(2, 0), (1, 0), (1, 0), (0, 0), (0, 0)]);
}

#[test]
fn import_aliases_share_canonical_rates_without_rewriting_deals_or_custom_stages() {
    let workspace = Workspace::new();
    let mut core = CrmCore::open(&workspace.0).unwrap();
    let path = workspace.0.join("aliases.csv");
    fs::write(
        &path,
        "title,stage,value\nStart,lead,1\nWon,closed won,12\nAlso won,ClosedWon,8\nLost,ClosedLost,4\nCustom,Lead review,99\n",
    ).unwrap();
    assert_eq!(
        core.import_deals_csv(path.to_str().unwrap())
            .unwrap()
            .created,
        5
    );
    let deals = core.list_deals().unwrap();
    let start = deals.iter().find(|deal| deal.title == "Start").unwrap();
    assert_eq!(start.stage, "lead");
    let report = core.get_pipeline_conversion_report().unwrap();
    assert_eq!(
        (report.open_deals, report.closed_won, report.closed_lost),
        (2, 2, 1)
    );
    assert_eq!(report.overall_win_rate, 2.0 / 3.0);
    assert_eq!(report.stage_metrics.len(), 7);
    assert_eq!(report.stage_metrics[0].count, 1);
    assert_eq!(report.stage_metrics[4].total_value, 20.0);
    assert_eq!(report.stage_metrics[6].stage, "Lead review");
    assert_eq!(report.stage_metrics[6].total_value, 99.0);
    assert_rates(&core, [(1, 0), (0, 0), (0, 0), (0, 0), (0, 0)]);
    let dashboard = core.get_dashboard_stats().unwrap();
    assert_eq!(dashboard.active_deals, report.open_deals);
    assert_eq!(dashboard.win_rate, report.overall_win_rate);
    assert_eq!(dashboard.pipeline_value_by_currency.len(), 1);
    let active = &dashboard.pipeline_value_by_currency[0];
    assert_eq!(active.deal_count, 2);
    assert_eq!(active.total_value, 100.0);

    for stage in [
        "LEAD",
        "\tQuaLified\r\n",
        "ProPOSal",
        "negotiation",
        "\u{a0}closedWon\u{feff}",
        "Closed Won",
    ] {
        core.move_deal_stage(&start.id, stage, None).unwrap();
    }
    let observed: i64 = workspace
        .connection()
        .query_row(
            "SELECT COUNT(*) FROM deal_stage_history WHERE deal_id = ?1",
            [&start.id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(observed, 5);
    assert_rates(&core, [(1, 1), (1, 1), (1, 1), (1, 1), (1, 0)]);
    let backup = workspace.0.join("snapshot");
    core.create_local_backup(&backup).unwrap();
    core.validate_local_backup(&backup).unwrap();
    let lost = deals.iter().find(|deal| deal.title == "Lost").unwrap();
    assert_eq!(core.get_deal(&lost.id).unwrap().stage, "ClosedLost");
}

#[test]
fn history_commits_with_the_deal_and_survives_a_full_restore_without_extra_moves() {
    let workspace = Workspace::new();
    let mut core = CrmCore::open(&workspace.0).unwrap();
    let deal = core
        .create_deal("One".into(), None, None, None, None, None, None, None, None)
        .unwrap();
    workspace
        .connection()
        .execute_batch(
            "CREATE TRIGGER reject_move BEFORE INSERT ON audit_log
         BEGIN SELECT RAISE(FAIL, 'fail after stage change'); END;",
        )
        .unwrap();
    assert!(core.move_deal_stage(&deal.id, "Qualified", None).is_err());
    assert_eq!(core.get_deal(&deal.id).unwrap().stage, "Lead");
    assert_rates(&core, [(1, 0), (0, 0), (0, 0), (0, 0), (0, 0)]);
    workspace
        .connection()
        .execute_batch("DROP TRIGGER reject_move")
        .unwrap();
    core.move_deal_stage(&deal.id, "Qualified", None).unwrap();
    let backup = workspace.0.join("snapshot");
    core.create_local_backup(&backup).unwrap();
    core.move_deal_stage(&deal.id, "Proposal", None).unwrap();
    let mut slot = Some(core);
    CrmCore::restore_local_backup_with_core(&mut slot, &workspace.0, &backup, true).unwrap();
    let mut restored = slot.unwrap();
    assert_rates(&restored, [(1, 1), (1, 0), (0, 0), (0, 0), (0, 0)]);
    let count: i64 = workspace
        .connection()
        .query_row("SELECT COUNT(*) FROM deal_stage_history", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(count, 2);
    restored
        .move_deal_stage(&deal.id, "Proposal", None)
        .unwrap();
    assert_rates(&restored, [(1, 1), (1, 1), (1, 0), (0, 0), (0, 0)]);
}
