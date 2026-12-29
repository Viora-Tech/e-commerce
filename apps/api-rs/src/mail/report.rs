//! The team reports' own layout (`PerformanceReportEmail`, emails/performance-report*.tsx) is
//! not drawn in Rust yet: `render` answers None and the caller hands the send back to TS.
use super::EmailBody;
use serde_json::Value;

pub fn render(_id: &str, _d: &Value) -> Option<EmailBody> {
    None
}
