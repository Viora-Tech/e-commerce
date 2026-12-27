//! Errors from parsing or rendering a template. A failed section renders a comment in the
//! page (see `render.ts`), so callers mostly need the kind and a message.

use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorKind {
    /// The text could not be split into tokens (`{% x` never closed).
    Tokenize,
    /// A tag or expression is malformed, or a tag is unknown.
    Parse,
    /// Rendering failed (a filter refused its input, a snippet is missing).
    Render,
    /// A render limit ran out: time, output size, memory, nesting.
    Limit,
}

#[derive(Clone, Debug)]
pub struct Error {
    pub kind: ErrorKind,
    pub message: String,
}

impl Error {
    pub fn tokenize(m: impl Into<String>) -> Self {
        Error { kind: ErrorKind::Tokenize, message: m.into() }
    }
    pub fn parse(m: impl Into<String>) -> Self {
        Error { kind: ErrorKind::Parse, message: m.into() }
    }
    pub fn render(m: impl Into<String>) -> Self {
        Error { kind: ErrorKind::Render, message: m.into() }
    }
    pub fn limit(m: impl Into<String>) -> Self {
        Error { kind: ErrorKind::Limit, message: m.into() }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}: {}", self.kind, self.message)
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;
