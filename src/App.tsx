import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./components/ui/button";
import {
    FeedDetailsPanel,
    FeedListPanel,
    ProfileSettingsDialog,
    RssSidebar,
    StatsFavoritesDialog,
} from "./features/rss/components";
import defaultSound from "./assets/defult.mp3";
import {
    clearCachePreservingFavorites,
    clearFavorites,
    createFeed,
    createFolder,
    createWorkspace,
    deleteFeed,
    deleteFolder,
    deleteWorkspace,
    exportConfig,
    getAppSnapshot,
    importConfig,
    markAllEntriesRead,
    markEntryRead,
    onAppSnapshotUpdated,
    onFeedEntriesUpdated,
    onFeedStatusUpdated,
    pickExportPath,
    refreshFeed,
    setActiveWorkspace,
    toggleFavoriteEntry,
    updateFeed,
} from "./features/rss/model/tauri-api";
import {
    loadLocalPreferences,
    saveLocalPreferences,
} from "./features/rss/model/local-settings";
import type {
    AppSnapshot,
    CreateFeedInput,
    CreateFolderInput,
    CreateWorkspaceInput,
    FeedHealth,
    ImportMode,
    Profile,
    UpdateFeedInput,
    UserSettings,
} from "./features/rss/model/types";

const buildFavoriteKey = (feedId: string, entryId: string): string => {
    return `${feedId}::${entryId}`;
};

const EMPTY_HEALTH: FeedHealth = {
    last_error: null,
    last_fetched_at: null,
    last_success_at: null,
    is_fetching: false,
};

const FONT_SIZE_MAP: Record<UserSettings["fontSize"], string> = {
    small: "14px",
    normal: "16px",
    large: "18px",
};

