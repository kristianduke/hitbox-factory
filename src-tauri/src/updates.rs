//! Over-the-air updates, through tauri-plugin-updater, from a Backblaze B2
//! bucket that `scripts/release.mjs` publishes to.
//!
//! The feed's address is built in at compile time (`HF_UPDATE_URL`, the
//! folder holding `latest.json`), so the bucket isn't in the source. A build
//! without one has updates off. For a **private** bucket, the build also
//! carries a read-only B2 application key (`HF_UPDATE_KEY_ID`,
//! `HF_UPDATE_APP_KEY`): each check trades it for a download token and sends
//! that on the feed and installer requests. Make that key read-only and
//! limited to the bucket: anyone with the installer can dig it out, and all
//! it should let them do is download Hitbox Factory.
//!
//! The same variables at runtime override the built-in ones, for testing an
//! update against a local feed from `npm run tauri dev`.
//!
//! Updates are signed: the plugin checks each against the public key in
//! tauri.conf.json before installing.

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Url};
use tauri_plugin_updater::{Update, UpdaterExt};
use tauri_specta::Event;

use crate::error::{AppError, AppResult};

#[derive(Serialize, Type, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppVersion {
    pub version: String,
    /// This build knows where its updates come from.
    pub updates: bool,
}

#[derive(Serialize, Type, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub notes: Option<String>,
    pub date: Option<String>,
}

/// Download progress while installing an update.
#[derive(Serialize, Deserialize, Type, Clone, Debug, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    #[specta(type = specta_typescript::Number)]
    pub done: f64,
    #[specta(type = specta_typescript::Number)]
    pub total: Option<f64>,
}

fn setting(name: &str, built_in: Option<&'static str>) -> Option<String> {
    std::env::var(name).ok().or(built_in.map(str::to_string)).map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn feed() -> Option<String> {
    setting("HF_UPDATE_URL", option_env!("HF_UPDATE_URL")).map(|u| u.trim_end_matches('/').to_string())
}

pub fn version(app: &AppHandle) -> AppVersion {
    AppVersion { version: app.package_info().version.to_string(), updates: feed().is_some() }
}

/// A B2 download token from the built-in read-only key, if there is one.
async fn b2_token() -> AppResult<Option<String>> {
    let (Some(id), Some(key)) = (
        setting("HF_UPDATE_KEY_ID", option_env!("HF_UPDATE_KEY_ID")),
        setting("HF_UPDATE_APP_KEY", option_env!("HF_UPDATE_APP_KEY")),
    ) else {
        return Ok(None);
    };
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Account {
        authorization_token: String,
    }
    use base64::Engine;
    let basic = base64::engine::general_purpose::STANDARD.encode(format!("{id}:{key}"));
    let res = reqwest::Client::new()
        .get("https://api.backblazeb2.com/b2api/v3/b2_authorize_account")
        .header("Authorization", format!("Basic {basic}"))
        .send()
        .await
        .map_err(|e| AppError::Other(format!("Couldn't reach the update server: {e}")))?;
    if !res.status().is_success() {
        return Err(AppError::Other(format!("The update server refused this build's key ({}).", res.status())));
    }
    let account: Account = res.json().await.map_err(|e| AppError::Other(e.to_string()))?;
    Ok(Some(account.authorization_token))
}

async fn find(app: &AppHandle) -> AppResult<Option<Update>> {
    let base = feed().ok_or_else(|| AppError::Invalid("This build has no update feed.".into()))?;
    let url = Url::parse(&format!("{base}/latest.json")).map_err(|e| AppError::Other(e.to_string()))?;
    let mut builder = app.updater_builder().endpoints(vec![url]).map_err(|e| AppError::Other(e.to_string()))?;
    if let Some(token) = b2_token().await? {
        // Sent on the feed request and the installer download alike.
        builder = builder.header("Authorization", token).map_err(|e| AppError::Other(e.to_string()))?;
    }
    builder
        .build()
        .map_err(|e| AppError::Other(e.to_string()))?
        .check()
        .await
        .map_err(|e| AppError::Other(format!("Couldn't check for updates: {e}")))
}

pub async fn check(app: &AppHandle) -> AppResult<Option<UpdateInfo>> {
    Ok(find(app).await?.map(|u| UpdateInfo {
        version: u.version.clone(),
        notes: u.body.clone(),
        date: u.date.map(|d| d.to_string()),
    }))
}

/// Download the newer version (progress as [`UpdateProgress`]), install it and
/// restart. Running agents are stopped by the restart, as on any quit.
pub async fn install(app: &AppHandle) -> AppResult<()> {
    let update = find(app).await?.ok_or_else(|| AppError::Invalid("There's no update to install.".into()))?;
    let mut done = 0u64;
    let events = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                done += chunk as u64;
                let _ = UpdateProgress { done: done as f64, total: total.map(|t| t as f64) }.emit(&events);
            },
            || {},
        )
        .await
        .map_err(|e| AppError::Other(format!("The update failed: {e}")))?;
    app.restart();
}
