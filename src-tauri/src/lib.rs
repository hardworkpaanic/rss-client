use std::{
    collections::{HashMap, HashSet},
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, RwLock,
    },
    thread,
    time::Duration,
};

use chrono::{DateTime, Datelike, Local, Utc};
use feed_rs::parser;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use url::Url;
use uuid::Uuid;

const SCHEMA_VERSION: &str = "v1";
const APP_SNAPSHOT_UPDATED: &str = "app_snapshot_updated";
const FEED_ENTRIES_UPDATED: &str = "feed_entries_updated";
const FEED_STATUS_UPDATED: &str = "feed_status_updated";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceConfig {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderConfig {
    pub id: String,
    pub name: String,
    pub workspace_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedConfig {
    pub id: String,
    pub title: String,
    pub url: String,
    pub interval_seconds: u64,
    pub folder_id: String,
    pub workspace_id: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UiState {
    pub active_workspace_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub version: String,
    pub ui: UiState,
    pub workspaces: Vec<WorkspaceConfig>,
    pub folders: Vec<FolderConfig>,
    pub feeds: Vec<FeedConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedEntry {
    pub id: String,
    pub feed_id: String,
    pub title: String,
    pub url: String,
    pub description: String,
    pub published_at: String,
    pub publisher: String,
    pub thumbnail_url: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct FeedHealth {
    pub last_fetched_at: Option<String>,
    pub last_success_at: Option<String>,
    pub last_error: Option<String>,
    #[serde(default)] // Добавьте для обратной совместимости
    pub is_fetching: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)] // Добавлен Default
pub struct FeedCacheBucket {
    pub entries: Vec<FeedEntry>,
    pub health: FeedHealth,
    #[serde(default)] // Для обратной совместимости
    pub read_entry_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedCache {
    pub version: String,
    pub feeds: HashMap<String, FeedCacheBucket>,
    #[serde(default)]
    pub favorites: Vec<FeedEntry>,
    #[serde(default)]
    pub last_monthly_cleanup: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSnapshot {
    pub config: AppConfig,
    pub cache: FeedCache,
}

#[derive(Debug, Clone, Serialize)]
pub struct FeedEntriesUpdatedEvent {
    pub feed_id: String,
    pub entries: Vec<FeedEntry>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FeedStatusUpdatedEvent {
    pub feed_id: String,
    pub health: FeedHealth,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppSnapshotUpdatedEvent {
    pub snapshot: AppSnapshot,
}

#[derive(Debug, Deserialize)]
pub struct CreateWorkspaceInput {
    pub id: Option<String>,
    pub name: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateFolderInput {
    pub id: Option<String>,
    pub name: String,
    pub workspace_id: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateFeedInput {
    pub id: Option<String>,
    pub title: String,
    pub url: String,
    pub interval_seconds: u64,
    pub folder_id: String,
    pub workspace_id: String,
    pub enabled: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateFeedInput {
    pub id: String,
    pub title: String,
    pub url: String,
    pub interval_seconds: u64,
    pub folder_id: String,
    pub workspace_id: String,
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportMode {
    Replace,
    Merge,
}

#[derive(Debug, Clone)]
struct PollingTask {
    stop: Arc<AtomicBool>,
    handle: Arc<Mutex<Option<thread::JoinHandle<()>>>>,
}

impl PollingTask {
    fn stop_and_join(&self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Ok(mut maybe_handle) = self.handle.lock() {
            if let Some(handle) = maybe_handle.take() {
                let _ = handle.join();
            }
        }
    }
}

#[derive(Debug)]
struct AppStateInner {
    config: RwLock<AppConfig>,
    cache: RwLock<FeedCache>,
    tasks: Mutex<HashMap<String, PollingTask>>,
    config_path: PathBuf,
    cache_path: PathBuf,
}

#[derive(Clone, Debug)]
pub struct AppState {
    inner: Arc<AppStateInner>,
}

// Этот код определяет значение по умолчанию, можно задавть начальные значения
impl Default for AppConfig {
    fn default() -> Self {
        let workspace_id = generate_id("ws");
        Self {
            version: SCHEMA_VERSION.to_string(),
            ui: UiState {
                active_workspace_id: Some(workspace_id.clone()),
            },
            workspaces: vec![WorkspaceConfig {
                id: workspace_id,
                name: "Default".to_string(),
            }],
            folders: Vec::new(),
            feeds: Vec::new(),
        }
    }
}

impl Default for FeedCache {
    fn default() -> Self {
        Self {
            version: SCHEMA_VERSION.to_string(),
            feeds: HashMap::new(),
            favorites: Vec::new(),
            last_monthly_cleanup: String::new(),
        }
    }
}

impl AppState {
    fn initialize(app: &AppHandle) -> Result<Self, String> {
        let app_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|error| format!("failed to get app data dir: {error}"))?;
        fs::create_dir_all(&app_data_dir)
            .map_err(|error| format!("failed to create app data dir: {error}"))?;

        let config_path = app_data_dir.join("app_config.json");
        let cache_path = app_data_dir.join("feed_cache.json");

        let mut config = load_or_default::<AppConfig>(&config_path)?;
        config.version = SCHEMA_VERSION.to_string();
        validate_config(&config)?;

        let mut cache = load_or_default::<FeedCache>(&cache_path)?;
        cache.version = SCHEMA_VERSION.to_string();
        let cleanup_marker = current_month_marker();
        monthly_cleanup_if_needed(&mut cache, &cleanup_marker);

        let state = Self {
            inner: Arc::new(AppStateInner {
                config: RwLock::new(config),
                cache: RwLock::new(cache),
                tasks: Mutex::new(HashMap::new()),
                config_path,
                cache_path,
            }),
        };

        state.persist_config()?;
        state.persist_cache()?;
        Ok(state)
    }

    fn snapshot(&self) -> AppSnapshot {
        let config = self
            .inner
            .config
            .read()
            .expect("config lock poisoned")
            .clone();
        let cache = self
            .inner
            .cache
            .read()
            .expect("cache lock poisoned")
            .clone();
        AppSnapshot { config, cache }
    }

    fn persist_config(&self) -> Result<(), String> {
        let config = self
            .inner
            .config
            .read()
            .map_err(|_| "config lock poisoned".to_string())?;
        write_json_file(&self.inner.config_path, &*config)
    }

    fn persist_cache(&self) -> Result<(), String> {
        let cache = self
            .inner
            .cache
            .read()
            .map_err(|_| "cache lock poisoned".to_string())?;
        write_json_file(&self.inner.cache_path, &*cache)
    }

    fn emit_snapshot(&self, app: &AppHandle) {
        let event = AppSnapshotUpdatedEvent {
            snapshot: self.snapshot(),
        };
        let _ = app.emit(APP_SNAPSHOT_UPDATED, event);
    }

    fn emit_feed_entries(&self, app: &AppHandle, feed_id: String, entries: Vec<FeedEntry>) {
        let _ = app.emit(
            FEED_ENTRIES_UPDATED,
            FeedEntriesUpdatedEvent { feed_id, entries },
        );
    }

    fn emit_feed_status(&self, app: &AppHandle, feed_id: String, health: FeedHealth) {
        let _ = app.emit(
            FEED_STATUS_UPDATED,
            FeedStatusUpdatedEvent { feed_id, health },
        );
    }

    fn get_feed(&self, feed_id: &str) -> Option<FeedConfig> {
        self.inner
            .config
            .read()
            .ok()
            .and_then(|config| config.feeds.iter().find(|feed| feed.id == feed_id).cloned())
    }

    fn start_all_polling(&self, app: &AppHandle) {
        let feed_ids = self
            .inner
            .config
            .read()
            .expect("config lock poisoned")
            .feeds
            .iter()
            .filter(|feed| feed.enabled)
            .map(|feed| feed.id.clone())
            .collect::<Vec<_>>();

        for feed_id in feed_ids {
            self.restart_polling_for_feed(app, &feed_id);
        }
    }

    fn stop_all_polling(&self) {
        let tasks = {
            let mut registry = self.inner.tasks.lock().expect("tasks lock poisoned");
            std::mem::take(&mut *registry)
        };

        for (_, task) in tasks {
            task.stop_and_join();
        }
    }

    fn reconcile_polling(&self, app: &AppHandle) {
        self.stop_all_polling();
        self.start_all_polling(app);
    }

    fn stop_polling_for_feed(&self, feed_id: &str) {
        let task = {
            let mut registry = self.inner.tasks.lock().expect("tasks lock poisoned");
            registry.remove(feed_id)
        };

        if let Some(task) = task {
            task.stop_and_join();
        }
    }

    fn restart_polling_for_feed(&self, app: &AppHandle, feed_id: &str) {
        self.stop_polling_for_feed(feed_id);

        let Some(feed) = self.get_feed(feed_id) else {
            return;
        };

        if !feed.enabled {
            return;
        }

        let stop = Arc::new(AtomicBool::new(false));
        let state = self.clone();
        let app_handle = app.clone();
        let feed_id_owned = feed_id.to_string();
        let stop_for_thread = Arc::clone(&stop);

        let handle = thread::spawn(move || {
            while !stop_for_thread.load(Ordering::Relaxed) {
                state.fetch_and_store_feed(&app_handle, &feed_id_owned);

                let interval_seconds = state
                    .get_feed(&feed_id_owned)
                    .map(|current_feed| current_feed.interval_seconds)
                    .unwrap_or(30);

                for _ in 0..interval_seconds {
                    if stop_for_thread.load(Ordering::Relaxed) {
                        break;
                    }
                    thread::sleep(Duration::from_secs(1));
                }
            }
        });

        let task = PollingTask {
            stop,
            handle: Arc::new(Mutex::new(Some(handle))),
        };

        self.inner
            .tasks
            .lock()
            .expect("tasks lock poisoned")
            .insert(feed_id.to_string(), task);
    }

    fn fetch_and_store_feed(&self, app: &AppHandle, feed_id: &str) {
        let Some(feed) = self.get_feed(feed_id) else {
            return;
        };

        self.set_feed_fetching_state(app, &feed.id, true);
        let fetched_at = now_iso();

        match fetch_feed_entries(&feed) {
            Ok(entries) => {
                let mut health_to_emit = FeedHealth::default();

                if let Ok(mut cache) = self.inner.cache.write() {
                    let bucket = cache.feeds.entry(feed.id.clone()).or_default();
                    bucket.entries = entries.clone();
                    bucket.health.last_fetched_at = Some(fetched_at.clone());
                    bucket.health.last_success_at = Some(fetched_at.clone());
                    bucket.health.last_error = None;
                    bucket.health.is_fetching = false;
                    health_to_emit = bucket.health.clone();
                }

                let _ = self.persist_cache();
                self.emit_feed_entries(app, feed.id.clone(), entries);
                self.emit_feed_status(app, feed.id, health_to_emit);
            }
            Err(error) => {
                let mut health_to_emit = FeedHealth::default();

                if let Ok(mut cache) = self.inner.cache.write() {
                    let bucket = cache.feeds.entry(feed.id.clone()).or_default();
                    bucket.health.last_fetched_at = Some(fetched_at);
                    bucket.health.last_error = Some(error);
                    bucket.health.is_fetching = false;
                    health_to_emit = bucket.health.clone();
                }

                let _ = self.persist_cache();
                self.emit_feed_status(app, feed.id, health_to_emit);
            }
        }
    }

    fn set_feed_fetching_state(&self, app: &AppHandle, feed_id: &str, is_fetching: bool) {
        let mut health_to_emit = FeedHealth::default();

        if let Ok(mut cache) = self.inner.cache.write() {
            let bucket = cache.feeds.entry(feed_id.to_string()).or_default();
            bucket.health.is_fetching = is_fetching;
            health_to_emit = bucket.health.clone();
        }

        let _ = self.persist_cache();
        self.emit_feed_status(app, feed_id.to_string(), health_to_emit);
    }
}

#[tauri::command]
fn get_app_snapshot(state: State<'_, AppState>) -> AppSnapshot {
    state.snapshot()
}

#[tauri::command]
fn export_config(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let config = state
        .inner
        .config
        .read()
        .map_err(|_| "config lock poisoned".to_string())?
        .clone();
    write_json_file(Path::new(&path), &config)
}

#[tauri::command]
fn pick_export_path() -> Option<String> {
    rfd::FileDialog::new()
        .set_file_name("app_config.json")
        .save_file()
        .map(|path| path.to_string_lossy().to_string())
}

#[tauri::command]
fn refresh_feed(app: AppHandle, state: State<'_, AppState>, feed_id: String) -> Result<(), String> {
    if state.get_feed(&feed_id).is_none() {
        return Err("feed not found".to_string());
    }

    let app_state = state.inner().clone();
    let app_handle = app.clone();
    let feed_id_owned = feed_id.clone();

    thread::spawn(move || {
        app_state.fetch_and_store_feed(&app_handle, &feed_id_owned);
    });

    Ok(())
}

#[tauri::command]
fn mark_entry_read(
    app: AppHandle,
    state: State<'_, AppState>,
    feed_id: String,
    entry_id: String,
) -> Result<AppSnapshot, String> {
    {
        let mut cache = state
            .inner
            .cache
            .write()
            .map_err(|_| "cache lock poisoned".to_string())?;

        let bucket = cache
            .feeds
            .get_mut(&feed_id)
            .ok_or_else(|| "feed cache not found".to_string())?;

        if !bucket.entries.iter().any(|entry| entry.id == entry_id) {
            return Err("entry not found".to_string());
        }

        if !bucket.read_entry_ids.iter().any(|id| id == &entry_id) {
            bucket.read_entry_ids.push(entry_id);
        }
    }

    state.persist_cache()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn toggle_favorite_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    feed_id: String,
    entry_id: String,
) -> Result<AppSnapshot, String> {
    {
        let mut cache = state
            .inner
            .cache
            .write()
            .map_err(|_| "cache lock poisoned".to_string())?;

        if let Some(index) = favorite_index(&cache.favorites, &feed_id, &entry_id) {
            cache.favorites.remove(index);
        } else {
            let bucket = cache
                .feeds
                .get(&feed_id)
                .ok_or_else(|| "feed cache not found".to_string())?;
            let entry = bucket
                .entries
                .iter()
                .find(|entry| entry.id == entry_id)
                .cloned()
                .ok_or_else(|| "entry not found".to_string())?;
            cache.favorites.push(entry);
        }
    }

    state.persist_cache()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn clear_cache_preserving_favorites(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<AppSnapshot, String> {
    {
        let mut cache = state
            .inner
            .cache
            .write()
            .map_err(|_| "cache lock poisoned".to_string())?;
        clear_cache_preserving_favorites_in_place(&mut cache);
        cache.last_monthly_cleanup = current_month_marker();
    }

    state.persist_cache()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn clear_favorites(app: AppHandle, state: State<'_, AppState>) -> Result<AppSnapshot, String> {
    {
        let mut cache = state
            .inner
            .cache
            .write()
            .map_err(|_| "cache lock poisoned".to_string())?;
        clear_favorites_in_place(&mut cache);
    }

    state.persist_cache()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn mark_all_entries_read(app: AppHandle, state: State<'_, AppState>) -> Result<AppSnapshot, String> {
    {
        let mut cache = state
            .inner
            .cache
            .write()
            .map_err(|_| "cache lock poisoned".to_string())?;

        for bucket in cache.feeds.values_mut() {
            let existing = bucket.read_entry_ids.iter().cloned().collect::<HashSet<_>>();
            let mut next = existing;
            for entry in &bucket.entries {
                next.insert(entry.id.clone());
            }
            bucket.read_entry_ids = next.into_iter().collect();
        }
    }

    state.persist_cache()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn create_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateWorkspaceInput,
) -> Result<AppSnapshot, String> {
    let workspace = WorkspaceConfig {
        id: input.id.unwrap_or_else(|| generate_id("ws")),
        name: input.name.trim().to_string(),
    };

    if workspace.name.is_empty() {
        return Err("workspace name is required".to_string());
    }

    {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;

        if config.workspaces.iter().any(|item| item.id == workspace.id) {
            return Err("workspace id already exists".to_string());
        }

        config.workspaces.push(workspace.clone());

        if config.ui.active_workspace_id.is_none() {
            config.ui.active_workspace_id = Some(workspace.id);
        }

        validate_config(&config)?;
    }

    state.persist_config()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn create_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateFolderInput,
) -> Result<AppSnapshot, String> {
    let folder = FolderConfig {
        id: input.id.unwrap_or_else(|| generate_id("folder")),
        name: input.name.trim().to_string(),
        workspace_id: input.workspace_id,
    };

    if folder.name.is_empty() {
        return Err("folder name is required".to_string());
    }

    {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;

        if config.folders.iter().any(|item| item.id == folder.id) {
            return Err("folder id already exists".to_string());
        }

        config.folders.push(folder);
        validate_config(&config)?;
    }

    state.persist_config()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn create_feed(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateFeedInput,
) -> Result<AppSnapshot, String> {
    let feed = FeedConfig {
        id: input.id.unwrap_or_else(|| generate_id("feed")),
        title: input.title.trim().to_string(),
        url: input.url.trim().to_string(),
        interval_seconds: input.interval_seconds,
        folder_id: input.folder_id,
        workspace_id: input.workspace_id,
        enabled: input.enabled.unwrap_or(true),
    };

    if feed.title.is_empty() {
        return Err("feed title is required".to_string());
    }

    {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;

        if config.feeds.iter().any(|item| item.id == feed.id) {
            return Err("feed id already exists".to_string());
        }

        config.feeds.push(feed.clone());
        validate_config(&config)?;
    }

    state.persist_config()?;
    state.emit_snapshot(&app);
    state.restart_polling_for_feed(&app, &feed.id);
    Ok(state.snapshot())
}

#[tauri::command]
fn update_feed(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdateFeedInput,
) -> Result<AppSnapshot, String> {
    {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;

        let feed = config
            .feeds
            .iter_mut()
            .find(|item| item.id == input.id)
            .ok_or_else(|| "feed not found".to_string())?;

        feed.title = input.title.trim().to_string();
        feed.url = input.url.trim().to_string();
        feed.interval_seconds = input.interval_seconds;
        feed.folder_id = input.folder_id;
        feed.workspace_id = input.workspace_id;
        feed.enabled = input.enabled.unwrap_or(true);

        validate_config(&config)?;
    }

    state.persist_config()?;
    state.emit_snapshot(&app);
    state.restart_polling_for_feed(&app, &input.id);
    Ok(state.snapshot())
}

#[tauri::command]
fn delete_feed(
    app: AppHandle,
    state: State<'_, AppState>,
    feed_id: String,
) -> Result<AppSnapshot, String> {
    {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;
        delete_feed_from_config(&mut config, &feed_id)?;
    }

    state.stop_polling_for_feed(&feed_id);

    {
        let mut cache = state
            .inner
            .cache
            .write()
            .map_err(|_| "cache lock poisoned".to_string())?;
        cache.feeds.remove(&feed_id);
    }

    state.persist_config()?;
    state.persist_cache()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn delete_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_id: String,
) -> Result<AppSnapshot, String> {
    let feed_ids_to_delete = {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;
        delete_folder_from_config(&mut config, &folder_id)?
    };

    for feed_id in &feed_ids_to_delete {
        state.stop_polling_for_feed(feed_id);
    }

    {
        let mut cache = state
            .inner
            .cache
            .write()
            .map_err(|_| "cache lock poisoned".to_string())?;

        for feed_id in &feed_ids_to_delete {
            cache.feeds.remove(feed_id);
        }
    }

    state.persist_config()?;
    state.persist_cache()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn delete_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<AppSnapshot, String> {
    let feed_ids_to_delete = {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;
        delete_workspace_from_config(&mut config, &workspace_id)?
    };

    for feed_id in &feed_ids_to_delete {
        state.stop_polling_for_feed(feed_id);
    }

    {
        let mut cache = state
            .inner
            .cache
            .write()
            .map_err(|_| "cache lock poisoned".to_string())?;

        for feed_id in &feed_ids_to_delete {
            cache.feeds.remove(feed_id);
        }
    }

    state.persist_config()?;
    state.persist_cache()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

#[tauri::command]
fn set_active_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<AppSnapshot, String> {
    {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;

        if !config.workspaces.iter().any(|item| item.id == workspace_id) {
            return Err("workspace not found".to_string());
        }

        config.ui.active_workspace_id = Some(workspace_id);
    }

    state.persist_config()?;
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

fn delete_feed_from_config(config: &mut AppConfig, feed_id: &str) -> Result<(), String> {
    let before = config.feeds.len();
    config.feeds.retain(|feed| feed.id != feed_id);
    if before == config.feeds.len() {
        return Err("feed not found".to_string());
    }

    validate_config(config)?;
    Ok(())
}

fn delete_folder_from_config(config: &mut AppConfig, folder_id: &str) -> Result<Vec<String>, String> {
    if !config.folders.iter().any(|folder| folder.id == folder_id) {
        return Err("folder not found".to_string());
    }

    let feed_ids = config
        .feeds
        .iter()
        .filter(|feed| feed.folder_id == folder_id)
        .map(|feed| feed.id.clone())
        .collect::<Vec<_>>();

    config.feeds.retain(|feed| feed.folder_id != folder_id);
    config.folders.retain(|folder| folder.id != folder_id);

    validate_config(config)?;
    Ok(feed_ids)
}

fn delete_workspace_from_config(
    config: &mut AppConfig,
    workspace_id: &str,
) -> Result<Vec<String>, String> {
    if !config.workspaces.iter().any(|workspace| workspace.id == workspace_id) {
        return Err("workspace not found".to_string());
    }

    let folder_ids = config
        .folders
        .iter()
        .filter(|folder| folder.workspace_id == workspace_id)
        .map(|folder| folder.id.clone())
        .collect::<HashSet<_>>();

    let feed_ids = config
        .feeds
        .iter()
        .filter(|feed| {
            feed.workspace_id == workspace_id || folder_ids.contains(&feed.folder_id)
        })
        .map(|feed| feed.id.clone())
        .collect::<Vec<_>>();

    config
        .feeds
        .retain(|feed| feed.workspace_id != workspace_id && !folder_ids.contains(&feed.folder_id));
    config
        .folders
        .retain(|folder| folder.workspace_id != workspace_id);
    config
        .workspaces
        .retain(|workspace| workspace.id != workspace_id);

    if config.ui.active_workspace_id.as_deref() == Some(workspace_id) {
        config.ui.active_workspace_id = config.workspaces.first().map(|item| item.id.clone());
    }

    validate_config(config)?;
    Ok(feed_ids)
}

#[tauri::command]
fn import_config(
    app: AppHandle,
    state: State<'_, AppState>,
    mode: ImportMode,
    source: String,
) -> Result<AppSnapshot, String> {
    let imported_config = parse_import_source(&source)?;
    validate_config(&imported_config)?;

    {
        let mut config = state
            .inner
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;

        *config = match mode {
            ImportMode::Replace => imported_config,
            ImportMode::Merge => merge_configs(config.clone(), imported_config),
        };

        validate_config(&config)?;
    }

    state.persist_config()?;
    state.reconcile_polling(&app);
    state.emit_snapshot(&app);
    Ok(state.snapshot())
}

fn load_or_default<T>(path: &Path) -> Result<T, String>
where
    T: for<'de> Deserialize<'de> + Default,
{
    if !path.exists() {
        return Ok(T::default());
    }

    let content = fs::read_to_string(path)
        .map_err(|error| format!("failed to read {}: {error}", path.display()))?;

    serde_json::from_str(&content)
        .map_err(|error| format!("failed to parse {}: {error}", path.display()))
}

fn write_json_file<T>(path: &Path, value: &T) -> Result<(), String>
where
    T: Serialize,
{
    let content = serde_json::to_string_pretty(value)
        .map_err(|error| format!("failed to serialize json: {error}"))?;

    fs::write(path, content).map_err(|error| format!("failed to write {}: {error}", path.display()))
}

fn generate_id(prefix: &str) -> String {
    format!("{prefix}-{}", Uuid::new_v4())
}

fn fallback_entry_id(feed_id: &str, url: &str, title: &str, published_at: &str) -> String {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    feed_id.hash(&mut hasher);
    url.hash(&mut hasher);
    title.hash(&mut hasher);
    published_at.hash(&mut hasher);
    format!("entry-{:x}", hasher.finish())
}

fn favorite_index(favorites: &[FeedEntry], feed_id: &str, entry_id: &str) -> Option<usize> {
    favorites
        .iter()
        .position(|entry| entry.feed_id == feed_id && entry.id == entry_id)
}

fn clear_cache_preserving_favorites_in_place(cache: &mut FeedCache) {
    for bucket in cache.feeds.values_mut() {
        bucket.entries.clear();
        bucket.read_entry_ids.clear();
    }
}

fn clear_favorites_in_place(cache: &mut FeedCache) {
    cache.favorites.clear();
}

fn current_month_marker() -> String {
    let now = Local::now();
    format!("{:04}-{:02}", now.year(), now.month())
}

fn month_marker_from_string(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.len() >= 7 {
        let prefix = &trimmed[..7];
        if prefix.chars().enumerate().all(|(index, ch)| {
            if index == 4 {
                ch == '-'
            } else {
                ch.is_ascii_digit()
            }
        }) {
            return Some(prefix.to_string());
        }
    }

    DateTime::parse_from_rfc3339(trimmed)
        .ok()
        .map(|parsed| format!("{:04}-{:02}", parsed.year(), parsed.month()))
}

fn monthly_cleanup_if_needed(cache: &mut FeedCache, current_marker: &str) -> bool {
    let normalized_current = month_marker_from_string(current_marker)
        .unwrap_or_else(|| current_marker.trim().to_string());
    let normalized_last = month_marker_from_string(&cache.last_monthly_cleanup);

    if normalized_last.as_deref() == Some(normalized_current.as_str()) {
        return false;
    }

    clear_cache_preserving_favorites_in_place(cache);
    cache.last_monthly_cleanup = normalized_current;
    true
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

fn parse_import_source(source: &str) -> Result<AppConfig, String> {
    let raw = if source.trim_start().starts_with('{') {
        source.to_string()
    } else {
        fs::read_to_string(source)
            .map_err(|error| format!("failed to read import source: {error}"))?
    };

    let mut config: AppConfig =
        serde_json::from_str(&raw).map_err(|error| format!("invalid import json: {error}"))?;
    config.version = SCHEMA_VERSION.to_string();
    Ok(config)
}

fn validate_config(config: &AppConfig) -> Result<(), String> {
    if config.version.trim().is_empty() {
        return Err("config version is required".to_string());
    }

    let workspace_ids = unique_ids(config.workspaces.iter().map(|item| &item.id), "workspace")?;
    unique_ids(config.folders.iter().map(|item| &item.id), "folder")?;
    let feed_ids = unique_ids(config.feeds.iter().map(|item| &item.id), "feed")?;

    for folder in &config.folders {
        if folder.name.trim().is_empty() {
            return Err("folder name is required".to_string());
        }
        if !workspace_ids.contains(&folder.workspace_id) {
            return Err(format!(
                "folder {} references unknown workspace {}",
                folder.id, folder.workspace_id
            ));
        }
    }

    for feed in &config.feeds {
        if feed.title.trim().is_empty() {
            return Err(format!("feed {} title is required", feed.id));
        }
        if feed.interval_seconds == 0 {
            return Err(format!("feed {} interval_seconds must be > 0", feed.id));
        }
        Url::parse(&feed.url)
            .map_err(|error| format!("feed {} has invalid url: {error}", feed.id))?;

        if !workspace_ids.contains(&feed.workspace_id) {
            return Err(format!(
                "feed {} references unknown workspace {}",
                feed.id, feed.workspace_id
            ));
        }

        let folder = config
            .folders
            .iter()
            .find(|item| item.id == feed.folder_id)
            .ok_or_else(|| {
                format!(
                    "feed {} references unknown folder {}",
                    feed.id, feed.folder_id
                )
            })?;

        if folder.workspace_id != feed.workspace_id {
            return Err(format!("feed {} workspace/folder mismatch", feed.id));
        }
    }

    if let Some(active_workspace_id) = &config.ui.active_workspace_id {
        if !workspace_ids.contains(active_workspace_id) {
            return Err("active workspace does not exist".to_string());
        }
    }

    if feed_ids.len() != config.feeds.len() {
        return Err("duplicate feed id".to_string());
    }

    Ok(())
}

fn unique_ids<'a, I>(ids: I, label: &str) -> Result<HashSet<String>, String>
where
    I: Iterator<Item = &'a String>,
{
    let mut unique = HashSet::new();
    for id in ids {
        if id.trim().is_empty() {
            return Err(format!("{label} id is required"));
        }

        if !unique.insert(id.clone()) {
            return Err(format!("duplicate {label} id: {id}"));
        }
    }
    Ok(unique)
}

fn merge_configs(local: AppConfig, imported: AppConfig) -> AppConfig {
    let mut workspaces = local.workspaces;
    let mut folders = local.folders;
    let mut feeds = local.feeds;

    upsert_by_id(&mut workspaces, imported.workspaces);
    upsert_by_id(&mut folders, imported.folders);
    upsert_by_id(&mut feeds, imported.feeds);

    let active_workspace_id = imported
        .ui
        .active_workspace_id
        .or(local.ui.active_workspace_id);

    AppConfig {
        version: SCHEMA_VERSION.to_string(),
        ui: UiState {
            active_workspace_id,
        },
        workspaces,
        folders,
        feeds,
    }
}

fn upsert_by_id<T>(local: &mut Vec<T>, imported: Vec<T>)
where
    T: HasId,
{
    for item in imported {
        if let Some(index) = local.iter().position(|existing| existing.id() == item.id()) {
            local[index] = item;
        } else {
            local.push(item);
        }
    }
}

trait HasId {
    fn id(&self) -> &str;
}

impl HasId for WorkspaceConfig {
    fn id(&self) -> &str {
        &self.id
    }
}

impl HasId for FolderConfig {
    fn id(&self) -> &str {
        &self.id
    }
}

impl HasId for FeedConfig {
    fn id(&self) -> &str {
        &self.id
    }
}

fn fetch_feed_entries(feed: &FeedConfig) -> Result<Vec<FeedEntry>, String> {
    let client = Client::builder()
        .user_agent("tauri-rss-client/1.0")
        .build()
        .map_err(|error| format!("failed to build http client: {error}"))?;

    let response = client
        .get(&feed.url)
        .send()
        .map_err(|error| format!("request failed: {error}"))?;

    let response = response
        .error_for_status()
        .map_err(|error| format!("bad response status: {error}"))?;

    let bytes = response
        .bytes()
        .map_err(|error| format!("failed to read response body: {error}"))?;

    let parsed_feed =
        parser::parse(&bytes[..]).map_err(|error| format!("invalid rss/atom: {error}"))?;

    let publisher = parsed_feed
        .title
        .map(|title| title.content)
        .unwrap_or_else(|| feed.title.clone());

    let mut entries = Vec::new();

    for raw_entry in parsed_feed.entries {
        let title = raw_entry
            .title
            .map(|value| value.content)
            .unwrap_or_else(|| "Untitled".to_string());

        let url = raw_entry
            .links
            .first()
            .map(|link| link.href.clone())
            .unwrap_or_else(|| feed.url.clone());

        let description = raw_entry
            .summary
            .map(|value| value.content)
            .or_else(|| {
                raw_entry
                    .content
                    .as_ref()
                    .and_then(|content| content.body.clone())
            })
            .unwrap_or_default();

        let published_at = raw_entry
            .published
            .or(raw_entry.updated)
            .map(|date| date.to_rfc3339())
            .unwrap_or_else(now_iso);

        let thumbnail_url = raw_entry
            .media
            .iter()
            .flat_map(|media| media.thumbnails.iter())
            .next()
            .map(|thumbnail| thumbnail.image.uri.clone())
            .unwrap_or_default();

        let entry_id = if raw_entry.id.trim().is_empty() {
            fallback_entry_id(&feed.id, &url, &title, &published_at)
        } else {
            raw_entry.id
        };

        entries.push(FeedEntry {
            id: entry_id,
            feed_id: feed.id.clone(),
            title,
            url,
            description,
            published_at,
            publisher: publisher.clone(),
            thumbnail_url,
        });
    }

    Ok(entries)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let state = AppState::initialize(app.handle())
                .map_err(|error| std::io::Error::new(std::io::ErrorKind::Other, error))?;
            state.start_all_polling(app.handle());
            app.manage(state);
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_app_snapshot,
            export_config,
            pick_export_path,
            refresh_feed,
            mark_entry_read,
            toggle_favorite_entry,
            clear_cache_preserving_favorites,
            clear_favorites,
            mark_all_entries_read,
            create_workspace,
            create_folder,
            create_feed,
            update_feed,
            delete_feed,
            delete_folder,
            delete_workspace,
            set_active_workspace,
            import_config
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_valid_config() -> AppConfig {
        AppConfig {
            version: SCHEMA_VERSION.to_string(),
            ui: UiState {
                active_workspace_id: Some("ws-1".to_string()),
            },
            workspaces: vec![WorkspaceConfig {
                id: "ws-1".to_string(),
                name: "Main".to_string(),
            }],
            folders: vec![FolderConfig {
                id: "folder-1".to_string(),
                name: "Tech".to_string(),
                workspace_id: "ws-1".to_string(),
            }],
            feeds: vec![FeedConfig {
                id: "feed-1".to_string(),
                title: "Rust Blog".to_string(),
                url: "https://blog.rust-lang.org/feed.xml".to_string(),
                interval_seconds: 60,
                folder_id: "folder-1".to_string(),
                workspace_id: "ws-1".to_string(),
                enabled: true,
            }],
        }
    }

    #[test]
    fn config_serialization_roundtrip() {
        let config = make_valid_config();
        let raw = serde_json::to_string(&config).expect("serialize config");
        let parsed: AppConfig = serde_json::from_str(&raw).expect("parse config");
        assert_eq!(parsed.version, SCHEMA_VERSION);
        assert_eq!(parsed.feeds.len(), 1);
    }

    #[test]
    fn cache_serialization_roundtrip() {
        let mut cache = FeedCache::default();
        cache.feeds.insert(
            "feed-1".to_string(),
            FeedCacheBucket {
                entries: vec![FeedEntry {
                    id: "entry-1".to_string(),
                    feed_id: "feed-1".to_string(),
                    title: "Hello".to_string(),
                    url: "https://example.com".to_string(),
                    description: "World".to_string(),
                    published_at: now_iso(),
                    publisher: "Example".to_string(),
                    thumbnail_url: String::new(),
                }],
                health: FeedHealth {
                    last_fetched_at: Some(now_iso()),
                    last_success_at: Some(now_iso()),
                    last_error: None,
                    is_fetching: false,
                },
                read_entry_ids: vec![], // Добавлено недостающее поле
            },
        );
        cache.favorites.push(FeedEntry {
            id: "fav-1".to_string(),
            feed_id: "feed-1".to_string(),
            title: "Favorite".to_string(),
            url: "https://example.com/fav".to_string(),
            description: "Favorite item".to_string(),
            published_at: now_iso(),
            publisher: "Example".to_string(),
            thumbnail_url: String::new(),
        });
        cache.last_monthly_cleanup = "2026-05".to_string();

        let raw = serde_json::to_string(&cache).expect("serialize cache");
        let parsed: FeedCache = serde_json::from_str(&raw).expect("parse cache");
        assert_eq!(parsed.version, SCHEMA_VERSION);
        assert_eq!(parsed.feeds.len(), 1);
        assert_eq!(parsed.feeds.get("feed-1").unwrap().read_entry_ids.len(), 0);
        assert_eq!(parsed.favorites.len(), 1);
        assert_eq!(parsed.last_monthly_cleanup, "2026-05");
    }

    #[test]
    fn cache_backward_compat_defaults_new_fields() {
        let legacy = r#"{
            "version":"v1",
            "feeds":{
                "feed-1":{
                    "entries":[],
                    "health":{
                        "last_fetched_at":null,
                        "last_success_at":null,
                        "last_error":null,
                        "is_fetching":false
                    },
                    "read_entry_ids":[]
                }
            }
        }"#;

        let parsed: FeedCache = serde_json::from_str(legacy).expect("parse legacy cache");
        assert!(parsed.favorites.is_empty());
        assert!(parsed.last_monthly_cleanup.is_empty());
    }

    #[test]
    fn clear_cache_preserving_favorites_removes_only_regular_entries() {
        let mut cache = FeedCache::default();
        cache.feeds.insert(
            "feed-1".to_string(),
            FeedCacheBucket {
                entries: vec![FeedEntry {
                    id: "entry-1".to_string(),
                    feed_id: "feed-1".to_string(),
                    title: "Hello".to_string(),
                    url: "https://example.com".to_string(),
                    description: "World".to_string(),
                    published_at: now_iso(),
                    publisher: "Example".to_string(),
                    thumbnail_url: String::new(),
                }],
                health: FeedHealth::default(),
                read_entry_ids: vec!["entry-1".to_string()],
            },
        );
        cache.favorites.push(FeedEntry {
            id: "entry-1".to_string(),
            feed_id: "feed-1".to_string(),
            title: "Hello".to_string(),
            url: "https://example.com".to_string(),
            description: "World".to_string(),
            published_at: now_iso(),
            publisher: "Example".to_string(),
            thumbnail_url: String::new(),
        });

        clear_cache_preserving_favorites_in_place(&mut cache);

        let bucket = cache.feeds.get("feed-1").expect("bucket exists");
        assert!(bucket.entries.is_empty());
        assert!(bucket.read_entry_ids.is_empty());
        assert_eq!(cache.favorites.len(), 1);
    }

    #[test]
    fn clear_favorites_removes_only_favorites() {
        let mut cache = FeedCache::default();
        cache.feeds.insert(
            "feed-1".to_string(),
            FeedCacheBucket {
                entries: vec![FeedEntry {
                    id: "entry-1".to_string(),
                    feed_id: "feed-1".to_string(),
                    title: "Hello".to_string(),
                    url: "https://example.com".to_string(),
                    description: "World".to_string(),
                    published_at: now_iso(),
                    publisher: "Example".to_string(),
                    thumbnail_url: String::new(),
                }],
                health: FeedHealth::default(),
                read_entry_ids: vec!["entry-1".to_string()],
            },
        );
        cache.favorites.push(FeedEntry {
            id: "entry-1".to_string(),
            feed_id: "feed-1".to_string(),
            title: "Hello".to_string(),
            url: "https://example.com".to_string(),
            description: "World".to_string(),
            published_at: now_iso(),
            publisher: "Example".to_string(),
            thumbnail_url: String::new(),
        });

        clear_favorites_in_place(&mut cache);

        let bucket = cache.feeds.get("feed-1").expect("bucket exists");
        assert_eq!(bucket.entries.len(), 1);
        assert_eq!(bucket.read_entry_ids.len(), 1);
        assert!(cache.favorites.is_empty());
    }

    #[test]
    fn monthly_cleanup_runs_once_per_month_and_keeps_favorites() {
        let mut cache = FeedCache::default();
        cache.feeds.insert(
            "feed-1".to_string(),
            FeedCacheBucket {
                entries: vec![FeedEntry {
                    id: "entry-1".to_string(),
                    feed_id: "feed-1".to_string(),
                    title: "Hello".to_string(),
                    url: "https://example.com".to_string(),
                    description: "World".to_string(),
                    published_at: now_iso(),
                    publisher: "Example".to_string(),
                    thumbnail_url: String::new(),
                }],
                health: FeedHealth::default(),
                read_entry_ids: vec!["entry-1".to_string()],
            },
        );
        cache.favorites.push(FeedEntry {
            id: "entry-1".to_string(),
            feed_id: "feed-1".to_string(),
            title: "Hello".to_string(),
            url: "https://example.com".to_string(),
            description: "World".to_string(),
            published_at: now_iso(),
            publisher: "Example".to_string(),
            thumbnail_url: String::new(),
        });

        let did_cleanup = monthly_cleanup_if_needed(&mut cache, "2026-05");
        assert!(did_cleanup);
        assert!(cache.feeds.get("feed-1").unwrap().entries.is_empty());
        assert_eq!(cache.favorites.len(), 1);
        assert_eq!(cache.last_monthly_cleanup, "2026-05");

        cache.feeds.get_mut("feed-1").unwrap().entries.push(FeedEntry {
            id: "entry-2".to_string(),
            feed_id: "feed-1".to_string(),
            title: "Second".to_string(),
            url: "https://example.com/2".to_string(),
            description: "Body".to_string(),
            published_at: now_iso(),
            publisher: "Example".to_string(),
            thumbnail_url: String::new(),
        });

        let second_run_same_month = monthly_cleanup_if_needed(&mut cache, "2026-05");
        assert!(!second_run_same_month);
        assert_eq!(cache.feeds.get("feed-1").unwrap().entries.len(), 1);

        let next_month_cleanup = monthly_cleanup_if_needed(&mut cache, "2026-06");
        assert!(next_month_cleanup);
        assert!(cache.feeds.get("feed-1").unwrap().entries.is_empty());
        assert_eq!(cache.favorites.len(), 1);
    }

    #[test]
    fn merge_overwrites_conflicting_entities() {
        let local = make_valid_config();
        let imported = AppConfig {
            version: SCHEMA_VERSION.to_string(),
            ui: UiState {
                active_workspace_id: Some("ws-1".to_string()),
            },
            workspaces: vec![WorkspaceConfig {
                id: "ws-1".to_string(),
                name: "Updated".to_string(),
            }],
            folders: vec![FolderConfig {
                id: "folder-1".to_string(),
                name: "Updated Folder".to_string(),
                workspace_id: "ws-1".to_string(),
            }],
            feeds: vec![FeedConfig {
                id: "feed-1".to_string(),
                title: "Updated Feed".to_string(),
                url: "https://example.com/rss.xml".to_string(),
                interval_seconds: 30,
                folder_id: "folder-1".to_string(),
                workspace_id: "ws-1".to_string(),
                enabled: true,
            }],
        };

        let merged = merge_configs(local, imported);
        assert_eq!(merged.workspaces[0].name, "Updated");
        assert_eq!(merged.folders[0].name, "Updated Folder");
        assert_eq!(merged.feeds[0].title, "Updated Feed");
    }

    #[test]
    fn validation_rejects_bad_interval() {
        let mut config = make_valid_config();
        config.feeds[0].interval_seconds = 0;

        let error = validate_config(&config).expect_err("expected invalid interval");
        assert!(error.contains("interval_seconds"));
    }

    #[test]
    fn validation_rejects_bad_url() {
        let mut config = make_valid_config();
        config.feeds[0].url = "notaurl".to_string();

        let error = validate_config(&config).expect_err("expected invalid url");
        assert!(error.contains("invalid url"));
    }

    #[test]
    fn validation_rejects_unknown_folder_or_workspace() {
        let mut config = make_valid_config();
        config.feeds[0].workspace_id = "ws-missing".to_string();

        let error = validate_config(&config).expect_err("expected invalid workspace");
        assert!(error.contains("unknown workspace"));

        let mut config = make_valid_config();
        config.feeds[0].folder_id = "folder-missing".to_string();

        let error = validate_config(&config).expect_err("expected invalid folder");
        assert!(error.contains("unknown folder"));
    }

    #[test]
    fn delete_feed_from_config_removes_target() {
        let mut config = make_valid_config();

        delete_feed_from_config(&mut config, "feed-1").expect("delete feed");

        assert!(config.feeds.is_empty());
        assert_eq!(config.folders.len(), 1);
        assert_eq!(config.workspaces.len(), 1);
    }

    #[test]
    fn delete_folder_from_config_removes_children_feeds() {
        let mut config = make_valid_config();

        let removed_feed_ids =
            delete_folder_from_config(&mut config, "folder-1").expect("delete folder");

        assert_eq!(removed_feed_ids, vec!["feed-1".to_string()]);
        assert!(config.folders.is_empty());
        assert!(config.feeds.is_empty());
        assert_eq!(config.workspaces.len(), 1);
    }

    #[test]
    fn delete_workspace_from_config_removes_all_relations_and_updates_active() {
        let mut config = make_valid_config();
        config.workspaces.push(WorkspaceConfig {
            id: "ws-2".to_string(),
            name: "Second".to_string(),
        });
        config.folders.push(FolderConfig {
            id: "folder-2".to_string(),
            name: "Other".to_string(),
            workspace_id: "ws-2".to_string(),
        });
        config.feeds.push(FeedConfig {
            id: "feed-2".to_string(),
            title: "Other Feed".to_string(),
            url: "https://example.com/other.xml".to_string(),
            interval_seconds: 120,
            folder_id: "folder-2".to_string(),
            workspace_id: "ws-2".to_string(),
            enabled: true,
        });
        config.ui.active_workspace_id = Some("ws-1".to_string());

        let removed_feed_ids =
            delete_workspace_from_config(&mut config, "ws-1").expect("delete workspace");

        assert_eq!(removed_feed_ids, vec!["feed-1".to_string()]);
        assert_eq!(config.workspaces.len(), 1);
        assert_eq!(config.workspaces[0].id, "ws-2");
        assert_eq!(config.folders.len(), 1);
        assert_eq!(config.folders[0].id, "folder-2");
        assert_eq!(config.feeds.len(), 1);
        assert_eq!(config.feeds[0].id, "feed-2");
        assert_eq!(config.ui.active_workspace_id.as_deref(), Some("ws-2"));
    }

    #[test]
    fn stop_polling_task_sets_stop_flag() {
        let stop = Arc::new(AtomicBool::new(false));
        let stop_for_thread = Arc::clone(&stop);
        let handle = thread::spawn(move || {
            while !stop_for_thread.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(5));
            }
        });

        let task = PollingTask {
            stop: Arc::clone(&stop),
            handle: Arc::new(Mutex::new(Some(handle))),
        };

        task.stop_and_join();
        assert!(stop.load(Ordering::Relaxed));
    }
}