function App() {
    const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
    const [busy, setBusy] = useState(false);
    const [activeFeedId, setActiveFeedId] = useState<string | undefined>(
        undefined,
    );
    const [selectedEntryId, setSelectedEntryId] = useState<string | undefined>(
        undefined,
    );

    const [profile, setProfile] = useState<Profile>(() => {
        return loadLocalPreferences().profile;
    });
    const [settings, setSettings] = useState<UserSettings>(() => {
        return loadLocalPreferences().settings;
    });

    const knownEntryIdsRef = useRef<Set<string>>(new Set());
    const hasHydratedEntriesRef = useRef(false);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    useEffect(() => {
        saveLocalPreferences({ profile, settings });
    }, [profile, settings]);

    useEffect(() => {
        const root = document.documentElement;
        const media = window.matchMedia("(prefers-color-scheme: dark)");

        const applyTheme = () => {
            const resolved =
                settings.theme === "system"
                    ? media.matches
                        ? "dark"
                        : "light"
                    : settings.theme;

            root.classList.toggle("dark", resolved === "dark");
        };

        applyTheme();

        if (settings.theme === "system") {
            media.addEventListener("change", applyTheme);
            return () => media.removeEventListener("change", applyTheme);
        }

        return undefined;
    }, [settings.theme]);

    useEffect(() => {
        document.documentElement.style.fontSize = FONT_SIZE_MAP[settings.fontSize];
    }, [settings.fontSize]);

    useEffect(() => {
        const soundSrc =
            settings.soundSource === "custom" && settings.customSoundDataUrl
                ? settings.customSoundDataUrl
                : defaultSound;

        const audio = new Audio(soundSrc);
        audio.preload = "auto";
        audioRef.current = audio;

        return () => {
            audio.pause();
            if (audioRef.current === audio) {
                audioRef.current = null;
            }
        };
    }, [settings.soundSource, settings.customSoundDataUrl]);

    useEffect(() => {
        if (!snapshot) {
            return;
        }

        const currentEntryIds = new Set<string>();
        for (const bucket of Object.values(snapshot.cache.feeds)) {
            for (const entry of bucket.entries) {
                currentEntryIds.add(entry.id);
            }
        }

        if (!hasHydratedEntriesRef.current) {
            knownEntryIdsRef.current = currentEntryIds;
            hasHydratedEntriesRef.current = true;
            return;
        }

        let hasNewEntries = false;
        for (const entryId of currentEntryIds) {
            if (!knownEntryIdsRef.current.has(entryId)) {
                hasNewEntries = true;
                break;
            }
        }

        knownEntryIdsRef.current = currentEntryIds;

        if (!hasNewEntries || !settings.enableSoundAlerts) {
            return;
        }

        const audio = audioRef.current;
        if (!audio) {
            return;
        }

        audio.currentTime = 0;
        audio.play().catch(() => {
            // Browser may block autoplay until first user interaction.
        });
    }, [snapshot, settings.enableSoundAlerts]);

    useEffect(() => {
        let mounted = true;
        const unlisten: Array<() => void> = [];

        const attach = async () => {
            const initial = await getAppSnapshot();
            if (mounted) {
                setSnapshot(initial);
            }

            const stopSnapshot = await onAppSnapshotUpdated((next) => {
                setSnapshot(next);
            });

            const stopEntries = await onFeedEntriesUpdated((payload) => {
                setSnapshot((prev) => {
                    if (!prev) {
                        return prev;
                    }

                    const currentBucket = prev.cache.feeds[payload.feed_id] ?? {
                        entries: [],
                        health: EMPTY_HEALTH,
                        read_entry_ids: [],
                    };

                    return {
                        ...prev,
                        cache: {
                            ...prev.cache,
                            feeds: {
                                ...prev.cache.feeds,
                                [payload.feed_id]: {
                                    ...currentBucket,
                                    entries: payload.entries,
                                },
                            },
                        },
                    };
                });
            });

            const stopStatus = await onFeedStatusUpdated((payload) => {
                setSnapshot((prev) => {
                    if (!prev) {
                        return prev;
                    }

                    const currentBucket = prev.cache.feeds[payload.feed_id] ?? {
                        entries: [],
                        health: EMPTY_HEALTH,
                        read_entry_ids: [],
                    };

                    return {
                        ...prev,
                        cache: {
                            ...prev.cache,
                            feeds: {
                                ...prev.cache.feeds,
                                [payload.feed_id]: {
                                    ...currentBucket,
                                    health: payload.health,
                                },
                            },
                        },
                    };
                });
            });

            unlisten.push(stopSnapshot, stopEntries, stopStatus);
        };

        attach().catch((error) => {
            console.error("failed to initialize app snapshot", error);
        });

        return () => {
            mounted = false;
            for (const stop of unlisten) {
                stop();
            }
        };
    }, []);

    const activeWorkspaceId =
        snapshot?.config.ui.active_workspace_id ??
        snapshot?.config.workspaces[0]?.id ??
        "";

    const workspaceFeeds = useMemo(() => {
        if (!snapshot) {
            return [];
        }

        return snapshot.config.feeds.filter(
            (feed) => feed.workspace_id === activeWorkspaceId,
        );
    }, [snapshot, activeWorkspaceId]);

    useEffect(() => {
        if (!workspaceFeeds.length) {
            setActiveFeedId(undefined);
            return;
        }

        if (!activeFeedId || !workspaceFeeds.some((feed) => feed.id === activeFeedId)) {
            setActiveFeedId(workspaceFeeds[0].id);
        }
    }, [workspaceFeeds, activeFeedId]);

    const entries = useMemo(() => {
        if (!snapshot || !activeFeedId) {
            return [];
        }

        const feedEntries = snapshot.cache.feeds[activeFeedId]?.entries ?? [];

        return [...feedEntries].sort((left, right) => {
            return (
                new Date(right.published_at).getTime() -
                new Date(left.published_at).getTime()
            );
        });
    }, [snapshot, activeFeedId]);

    const allEntries = useMemo(() => {
        if (!snapshot) {
            return [];
        }

        const result = Object.values(snapshot.cache.feeds).flatMap(
            (bucket) => bucket.entries,
        );

        return result.sort(
            (left, right) =>
                new Date(right.published_at).getTime() -
                new Date(left.published_at).getTime(),
        );
    }, [snapshot]);

    useEffect(() => {
        if (!entries.length) {
            setSelectedEntryId(undefined);
            return;
        }

        if (!selectedEntryId || !entries.some((entry) => entry.id === selectedEntryId)) {
            setSelectedEntryId(entries[0].id);
        }
    }, [entries, selectedEntryId]);

    const unreadEntryIdsForActiveFeed = useMemo(() => {
        if (!snapshot || !activeFeedId) {
            return new Set<string>();
        }

        const bucket = snapshot.cache.feeds[activeFeedId];
        if (!bucket) {
            return new Set<string>();
        }

        const readSet = new Set(bucket.read_entry_ids);
        return new Set(
            bucket.entries
                .filter((entry) => !readSet.has(entry.id))
                .map((entry) => entry.id),
        );
    }, [snapshot, activeFeedId]);

    const favoriteEntries = snapshot?.cache.favorites ?? [];
    const favoriteEntryKeys = useMemo(() => {
        return new Set(
            favoriteEntries.map((entry) => buildFavoriteKey(entry.feed_id, entry.id)),
        );
    }, [favoriteEntries]);

    const favoriteEntryIdsForActiveFeed = useMemo(() => {
        if (!activeFeedId) {
            return new Set<string>();
        }

        return new Set(
            favoriteEntries
                .filter((entry) => entry.feed_id === activeFeedId)
                .map((entry) => entry.id),
        );
    }, [favoriteEntries, activeFeedId]);

    const unreadEntries = useMemo(() => {
        if (!snapshot) {
            return [] as Array<{
                feed_id: string;
                feed_title: string;
                entry_id: string;
                entry_title: string;
                published_at: string;
            }>;
        }

        const feedTitles = new Map(
            snapshot.config.feeds.map((feed) => [feed.id, feed.title]),
        );

        const result: Array<{
            feed_id: string;
            feed_title: string;
            entry_id: string;
            entry_title: string;
            published_at: string;
        }> = [];

        for (const [feedId, bucket] of Object.entries(snapshot.cache.feeds)) {
            const readSet = new Set(bucket.read_entry_ids);
            for (const entry of bucket.entries) {
                if (!readSet.has(entry.id)) {
                    result.push({
                        feed_id: feedId,
                        feed_title: feedTitles.get(feedId) ?? feedId,
                        entry_id: entry.id,
                        entry_title: entry.title,
                        published_at: entry.published_at,
                    });
                }
            }
        }

        return result.sort(
            (left, right) =>
                new Date(right.published_at).getTime() -
                new Date(left.published_at).getTime(),
        );
    }, [snapshot]);

    const selectedEntry = useMemo(() => {
        if (!selectedEntryId) {
            return undefined;
        }

        return entries.find((entry) => entry.id === selectedEntryId);
    }, [entries, selectedEntryId]);

    useEffect(() => {
        if (!snapshot || !activeFeedId || !selectedEntryId) {
            return;
        }

        const bucket = snapshot.cache.feeds[activeFeedId];
        if (!bucket) {
            return;
        }

        if (!bucket.entries.some((entry) => entry.id === selectedEntryId)) {
            return;
        }

        if (bucket.read_entry_ids.includes(selectedEntryId)) {
            return;
        }

        setSnapshot((prev) => {
            if (!prev) {
                return prev;
            }

            const current = prev.cache.feeds[activeFeedId];
            if (!current || current.read_entry_ids.includes(selectedEntryId)) {
                return prev;
            }

            return {
                ...prev,
                cache: {
                    ...prev.cache,
                    feeds: {
                        ...prev.cache.feeds,
                        [activeFeedId]: {
                            ...current,
                            read_entry_ids: [
                                ...current.read_entry_ids,
                                selectedEntryId,
                            ],
                        },
                    },
                },
            };
        });

        markEntryRead(activeFeedId, selectedEntryId).catch((error) => {
            console.error("failed to mark entry read", error);
        });
    }, [snapshot, activeFeedId, selectedEntryId]);

    const runMutation = async (
        mutation: () => Promise<AppSnapshot | void>,
    ): Promise<void> => {
        setBusy(true);

        try {
            const nextSnapshot = await mutation();
            if (nextSnapshot) {
                setSnapshot(nextSnapshot as AppSnapshot);
            }
        } catch (error) {
            console.error(error);
        } finally {
            setBusy(false);
        }
    };

    const handleWorkspaceChange = async (workspaceId: string) => {
        await runMutation(() => setActiveWorkspace(workspaceId));
    };

    const handleCreateWorkspace = async (input: CreateWorkspaceInput) => {
        await runMutation(() => createWorkspace(input));
    };

    const handleCreateFolder = async (input: CreateFolderInput) => {
        await runMutation(() => createFolder(input));
    };

    const handleCreateFeed = async (input: CreateFeedInput) => {
        await runMutation(() => createFeed(input));
    };

    const handleUpdateFeed = async (input: UpdateFeedInput) => {
        await runMutation(() => updateFeed(input));
    };

    const handleDeleteFeed = async (feedId: string) => {
        await runMutation(() => deleteFeed(feedId));
    };

    const handleDeleteFolder = async (folderId: string) => {
        await runMutation(() => deleteFolder(folderId));
    };

    const handleDeleteWorkspace = async (workspaceId: string) => {
        await runMutation(() => deleteWorkspace(workspaceId));
    };

    const handleImportConfig = async (mode: ImportMode, source: string) => {
        await runMutation(() => importConfig(mode, source));
    };

    const handleExportConfig = async () => {
        await runMutation(async () => {
            const path = await pickExportPath();
            if (!path) {
                return;
            }

            await exportConfig(path);
        });
    };

    const handleRefreshFeed = async (feedId: string) => {
        await runMutation(async () => {
            await refreshFeed(feedId);
        });
    };

    const handleRefreshActiveFeed = async () => {
        if (!activeFeedId) {
            return;
        }

        await handleRefreshFeed(activeFeedId);
    };

    const handleToggleFavorite = async (feedId: string, entryId: string) => {
        await runMutation(() => toggleFavoriteEntry(feedId, entryId));
    };

    const handleClearCachePreservingFavorites = async () => {
        await runMutation(() => clearCachePreservingFavorites());
    };

    const handleClearFavorites = async () => {
        await runMutation(() => clearFavorites());
    };

    const handleSelectUnreadEntry = (feedId: string, entryId: string) => {
        setActiveFeedId(feedId);
        setSelectedEntryId(entryId);
    };

    const handleMarkAllEntriesRead = async () => {
        await runMutation(() => markAllEntriesRead());
    };

    return (
        <main className="flex h-svh w-full bg-background">
            <RssSidebar
                snapshot={snapshot}
                activeFeedId={activeFeedId}
                busy={busy}
                unreadEntries={unreadEntries}
                onWorkspaceChange={handleWorkspaceChange}
                onCreateWorkspace={handleCreateWorkspace}
                onCreateFolder={handleCreateFolder}
                onCreateFeed={handleCreateFeed}
                onUpdateFeed={handleUpdateFeed}
                onDeleteFeed={handleDeleteFeed}
                onDeleteFolder={handleDeleteFolder}
                onDeleteWorkspace={handleDeleteWorkspace}
                onSelectFeed={setActiveFeedId}
                onRefreshFeed={handleRefreshFeed}
                onSelectUnreadEntry={handleSelectUnreadEntry}
                onMarkAllEntriesRead={handleMarkAllEntriesRead}
                onImportConfig={handleImportConfig}
                onExportConfig={handleExportConfig}
                statsTrigger={
                    <StatsFavoritesDialog
                        profile={profile}
                        allEntries={allEntries}
                        favorites={favoriteEntries}
                        favoriteEntryKeys={favoriteEntryKeys}
                        wordFilters={settings.wordFilters}
                        onToggleFavorite={handleToggleFavorite}
                    >
                        <Button variant="outline" size="sm" className="w-full">
                            Статистика и избранное
                        </Button>
                    </StatsFavoritesDialog>
                }
                settingsTrigger={
                    <ProfileSettingsDialog
                        profile={profile}
                        settings={settings}
                        busy={busy}
                        onSave={({ profile: nextProfile, settings: nextSettings }) => {
                            setProfile(nextProfile);
                            setSettings(nextSettings);
                        }}
                        onClearCachePreservingFavorites={
                            handleClearCachePreservingFavorites
                        }
                        onClearFavorites={handleClearFavorites}
                    >
                        <Button variant="outline" size="sm" className="w-full">
                            Настройки
                        </Button>
                    </ProfileSettingsDialog>
                }
            />

            <FeedListPanel
                entries={entries}
                unreadEntryIds={unreadEntryIdsForActiveFeed}
                favoriteEntryIds={favoriteEntryIdsForActiveFeed}
                selectedEntryId={selectedEntryId}
                onSelectEntry={setSelectedEntryId}
                onRefreshFeed={handleRefreshActiveFeed}
                onToggleFavorite={handleToggleFavorite}
                compactCards={settings.compactCards}
                showPreviewImages={settings.showPreviewImages}
            />

            <FeedDetailsPanel
                entry={selectedEntry}
                isFavorite={
                    selectedEntry
                        ? favoriteEntryKeys.has(
                              buildFavoriteKey(
                                  selectedEntry.feed_id,
                                  selectedEntry.id,
                              ),
                          )
                        : false
                }
                onToggleFavorite={handleToggleFavorite}
            />
        </main>
    );
}

export default App;
