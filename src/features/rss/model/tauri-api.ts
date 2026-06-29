import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
    AppSnapshot,
    AppSnapshotUpdatedEvent,
    CreateFeedInput,
    CreateFolderInput,
    CreateWorkspaceInput,
    FeedEntriesUpdatedEvent,
    FeedStatusUpdatedEvent,
    ImportMode,
    UpdateFeedInput,
} from "./types";

export const APP_SNAPSHOT_UPDATED_EVENT = "app_snapshot_updated";
export const FEED_ENTRIES_UPDATED_EVENT = "feed_entries_updated";
export const FEED_STATUS_UPDATED_EVENT = "feed_status_updated";

export const getAppSnapshot = () => invoke<AppSnapshot>("get_app_snapshot");

export const createWorkspace = (input: CreateWorkspaceInput) =>
    invoke<AppSnapshot>("create_workspace", { input });

export const createFolder = (input: CreateFolderInput) =>
    invoke<AppSnapshot>("create_folder", { input });

export const createFeed = (input: CreateFeedInput) =>
    invoke<AppSnapshot>("create_feed", { input });

export const updateFeed = (input: UpdateFeedInput) =>
    invoke<AppSnapshot>("update_feed", { input });

export const deleteFeed = (feedId: string) =>
    invoke<AppSnapshot>("delete_feed", { feedId });

export const deleteFolder = (folderId: string) =>
    invoke<AppSnapshot>("delete_folder", { folderId });

export const deleteWorkspace = (workspaceId: string) =>
    invoke<AppSnapshot>("delete_workspace", { workspaceId });

export const setActiveWorkspace = (workspaceId: string) =>
    invoke<AppSnapshot>("set_active_workspace", { workspaceId });

export const importConfig = (mode: ImportMode, source: string) =>
    invoke<AppSnapshot>("import_config", { mode, source });

export const exportConfig = (path: string) =>
    invoke<void>("export_config", { path });

export const pickExportPath = () => invoke<string | null>("pick_export_path");
export const refreshFeed = (feedId: string) =>
    invoke<void>("refresh_feed", { feedId });
export const markEntryRead = (feedId: string, entryId: string) =>
    invoke<AppSnapshot>("mark_entry_read", { feedId, entryId });
export const toggleFavoriteEntry = (feedId: string, entryId: string) =>
    invoke<AppSnapshot>("toggle_favorite_entry", { feedId, entryId });
export const clearCachePreservingFavorites = () =>
    invoke<AppSnapshot>("clear_cache_preserving_favorites");
export const clearFavorites = () => invoke<AppSnapshot>("clear_favorites");
export const markAllEntriesRead = () =>
    invoke<AppSnapshot>("mark_all_entries_read");

export const onAppSnapshotUpdated = async (
    callback: (snapshot: AppSnapshot) => void,
) => {
    return listen<AppSnapshotUpdatedEvent>(APP_SNAPSHOT_UPDATED_EVENT, (event) => {
        callback(event.payload.snapshot);
    });
};

export const onFeedEntriesUpdated = async (
    callback: (payload: FeedEntriesUpdatedEvent) => void,
) => {
    return listen<FeedEntriesUpdatedEvent>(FEED_ENTRIES_UPDATED_EVENT, (event) => {
        callback(event.payload);
    });
};

export const onFeedStatusUpdated = async (
    callback: (payload: FeedStatusUpdatedEvent) => void,
) => {
    return listen<FeedStatusUpdatedEvent>(FEED_STATUS_UPDATED_EVENT, (event) => {
        callback(event.payload);
    });
};
