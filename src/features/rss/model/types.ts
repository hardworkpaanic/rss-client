export type WorkspaceConfig = {
    id: string;
    name: string;
};

export type FolderConfig = {
    id: string;
    name: string;
    workspace_id: string;
};

export type FeedConfig = {
    id: string;
    title: string;
    url: string;
    interval_seconds: number;
    folder_id: string;
    workspace_id: string;
    enabled: boolean;
};

export type UiState = {
    active_workspace_id: string | null;
};

export type AppConfig = {
    version: string;
    ui: UiState;
    workspaces: WorkspaceConfig[];
    folders: FolderConfig[];
    feeds: FeedConfig[];
};

export type FeedEntry = {
    id: string;
    feed_id: string;
    title: string;
    url: string;
    description: string;
    published_at: string;
    publisher: string;
    thumbnail_url: string;
};

export type FeedHealth = {
    last_fetched_at: string | null;
    last_success_at: string | null;
    last_error: string | null;
    is_fetching: boolean;
};

export type FeedCacheBucket = {
    entries: FeedEntry[];
    health: FeedHealth;
    read_entry_ids: string[];
};

export type FeedCache = {
    version: string;
    feeds: Record<string, FeedCacheBucket>;
    favorites: FeedEntry[];
    last_monthly_cleanup: string;
};

export type AppSnapshot = {
    config: AppConfig;
    cache: FeedCache;
};

export type ImportMode = "replace" | "merge";

export type CreateWorkspaceInput = {
    id?: string;
    name: string;
};

export type CreateFolderInput = {
    id?: string;
    name: string;
    workspace_id: string;
};

export type CreateFeedInput = {
    id?: string;
    title: string;
    url: string;
    interval_seconds: number;
    folder_id: string;
    workspace_id: string;
    enabled?: boolean;
};

export type UpdateFeedInput = {
    id: string;
    title: string;
    url: string;
    interval_seconds: number;
    folder_id: string;
    workspace_id: string;
    enabled?: boolean;
};

export type FeedEntriesUpdatedEvent = {
    feed_id: string;
    entries: FeedEntry[];
};

export type FeedStatusUpdatedEvent = {
    feed_id: string;
    health: FeedHealth;
};

export type AppSnapshotUpdatedEvent = {
    snapshot: AppSnapshot;
};

export type Profile = {
    displayName: string;
    email: string;
    avatarDataUrl: string;
    backgroundDataUrl: string;
};

export type ThemePreference = "system" | "light" | "dark";
export type FontSizePreference = "small" | "normal" | "large";
export type SoundSource = "default" | "custom";

export type UserSettings = {
    compactCards: boolean;
    showPreviewImages: boolean;
    theme: ThemePreference;
    fontSize: FontSizePreference;
    enableSoundAlerts: boolean;
    soundSource: SoundSource;
    customSoundDataUrl: string;
    wordFilters: string[];
};

export type SettingsSection =
    | "profile"
    | "appearance"
    | "reading"
    | "notifications"
    | "data";
