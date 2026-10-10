//! One error type for every command. It crosses to the frontend as
//! `{ kind, message }`, so the UI can branch on `kind` and show `message`.

use serde::Serialize;
use specta::Type;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    NotFound(String),
    /// Bad input from the UI: a message meant for the user.
    #[error("{0}")]
    Invalid(String),
    /// The folder exists but isn't in a git repository (the UI offers `git init`).
    #[error("{0}")]
    NotARepo(String),
    /// The main checkout has uncommitted changes, so a merge into it, or a
    /// card starting in it, must wait (the UI opens the resolver for them).
    #[error("{0}")]
    MainDirty(String),
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("database migration failed: {0}")]
    Migration(#[from] rusqlite_migration::Error),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Other(String),
}

pub type AppResult<T> = Result<T, AppError>;

#[derive(Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    NotFound,
    Invalid,
    NotARepo,
    MainDirty,
    Internal,
}

#[derive(Serialize, Type)]
pub struct ErrorPayload {
    pub kind: ErrorKind,
    pub message: String,
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let kind = match self {
            AppError::NotFound(_) => ErrorKind::NotFound,
            AppError::Invalid(_) => ErrorKind::Invalid,
            AppError::NotARepo(_) => ErrorKind::NotARepo,
            AppError::MainDirty(_) => ErrorKind::MainDirty,
            _ => ErrorKind::Internal,
        };
        ErrorPayload { kind, message: self.to_string() }.serialize(s)
    }
}

// Commands return AppResult<T>; specta needs to know the error's TS shape.
impl Type for AppError {
    fn definition(types: &mut specta::Types) -> specta::datatype::DataType {
        ErrorPayload::definition(types)
    }
}
