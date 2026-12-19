//! Timezone- and DST-aware working calendar engine for research project scheduling.
//!
//! Normalizes working durations, break intervals, weekends, custom holidays, and
//! continuous elapsed durations with exact interval boundary semantics.

use std::collections::{BTreeSet, HashSet};

use chrono::{DateTime, Datelike, Duration as ChronoDuration, NaiveDate, NaiveTime, TimeZone};
use chrono_tz::Tz;

use crate::domain::cpm::{BreakInterval, HolidayEntry, ProjectScheduleSettings};
use crate::errors::AppError;

const MAX_CALENDAR_SEARCH_DAYS: i64 = 3650 * 2; // 20 years safety bound

/// Compiled, validated working calendar used during in-memory CPM calculations.
#[derive(Debug, Clone)]
pub struct ScheduleCalendar {
    pub tz: Tz,
    pub workday_start_min: i64,
    pub workday_end_min: i64,
    pub working_weekdays: BTreeSet<u32>,
    pub break_intervals: Vec<(i64, i64)>,
    pub working_segments: Vec<(i64, i64)>,
    pub working_minutes_per_day: i64,
    pub holidays: HashSet<NaiveDate>,
    pub working_holidays_sorted: Vec<NaiveDate>,
}

impl ScheduleCalendar {
    /// Builds and validates a `ScheduleCalendar` from project settings and holidays.
    ///
    /// # Errors
    /// Returns `INVALID_CALENDAR` if timezone, workday times, working days, or break
    /// intervals are malformed or yield zero working minutes per day.
    pub fn from_settings(
        settings: &ProjectScheduleSettings,
        holidays: &[HolidayEntry],
    ) -> Result<Self, AppError> {
        let tz: Tz = settings.timezone.trim().parse().map_err(|_| {
            AppError::coded(
                "INVALID_CALENDAR",
                format!("Invalid IANA timezone '{}'.", settings.timezone),
                false,
            )
        })?;

        let workday_start_min = parse_hhmm_minutes(&settings.workday_start)?;
        let workday_end_min = parse_hhmm_minutes(&settings.workday_end)?;
        if workday_start_min >= workday_end_min {
            return Err(AppError::coded(
                "INVALID_CALENDAR",
                format!(
                    "Workday start ({}) must be earlier than workday end ({}).",
                    settings.workday_start, settings.workday_end
                ),
                false,
            ));
        }

        let mut working_weekdays = BTreeSet::new();
        for &d in &settings.working_days {
            if (1..=7).contains(&d) {
                working_weekdays.insert(d);
            } else {
                return Err(AppError::coded(
                    "INVALID_CALENDAR",
                    format!("Invalid ISO weekday '{}'. Must be 1 (Mon) to 7 (Sun).", d),
                    false,
                ));
            }
        }
        if working_weekdays.is_empty() {
            return Err(AppError::coded(
                "INVALID_CALENDAR",
                "At least one working day per week must be configured.",
                false,
            ));
        }

        let parsed_breaks = validate_and_merge_breaks(
            &settings.break_intervals,
            workday_start_min,
            workday_end_min,
        )?;

        let working_segments =
            compute_working_segments(workday_start_min, workday_end_min, &parsed_breaks);
        let working_minutes_per_day: i64 = working_segments.iter().map(|(s, e)| e - s).sum();

        if working_minutes_per_day <= 0 {
            return Err(AppError::coded(
                "INVALID_CALENDAR",
                "Net daily working minutes must be greater than zero after subtracting breaks.",
                false,
            ));
        }

        let mut holiday_dates = HashSet::with_capacity(holidays.len());
        for h in holidays {
            let d = parse_naive_date(&h.holiday_date).map_err(|_| {
                AppError::coded(
                    "INVALID_CALENDAR",
                    format!(
                        "Invalid holiday date '{}' for '{}'. Expected YYYY-MM-DD.",
                        h.holiday_date, h.title
                    ),
                    false,
                )
            })?;
            holiday_dates.insert(d);
        }

        let mut working_holidays_sorted: Vec<NaiveDate> = holiday_dates
            .iter()
            .copied()
            .filter(|d| working_weekdays.contains(&d.weekday().number_from_monday()))
            .collect();
        working_holidays_sorted.sort_unstable();

        Ok(Self {
            tz,
            workday_start_min,
            workday_end_min,
            working_weekdays,
            break_intervals: parsed_breaks,
            working_segments,
            working_minutes_per_day,
            holidays: holiday_dates,
            working_holidays_sorted,
        })
    }

