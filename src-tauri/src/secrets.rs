//! The Anthropic API key, kept in the OS credential store (Windows Credential
//! Manager), never in the database, never sent to the UI. The UI only ever
//! learns whether a key is set and its last four characters.

use serde::Serialize;
use specta::Type;

use crate::error::{AppError, AppResult};

pub const SERVICE: &str = "hitbox-factory";
const ACCOUNT: &str = "anthropic-api-key";

#[derive(Serialize, Type, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyStatus {
    pub set: bool,
    /// `…a1b2`, so you can tell which key it is.
    pub hint: Option<String>,
}

pub struct KeyStore {
    service: String,
}

impl KeyStore {
    pub fn app() -> Self {
        Self::with_service(SERVICE)
    }

    /// A separate store entry: tests use their own, never the real one.
    pub fn with_service(service: &str) -> Self {
        Self { service: service.to_string() }
    }

    fn entry(&self) -> AppResult<keyring::Entry> {
        keyring::Entry::new(&self.service, ACCOUNT).map_err(store_error)
    }

    pub fn set(&self, key: &str) -> AppResult<ApiKeyStatus> {
        let key = key.trim();
        if !key.starts_with("sk-ant-") || key.len() < 24 || key.chars().any(char::is_whitespace) {
            return Err(AppError::Invalid("That doesn't look like an Anthropic API key (they start with sk-ant-).".into()));
        }
        self.entry()?.set_password(key).map_err(store_error)?;
        self.status()
    }

    pub fn get(&self) -> AppResult<Option<String>> {
        match self.entry()?.get_password() {
            Ok(k) => Ok(Some(k)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(store_error(e)),
        }
    }

    pub fn clear(&self) -> AppResult<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(store_error(e)),
        }
    }

    pub fn status(&self) -> AppResult<ApiKeyStatus> {
        Ok(match self.get()? {
            Some(k) => ApiKeyStatus { set: true, hint: Some(format!("…{}", &k[k.len().saturating_sub(4)..])) },
            None => ApiKeyStatus { set: false, hint: None },
        })
    }
}

fn store_error(e: keyring::Error) -> AppError {
    // Never include the secret in an error. keyring errors don't, but be explicit.
    AppError::Other(format!("The system credential store refused: {e}"))
}
