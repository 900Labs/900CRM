use chrono::{Datelike, Days, Local, Months, NaiveTime, SecondsFormat, TimeZone, Utc};
use serde::Deserialize;

use super::{create_activity_with_context_in_transaction, CrmCore, NewActivity};
use crate::{
    result::CrmResult,
    storage::activities::Activity,
    utils::{datetime::parse_date_only, errors::CrmError},
};

const MIN_SERIES_COUNT: u32 = 2;
const MAX_SERIES_COUNT: u32 = 52;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActivitySeriesFrequency {
    Daily,
    Weekly,
    Monthly,
}

impl CrmCore {
    /// Creates a finite series of independent, pending activities in due date order.
    pub fn create_activity_series(
        &mut self,
        mut input: NewActivity,
        frequency: ActivitySeriesFrequency,
        count: u32,
    ) -> CrmResult<Vec<Activity>> {
        if input.completed {
            return Err(CrmError::InvalidInput(
                "Recurring activities must be pending".into(),
            ));
        }
        let due_date = input.due_date.as_deref().ok_or_else(|| {
            CrmError::InvalidInput("Recurring activities require a due date".into())
        })?;
        let dates = series_due_dates(due_date, frequency, count, &Local)?;

        let tx = self.db.conn.savepoint()?;
        let mut activities = Vec::with_capacity(dates.len());
        for due_date in dates {
            input.due_date = Some(due_date);
            activities.push(create_activity_with_context_in_transaction(
                &tx,
                &self.device_id,
                &input,
            )?);
        }
        tx.commit()?;
        Ok(activities)
    }
}

fn series_due_dates(
    due_date: &str,
    frequency: ActivitySeriesFrequency,
    count: u32,
    timezone: &impl TimeZone,
) -> CrmResult<Vec<String>> {
    if !(MIN_SERIES_COUNT..=MAX_SERIES_COUNT).contains(&count) {
        return Err(CrmError::InvalidInput(format!(
            "Recurring activities require {MIN_SERIES_COUNT} to {MAX_SERIES_COUNT} occurrences"
        )));
    }

    let (date_text, time_text) = due_date
        .split_once('T')
        .map_or((due_date, None), |(date, time)| (date, Some(time)));
    let start_date = parse_date_only(date_text)?;
    if !(1..=9999).contains(&start_date.year()) || start_date.to_string() != date_text {
        return Err(CrmError::InvalidInput(
            "Recurring activity dates must use YYYY-MM-DD".into(),
        ));
    }
    let time = time_text.map(parse_series_time).transpose()?;

    (0..count)
        .map(|index| {
            // Each month is calculated from the original day, even after a short month.
            let date = match frequency {
                ActivitySeriesFrequency::Daily => {
                    start_date.checked_add_days(Days::new(u64::from(index)))
                }
                ActivitySeriesFrequency::Weekly => {
                    start_date.checked_add_days(Days::new(7 * u64::from(index)))
                }
                ActivitySeriesFrequency::Monthly => {
                    start_date.checked_add_months(Months::new(index))
                }
            }
            .filter(|date| (1..=9999).contains(&date.year()))
            .ok_or_else(|| {
                CrmError::InvalidInput("Recurring activity date is out of range".into())
            })?;

            let Some(time) = time else {
                return Ok(date.to_string());
            };
            let local = date.and_time(time);
            let utc = timezone
                .from_local_datetime(&local)
                .earliest()
                .ok_or_else(|| {
                    CrmError::InvalidInput(format!(
                        "Recurring activity time {} does not exist in the local time zone",
                        local.format("%Y-%m-%d %H:%M")
                    ))
                })?
                .with_timezone(&Utc);
            if !(1..=9999).contains(&utc.year()) {
                return Err(CrmError::InvalidInput(
                    "Recurring activity time is out of range".into(),
                ));
            }
            Ok(utc.to_rfc3339_opts(SecondsFormat::Secs, true))
        })
        .collect()
}

fn parse_series_time(value: &str) -> CrmResult<NaiveTime> {
    NaiveTime::parse_from_str(value, "%H:%M")
        .ok()
        .filter(|time| time.format("%H:%M").to_string() == value)
        .ok_or_else(|| CrmError::InvalidInput("Recurring activity times must use HH:MM".into()))
}

#[cfg(test)]
mod tests;