    /// Returns true if the given calendar date is a working day (weekday enabled and not a holiday).
    pub fn is_working_day(&self, date: NaiveDate) -> bool {
        let iso_day = date.weekday().number_from_monday();
        self.working_weekdays.contains(&iso_day) && !self.holidays.contains(&date)
    }

    /// Parses a project date (`YYYY-MM-DD` or RFC3339 timestamp) into the project timezone.
    /// Date-only inputs resolve to `workday_start` (or `workday_end` when `end_of_workday` is true).
    pub fn parse_datetime(
        &self,
        raw: &str,
        end_of_workday: bool,
    ) -> Result<DateTime<Tz>, AppError> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(AppError::coded(
                "INVALID_CALENDAR",
                "Date string cannot be empty.",
                false,
            ));
        }

        if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
            return Ok(dt.with_timezone(&self.tz));
        }

        if let Ok(naive_dt) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S") {
            return self.resolve_local_naive_dt(naive_dt);
        }

        if let Ok(naive_dt) = chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S") {
            return self.resolve_local_naive_dt(naive_dt);
        }

        let date = parse_naive_date(trimmed)?;
        let minute_of_day = if end_of_workday {
            self.workday_end_min
        } else {
            self.workday_start_min
        };
        self.date_minute_to_dt(date, minute_of_day)
    }

    fn resolve_local_naive_dt(
        &self,
        naive_dt: chrono::NaiveDateTime,
    ) -> Result<DateTime<Tz>, AppError> {
        match self.tz.from_local_datetime(&naive_dt) {
            chrono::LocalResult::Single(dt) => Ok(dt),
            chrono::LocalResult::Ambiguous(earliest, _) => Ok(earliest),
            chrono::LocalResult::None => {
                // Local time fell inside a DST spring-forward gap; advance 60 minutes.
                let shifted = naive_dt + ChronoDuration::minutes(60);
                self.tz
                    .from_local_datetime(&shifted)
                    .earliest()
                    .ok_or_else(|| {
                        AppError::coded(
                            "INVALID_CALENDAR",
                            format!(
                                "Cannot resolve local datetime '{}' in timezone '{}'.",
                                naive_dt, self.tz
                            ),
                            false,
                        )
                    })
            }
        }
    }

    fn date_minute_to_dt(
        &self,
        date: NaiveDate,
        minute_of_day: i64,
    ) -> Result<DateTime<Tz>, AppError> {
        let hour = (minute_of_day / 60) as u32;
        let min = (minute_of_day % 60) as u32;
        let time = NaiveTime::from_hms_opt(hour, min, 0).ok_or_else(|| {
            AppError::coded(
                "INVALID_CALENDAR",
                format!("Invalid minute-of-day '{}'.", minute_of_day),
                false,
            )
        })?;
        self.resolve_local_naive_dt(date.and_time(time))
    }

    /// Snaps `dt` forward to the earliest working instant >= `dt`.
    pub fn snap_forward_to_work_start(&self, dt: DateTime<Tz>) -> Result<DateTime<Tz>, AppError> {
        let mut date = dt.date_naive();
        let current_min = (dt.naive_local().time().num_seconds_from_midnight() / 60) as i64;

        if self.is_working_day(date) {
            for &(seg_start, seg_end) in &self.working_segments {
                if current_min <= seg_start {
                    return self.date_minute_to_dt(date, seg_start);
                }
                if current_min < seg_end {
                    return Ok(dt);
                }
            }
        }

        for _ in 0..MAX_CALENDAR_SEARCH_DAYS {
            date = date.succ_opt().ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Calendar date overflow.", false)
            })?;
            if self.is_working_day(date) {
                let first_start = self.working_segments[0].0;
                return self.date_minute_to_dt(date, first_start);
            }
        }

        Err(AppError::coded(
            "INVALID_CALENDAR",
            "Unable to find next working day within 20 years.",
            false,
        ))
    }

    /// Snaps `dt` backward to the latest working boundary <= `dt`.
    pub fn snap_backward_to_work_end(&self, dt: DateTime<Tz>) -> Result<DateTime<Tz>, AppError> {
        let mut date = dt.date_naive();
        let current_min = (dt.naive_local().time().num_seconds_from_midnight() / 60) as i64;

        if self.is_working_day(date) {
            for &(seg_start, seg_end) in self.working_segments.iter().rev() {
                if current_min >= seg_end {
                    return self.date_minute_to_dt(date, seg_end);
                }
                if current_min > seg_start {
                    return Ok(dt);
                }
            }
        }

        for _ in 0..MAX_CALENDAR_SEARCH_DAYS {
            date = date.pred_opt().ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Calendar date underflow.", false)
            })?;
            if self.is_working_day(date) {
                let last_end = self
                    .working_segments
                    .last()
                    .map(|s| s.1)
                    .unwrap_or(self.workday_end_min);
                return self.date_minute_to_dt(date, last_end);
            }
        }

        Err(AppError::coded(
            "INVALID_CALENDAR",
            "Unable to find previous working day within 20 years.",
            false,
        ))
    }

    fn week_working_minutes(&self) -> i64 {
        (self.working_weekdays.len() as i64) * self.working_minutes_per_day
    }

    /// Advances `dt` by `minutes` of net working time (handles positive, zero, and negative offsets).
    ///
    /// Exact boundary behavior:
    /// - Starting Mon 09:00 + 480 mins => Mon 17:00 (`is_finish = true` semantics).
    /// - Starting Mon 09:00 + 0 mins => Mon 09:00.
    pub fn add_working_minutes(
        &self,
        dt: DateTime<Tz>,
        minutes: i64,
    ) -> Result<DateTime<Tz>, AppError> {
        if minutes == 0 {
            return Ok(dt);
        }
        let week_mins = self.week_working_minutes();
        if minutes > 0 {
            let mut remaining = minutes;
            let snapped = self.snap_forward_to_work_start(dt)?;
            let mut date = snapped.date_naive();
            let mut cursor_min =
                (snapped.naive_local().time().num_seconds_from_midnight() / 60) as i64;
            let mut days_searched: i64 = 0;

            while days_searched < MAX_CALENDAR_SEARCH_DAYS {
                if cursor_min == 0 && remaining > week_mins && week_mins > 0 {
                    let max_full_weeks = (remaining - 1) / week_mins;
                    let max_horizon_weeks = (MAX_CALENDAR_SEARCH_DAYS - days_searched) / 7;
                    let pos = self.working_holidays_sorted.partition_point(|&h| h < date);
                    let holiday_free_weeks = if pos < self.working_holidays_sorted.len() {
                        (self.working_holidays_sorted[pos] - date).num_days() / 7
                    } else {
                        max_full_weeks
                    };
                    let jump_weeks = max_full_weeks
                        .min(holiday_free_weeks)
                        .min(max_horizon_weeks);
                    if jump_weeks > 0 {
                        remaining -= jump_weeks * week_mins;
                        let jump_days = jump_weeks * 7;
                        date = date
                            .checked_add_signed(ChronoDuration::days(jump_days))
                            .ok_or_else(|| {
                                AppError::coded(
                                    "SCHEDULE_OVERFLOW",
                                    "Calendar date overflow.",
                                    false,
                                )
                            })?;
                        days_searched += jump_days;
                        if days_searched >= MAX_CALENDAR_SEARCH_DAYS {
                            break;
                        }
                    }
                }

                if self.is_working_day(date) {
                    for &(seg_start, seg_end) in &self.working_segments {
                        let effective_start = cursor_min.max(seg_start);
                        if effective_start < seg_end {
                            let avail = seg_end - effective_start;
                            if remaining <= avail {
                                return self.date_minute_to_dt(date, effective_start + remaining);
                            }
                            remaining -= avail;
                            cursor_min = seg_end;
                        }
                    }
                }
                date = date.succ_opt().ok_or_else(|| {
                    AppError::coded("SCHEDULE_OVERFLOW", "Calendar date overflow.", false)
                })?;
                cursor_min = 0;
                days_searched += 1;
            }

            Err(AppError::coded(
                "SCHEDULE_OVERFLOW",
                "Schedule exceeds maximum supported calendar horizon (20 years).",
                false,
            ))
        } else {
            // Negative working minutes (backwards)
            let mut remaining = minutes.checked_abs().ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Duration offset overflow.", false)
            })?;
            let snapped = self.snap_backward_to_work_end(dt)?;
            let mut date = snapped.date_naive();
            let mut cursor_min =
                (snapped.naive_local().time().num_seconds_from_midnight() / 60) as i64;
            let mut days_searched: i64 = 0;

            while days_searched < MAX_CALENDAR_SEARCH_DAYS {
                if cursor_min == 24 * 60 && remaining > week_mins && week_mins > 0 {
                    let max_full_weeks = (remaining - 1) / week_mins;
                    let max_horizon_weeks = (MAX_CALENDAR_SEARCH_DAYS - days_searched) / 7;
                    let pos = self.working_holidays_sorted.partition_point(|&h| h <= date);
                    let holiday_free_weeks = if pos > 0 {
                        (date - self.working_holidays_sorted[pos - 1]).num_days() / 7
                    } else {
                        max_full_weeks
                    };
                    let jump_weeks = max_full_weeks
                        .min(holiday_free_weeks)
                        .min(max_horizon_weeks);
                    if jump_weeks > 0 {
                        remaining -= jump_weeks * week_mins;
                        let jump_days = jump_weeks * 7;
                        date = date
                            .checked_sub_signed(ChronoDuration::days(jump_days))
                            .ok_or_else(|| {
                                AppError::coded(
                                    "SCHEDULE_OVERFLOW",
                                    "Calendar date underflow.",
                                    false,
                                )
                            })?;
                        days_searched += jump_days;
                        if days_searched >= MAX_CALENDAR_SEARCH_DAYS {
                            break;
                        }
                    }
                }

                if self.is_working_day(date) {
                    for &(seg_start, seg_end) in self.working_segments.iter().rev() {
                        let effective_end = cursor_min.min(seg_end);
                        if effective_end > seg_start {
                            let avail = effective_end - seg_start;
                            if remaining <= avail {
                                return self.date_minute_to_dt(date, effective_end - remaining);
                            }
                            remaining -= avail;
                            cursor_min = seg_start;
                        }
                    }
                }
                date = date.pred_opt().ok_or_else(|| {
                    AppError::coded("SCHEDULE_OVERFLOW", "Calendar date underflow.", false)
                })?;
                cursor_min = 24 * 60;
                days_searched += 1;
            }

            Err(AppError::coded(
                "SCHEDULE_OVERFLOW",
                "Backward schedule offset exceeds calendar horizon.",
                false,
            ))
        }
    }

    /// Maps a relative working-minute offset from `project_start` to an activity start timestamp.
    /// An offset of `480` starting from Mon 09:00 snaps forward to Tue 09:00 (not Mon 17:00).
    pub fn working_offset_to_start_dt(
        &self,
        project_start: DateTime<Tz>,
        offset_minutes: i64,
    ) -> Result<DateTime<Tz>, AppError> {
        let base = self.snap_forward_to_work_start(project_start)?;
        let raw = self.add_working_minutes(base, offset_minutes)?;
        self.snap_forward_to_work_start(raw)
    }

    /// Maps a relative working-minute finish offset from `project_start` to an activity finish timestamp.
    /// For `offset_minutes > 0`, finishes on the exact workday end (e.g. Mon 09:00 + 480 => Mon 17:00).
    pub fn working_offset_to_finish_dt(
        &self,
        project_start: DateTime<Tz>,
        offset_minutes: i64,
        duration_minutes: i64,
    ) -> Result<DateTime<Tz>, AppError> {
        let base = self.snap_forward_to_work_start(project_start)?;
        if duration_minutes == 0 && offset_minutes == 0 {
            return Ok(base);
        }
        self.add_working_minutes(base, offset_minutes)
    }

    /// Computes signed net working minutes between `from` and `to`.
    pub fn working_minutes_between(
        &self,
        from: DateTime<Tz>,
        to: DateTime<Tz>,
    ) -> Result<i64, AppError> {
        if from == to {
            return Ok(0);
        }
        if to < from {
            let positive = self.working_minutes_between(to, from)?;
            return positive.checked_neg().ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Working duration overflow.", false)
            });
        }

        let start_date = from.date_naive();
        let end_date = to.date_naive();
        let start_min = (from.naive_local().time().num_seconds_from_midnight() / 60) as i64;
        let end_min = (to.naive_local().time().num_seconds_from_midnight() / 60) as i64;

        let span_days = (end_date - start_date).num_days();
        if span_days > MAX_CALENDAR_SEARCH_DAYS {
            return Err(AppError::coded(
                "SCHEDULE_OVERFLOW",
                "Date span exceeds maximum supported 20-year calendar horizon.",
                false,
            ));
        }

        if start_date == end_date {
            if !self.is_working_day(start_date) {
                return Ok(0);
            }
            return Ok(segment_overlap_minutes(
                &self.working_segments,
                start_min,
                end_min,
            ));
        }

        let mut total: i64 = 0;

        // First partial day
        if self.is_working_day(start_date) {
            total = total
                .checked_add(segment_overlap_minutes(
                    &self.working_segments,
                    start_min,
                    24 * 60,
                ))
                .ok_or_else(|| {
                    AppError::coded("SCHEDULE_OVERFLOW", "Working duration overflow.", false)
                })?;
        }

        // Intermediate full days
        let mut cursor = start_date.succ_opt().ok_or_else(|| {
            AppError::coded("SCHEDULE_OVERFLOW", "Calendar date overflow.", false)
        })?;
        let week_mins = self.week_working_minutes();
        while cursor < end_date {
            let days_left = (end_date - cursor).num_days();
            if days_left >= 7 && week_mins > 0 {
                let max_weeks = days_left / 7;
                let pos = self
                    .working_holidays_sorted
                    .partition_point(|&h| h < cursor);
                let free_weeks = if pos < self.working_holidays_sorted.len() {
                    (self.working_holidays_sorted[pos] - cursor).num_days() / 7
                } else {
                    max_weeks
                };
                let jump_weeks = max_weeks.min(free_weeks);
                if jump_weeks > 0 {
                    let added = jump_weeks
                        .checked_mul(week_mins)
                        .and_then(|v| total.checked_add(v))
                        .ok_or_else(|| {
                            AppError::coded(
                                "SCHEDULE_OVERFLOW",
                                "Working duration overflow.",
                                false,
                            )
                        })?;
                    total = added;
                    cursor = cursor
                        .checked_add_signed(ChronoDuration::days(jump_weeks * 7))
                        .ok_or_else(|| {
                            AppError::coded("SCHEDULE_OVERFLOW", "Calendar date overflow.", false)
                        })?;
                    continue;
                }
            }
            if self.is_working_day(cursor) {
                total = total
                    .checked_add(self.working_minutes_per_day)
                    .ok_or_else(|| {
                        AppError::coded("SCHEDULE_OVERFLOW", "Working duration overflow.", false)
                    })?;
            }
            cursor = cursor.succ_opt().ok_or_else(|| {
                AppError::coded("SCHEDULE_OVERFLOW", "Calendar date overflow.", false)
            })?;
        }

        // Final partial day
        if self.is_working_day(end_date) {
            total = total
                .checked_add(segment_overlap_minutes(&self.working_segments, 0, end_min))
                .ok_or_else(|| {
                    AppError::coded("SCHEDULE_OVERFLOW", "Working duration overflow.", false)
                })?;
        }

        Ok(total)
    }

    /// Adds continuous elapsed minutes (24/7 wall-clock duration, ignoring working hours/holidays).
    pub fn add_elapsed_minutes(
        &self,
        dt: DateTime<Tz>,
        minutes: i64,
    ) -> Result<DateTime<Tz>, AppError> {
        let dur = ChronoDuration::try_minutes(minutes).ok_or_else(|| {
            AppError::coded("SCHEDULE_OVERFLOW", "Elapsed duration overflow.", false)
        })?;
        Ok(dt + dur)
    }

    /// Calendar days spanned between start and finish timestamps (inclusive when span > 0).
    pub fn calendar_days_between(start_dt: DateTime<Tz>, finish_dt: DateTime<Tz>) -> i64 {
        if finish_dt <= start_dt {
            return 0;
        }
        let d1 = start_dt.date_naive();
        let d2 = finish_dt.date_naive();
        (d2 - d1).num_days() + 1
    }
}

