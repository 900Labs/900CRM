import type { ActivityFunnelReport, PipelineConversionReport } from '$lib/api/reports';
import type { StaleDealReport } from '$lib/utils/staleDealReport';
import { escapeSpreadsheetCsvCell } from './csv';

export type ReportFocus = '' | 'pipeline' | 'activity' | 'stale';

export interface ReportSnapshotRow {
  section: string;
  name: string;
  field: string;
  value: string;
}

const CONVERSION_NOTE =
  'Deals that moved directly between the two stages divided by deals observed in the starting stage. '
  + 'Each undeleted deal counts once per pair. '
  + 'Existing and imported deals start at their first recorded stage. A blank rate means no deals were observed there.';

export function defaultReportSnapshotFilename(now = new Date()): string {
  return `900crm-reports-${now.toISOString().slice(0, 10)}.csv`;
}

function includeSection(focus: ReportFocus, section: 'pipeline' | 'activity' | 'stale'): boolean {
  return focus === '' || focus === section;
}

function ratioValue(value: number): string {
  if (!Number.isFinite(value)) {
    return '';
  }
  return String(value);
}

function countValue(value: number): string {
  if (!Number.isFinite(value)) {
    return '';
  }
  return String(value);
}

export function buildReportSnapshotRows({
  focus,
  pipeline,
  activity,
  stale,
}: {
  focus: ReportFocus;
  pipeline: PipelineConversionReport | null;
  activity: ActivityFunnelReport | null;
  stale: StaleDealReport | null;
}): ReportSnapshotRow[] {
  const rows: ReportSnapshotRow[] = [
    { section: 'meta', name: 'snapshot', field: 'note', value: 'Current dataset snapshot.' },
    { section: 'meta', name: 'snapshot', field: 'focus', value: focus || 'all' },
  ];

  if (includeSection(focus, 'pipeline') && pipeline) {
    rows.push(
      { section: 'meta', name: 'pipeline_conversion', field: 'note', value: CONVERSION_NOTE },
      { section: 'pipeline', name: 'summary', field: 'generated_at', value: pipeline.generated_at },
      { section: 'pipeline', name: 'summary', field: 'total_deals', value: countValue(pipeline.total_deals) },
      { section: 'pipeline', name: 'summary', field: 'open_deals', value: countValue(pipeline.open_deals) },
      { section: 'pipeline', name: 'summary', field: 'closed_won', value: countValue(pipeline.closed_won) },
      { section: 'pipeline', name: 'summary', field: 'closed_lost', value: countValue(pipeline.closed_lost) },
      { section: 'pipeline', name: 'summary', field: 'win_rate', value: ratioValue(pipeline.overall_win_rate) },
    );

    for (const metric of pipeline.stage_metrics) {
      rows.push(
        { section: 'pipeline_stage', name: metric.stage, field: 'count', value: countValue(metric.count) },
        { section: 'pipeline_stage', name: metric.stage, field: 'stage_share', value: ratioValue(metric.stage_share) },
      );
    }

    for (const metric of pipeline.transition_metrics) {
      const name = `${metric.from_stage}->${metric.to_stage}`;
      rows.push(
        { section: 'pipeline_conversion', name, field: 'observed_deals', value: countValue(metric.from_count) },
        { section: 'pipeline_conversion', name, field: 'converted_deals', value: countValue(metric.to_count) },
        {
          section: 'pipeline_conversion', name, field: 'conversion_rate',
          value: metric.from_count > 0 ? ratioValue(metric.ratio) : '',
        },
      );
    }
  }

  if (includeSection(focus, 'activity') && activity) {
    rows.push(
      { section: 'activity', name: 'summary', field: 'generated_at', value: activity.generated_at },
      { section: 'activity', name: 'summary', field: 'total_activities', value: countValue(activity.total_activities) },
      { section: 'activity', name: 'summary', field: 'completed_activities', value: countValue(activity.completed_activities) },
      { section: 'activity', name: 'summary', field: 'pending_activities', value: countValue(activity.pending_activities) },
      { section: 'activity', name: 'summary', field: 'overdue_activities', value: countValue(activity.overdue_activities) },
      { section: 'activity', name: 'summary', field: 'completion_rate', value: ratioValue(activity.completion_rate) },
      { section: 'activity', name: 'summary', field: 'overdue_rate', value: ratioValue(activity.overdue_rate) },
      { section: 'activity_due', name: 'overdue', field: 'count', value: countValue(activity.due_buckets.overdue) },
      { section: 'activity_due', name: 'due_today', field: 'count', value: countValue(activity.due_buckets.due_today) },
      { section: 'activity_due', name: 'due_next_7_days', field: 'count', value: countValue(activity.due_buckets.due_next_7_days) },
      { section: 'activity_due', name: 'due_later', field: 'count', value: countValue(activity.due_buckets.due_later) },
      { section: 'activity_due', name: 'no_due_date', field: 'count', value: countValue(activity.due_buckets.no_due_date) },
    );

    for (const metric of activity.by_type) {
      rows.push(
        { section: 'activity_type', name: metric.activity_type, field: 'total', value: countValue(metric.total) },
        { section: 'activity_type', name: metric.activity_type, field: 'completed', value: countValue(metric.completed) },
        { section: 'activity_type', name: metric.activity_type, field: 'completion_rate', value: ratioValue(metric.completion_rate) },
      );
    }
  }

  if (includeSection(focus, 'stale') && stale) {
    rows.push(
      { section: 'stale', name: 'summary', field: 'count', value: countValue(stale.count) },
      { section: 'stale', name: 'summary', field: 'stale_days', value: countValue(stale.staleDays) },
    );

    for (const row of stale.rows) {
      rows.push(
        { section: 'stale_deal', name: row.name, field: 'stage', value: row.stage },
        { section: 'stale_deal', name: row.name, field: 'owner', value: row.owner ?? '' },
        { section: 'stale_deal', name: row.name, field: 'quiet_days', value: countValue(row.stageAgeDays) },
        { section: 'stale_deal', name: row.name, field: 'next_step', value: row.nextActivitySubject ?? '' },
      );
    }
  }

  return rows;
}

const NUMERIC_REPORT_FIELDS = new Set([
  'total_deals', 'open_deals', 'closed_won', 'closed_lost', 'win_rate',
  'count', 'stage_share', 'observed_deals', 'converted_deals', 'conversion_rate',
  'total_activities', 'completed_activities', 'pending_activities', 'overdue_activities',
  'completion_rate', 'overdue_rate', 'total', 'completed', 'stale_days', 'quiet_days',
]);

export function reportSnapshotToCsv(rows: ReportSnapshotRow[]): string {
  const lines = ['section,name,field,value'];
  for (const row of rows) {
    lines.push([
      escapeSpreadsheetCsvCell(row.section),
      escapeSpreadsheetCsvCell(row.name),
      escapeSpreadsheetCsvCell(row.field),
      escapeSpreadsheetCsvCell(row.value, NUMERIC_REPORT_FIELDS.has(row.field)),
    ].join(','));
  }
  return `${lines.join('\n')}\n`;
}