use chrono::Timelike;

pub fn parse_naive_date(raw: &str) -> Result<NaiveDate, AppError> {
    let trimmed = raw.trim();
    if trimmed.len() >= 10 {
        if let Ok(d) = NaiveDate::parse_from_str(&trimmed[..10], "%Y-%m-%d") {
            return Ok(d);
        }
    }
    NaiveDate::parse_from_str(trimmed, "%Y-%m-%d").map_err(|_| {
        AppError::coded(
            "INVALID_CALENDAR",
            format!(
                "Invalid date '{}'. Expected YYYY-MM-DD or ISO-8601 timestamp.",
                raw
            ),
            false,
        )
    })
}

fn parse_hhmm_minutes(raw: &str) -> Result<i64, AppError> {
    let parts: Vec<&str> = raw.trim().split(':').collect();
    if parts.len() != 2 {
        return Err(AppError::coded(
            "INVALID_CALENDAR",
            format!("Invalid time '{}'. Expected HH:MM.", raw),
            false,
        ));
    }
    let hour: i64 = parts[0].parse().map_err(|_| {
        AppError::coded(
            "INVALID_CALENDAR",
            format!("Invalid hour in '{}'.", raw),
            false,
        )
    })?;
    let min: i64 = parts[1].parse().map_err(|_| {
        AppError::coded(
            "INVALID_CALENDAR",
            format!("Invalid minute in '{}'.", raw),
            false,
        )
    })?;
    if !(0..=23).contains(&hour) || !(0..=59).contains(&min) {
        return Err(AppError::coded(
            "INVALID_CALENDAR",
            format!("Time '{}' out of 00:00..23:59 range.", raw),
            false,
        ));
    }
    Ok(hour * 60 + min)
}

fn validate_and_merge_breaks(
    breaks: &[BreakInterval],
    work_start: i64,
    work_end: i64,
) -> Result<Vec<(i64, i64)>, AppError> {
    let mut intervals = Vec::with_capacity(breaks.len());
    for b in breaks {
        let s = parse_hhmm_minutes(&b.start)?;
        let e = parse_hhmm_minutes(&b.end)?;
        if s >= e {
            return Err(AppError::coded(
                "INVALID_CALENDAR",
                format!(
                    "Break start ({}) must be earlier than end ({}).",
                    b.start, b.end
                ),
                false,
            ));
        }
        if s < work_start || e > work_end {
            return Err(AppError::coded(
                "INVALID_CALENDAR",
                format!(
                    "Break interval {}-{} must fall inside workday bounds.",
                    b.start, b.end
                ),
                false,
            ));
        }
        intervals.push((s, e));
    }
    intervals.sort_unstable();
    let mut merged: Vec<(i64, i64)> = Vec::with_capacity(intervals.len());
    for (s, e) in intervals {
        if let Some(last) = merged.last_mut() {
            if s <= last.1 {
                last.1 = last.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }
    Ok(merged)
}

fn compute_working_segments(
    work_start: i64,
    work_end: i64,
    breaks: &[(i64, i64)],
) -> Vec<(i64, i64)> {
    let mut segments = Vec::new();
    let mut cursor = work_start;
    for &(bs, be) in breaks {
        if bs > cursor {
            segments.push((cursor, bs));
        }
        cursor = cursor.max(be);
    }
    if cursor < work_end {
        segments.push((cursor, work_end));
    }
    segments
}

fn segment_overlap_minutes(segments: &[(i64, i64)], range_start: i64, range_end: i64) -> i64 {
    if range_end <= range_start {
        return 0;
    }
    let mut total = 0;
    for &(seg_start, seg_end) in segments {
        let lo = seg_start.max(range_start);
        let hi = seg_end.min(range_end);
        if hi > lo {
            total += hi - lo;
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::cpm::SchedulingMode;

    fn default_settings(start: Option<&str>) -> ProjectScheduleSettings {
        ProjectScheduleSettings {
            project_id: "p1".to_string(),
            timezone: "UTC".to_string(),
            workday_start: "09:00".to_string(),
            workday_end: "17:00".to_string(),
            working_days: vec![1, 2, 3, 4, 5],
            break_intervals: vec![],
            near_critical_threshold_minutes: 480,
            schedule_start_date: start.map(str::to_string),
            scheduling_mode: SchedulingMode::Planned,
            deadline_warning_days: vec![14, 7, 3, 1],
            date_display_format: "YYYY-MM-DD".to_string(),
            first_day_of_week: 1,
            last_active_view: "overview".to_string(),
            working_minutes_per_day: 480,
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn test_exact_8h_workday_boundary_no_accidental_extra_day() {
        let cal = ScheduleCalendar::from_settings(&default_settings(Some("2026-01-05")), &[])
            .expect("valid calendar");
        let mon_start = cal.parse_datetime("2026-01-05", false).unwrap();
        assert_eq!(
            mon_start.format("%Y-%m-%d %H:%M").to_string(),
            "2026-01-05 09:00"
        );

        let mon_finish = cal
            .working_offset_to_finish_dt(mon_start, 480, 480)
            .unwrap();
        assert_eq!(
            mon_finish.format("%Y-%m-%d %H:%M").to_string(),
            "2026-01-05 17:00"
        );

        let tue_start = cal.working_offset_to_start_dt(mon_start, 480).unwrap();
        assert_eq!(
            tue_start.format("%Y-%m-%d %H:%M").to_string(),
            "2026-01-06 09:00"
        );

        let tue_finish = cal
            .working_offset_to_finish_dt(mon_start, 960, 480)
            .unwrap();
        assert_eq!(
            tue_finish.format("%Y-%m-%d %H:%M").to_string(),
            "2026-01-06 17:00"
        );
    }

    #[test]
    fn test_weekend_and_holiday_skipping_and_negative_lag() {
        let holidays = vec![HolidayEntry {
            id: "h1".into(),
            project_id: "p1".into(),
            holiday_date: "2026-01-12".into(), // Monday
            title: "Research Holiday".into(),
            description: None,
            category: "holiday".into(),
            created_at: "2026-01-01T00:00:00Z".into(),
        }];
        let cal = ScheduleCalendar::from_settings(&default_settings(None), &holidays).unwrap();
        // Friday 2026-01-09 09:00 + 8h = Friday 17:00; next start skips Sat/Sun + Mon holiday -> Tue 2026-01-13 09:00
        let fri_start = cal.parse_datetime("2026-01-09", false).unwrap();
        let next_start = cal.working_offset_to_start_dt(fri_start, 480).unwrap();
        assert_eq!(
            next_start.format("%Y-%m-%d %H:%M").to_string(),
            "2026-01-13 09:00"
        );

        // Negative lag (-4h = -240m) from Tue 09:00 steps back across Mon holiday + weekend to Fri 13:00
        let back = cal.add_working_minutes(next_start, -240).unwrap();
        assert_eq!(
            back.format("%Y-%m-%d %H:%M").to_string(),
            "2026-01-09 13:00"
        );
    }

    #[test]
    fn test_leap_year_and_partial_workday_with_breaks() {
        let mut settings = default_settings(None);
        settings.break_intervals = vec![BreakInterval {
            start: "12:00".into(),
            end: "13:00".into(),
            label: Some("Lunch".into()),
        }];
        let cal = ScheduleCalendar::from_settings(&settings, &[]).unwrap();
        assert_eq!(cal.working_minutes_per_day, 420); // 7 hours net

        // 2024 is a leap year: Feb 28 + 2 working days (14h = 840m) -> Feb 29 17:00
        let feb28 = cal.parse_datetime("2024-02-28", false).unwrap();
        let feb29_end = cal.working_offset_to_finish_dt(feb28, 840, 420).unwrap();
        assert_eq!(
            feb29_end.format("%Y-%m-%d %H:%M").to_string(),
            "2024-02-29 17:00"
        );

        // Partial workday across lunch: 09:00 + 240m (4h) = 14:00 (3h before lunch + 1h after lunch)
        let after_lunch = cal.add_working_minutes(feb28, 240).unwrap();
        assert_eq!(
            after_lunch.format("%Y-%m-%d %H:%M").to_string(),
            "2024-02-28 14:00"
        );
    }

    #[test]
    fn test_dst_transition_america_new_york() {
        let mut settings = default_settings(None);
        settings.timezone = "America/New_York".into();
        let cal = ScheduleCalendar::from_settings(&settings, &[]).unwrap();
        // Spring forward in US: 2026-03-08 (Sunday)
        let fri = cal.parse_datetime("2026-03-06", false).unwrap();
        let mon_start = cal.working_offset_to_start_dt(fri, 480).unwrap();
        assert_eq!(
            mon_start.format("%Y-%m-%d %H:%M").to_string(),
            "2026-03-09 09:00"
        );
    }

    #[test]
    fn test_invalid_calendar_rejected() {
        let mut bad = default_settings(None);
        bad.timezone = "Invalid/Timezone_Place".into();
        assert!(ScheduleCalendar::from_settings(&bad, &[]).is_err());

        let mut bad_hours = default_settings(None);
        bad_hours.workday_start = "18:00".into();
        bad_hours.workday_end = "09:00".into();
        assert!(ScheduleCalendar::from_settings(&bad_hours, &[]).is_err());
    }
}
