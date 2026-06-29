import { useMemo, useRef, useState, type DragEventHandler, type ReactNode } from "react";
import {
    Sidebar as SidebarUI,
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarGroupContent,
    SidebarGroupLabel,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
} from "@/components/ui/sidebar";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
    AppSnapshot,
    CreateFeedInput,
    CreateFolderInput,
    CreateWorkspaceInput,
    FeedConfig,
    ImportMode,
    UpdateFeedInput,
} from "../model/types";

type UnreadEntryItem = {
    feed_id: string;
    feed_title: string;
    entry_id: string;
    entry_title: string;
    published_at: string;
};

type DeleteIntent =
    | {
          entity: "feed";
          id: string;
          name: string;
      }
    | {
          entity: "folder";
          id: string;
          name: string;
      }
    | {
          entity: "workspace";
          id: string;
          name: string;
      };

type RssSidebarProps = {
    snapshot: AppSnapshot | null;
    activeFeedId: string | undefined;
    busy: boolean;
    unreadEntries: UnreadEntryItem[];
    onWorkspaceChange: (workspaceId: string) => Promise<void>;
    onCreateWorkspace: (input: CreateWorkspaceInput) => Promise<void>;
    onCreateFolder: (input: CreateFolderInput) => Promise<void>;
    onCreateFeed: (input: CreateFeedInput) => Promise<void>;
    onUpdateFeed: (input: UpdateFeedInput) => Promise<void>;
    onDeleteFeed: (feedId: string) => Promise<void>;
    onDeleteFolder: (folderId: string) => Promise<void>;
    onDeleteWorkspace: (workspaceId: string) => Promise<void>;
    onSelectFeed: (feedId: string) => void;
    onRefreshFeed: (feedId: string) => Promise<void>;
    onSelectUnreadEntry: (feedId: string, entryId: string) => void;
    onMarkAllEntriesRead: () => Promise<void>;
    onImportConfig: (mode: ImportMode, source: string) => Promise<void>;
    onExportConfig: () => Promise<void>;
    statsTrigger: ReactNode;
    settingsTrigger: ReactNode;
};

type FeedDraft = {
    title: string;
    url: string;
    intervalSeconds: string;
    workspaceId: string;
    folderId: string;
};

const EMPTY_DRAFT: FeedDraft = {
    title: "",
    url: "",
    intervalSeconds: "300",
    workspaceId: "",
    folderId: "",
};

const deleteDescriptions: Record<DeleteIntent["entity"], string> = {
    feed: "Лента и ее записи в кэше будут удалены без возможности восстановления.",
    folder:
        "Папка будет удалена вместе со всеми связанными лентами и их кэшем.",
    workspace:
        "Workspace будет удален вместе со всеми связанными папками, лентами и кэшем.",
};

export function RssSidebar({
    snapshot,
    activeFeedId,
    busy,
    unreadEntries,
    onWorkspaceChange,
    onCreateWorkspace,
    onCreateFolder,
    onCreateFeed,
    onUpdateFeed,
    onDeleteFeed,
    onDeleteFolder,
    onDeleteWorkspace,
    onSelectFeed,
    onRefreshFeed,
    onSelectUnreadEntry,
    onMarkAllEntriesRead,
    onImportConfig,
    onExportConfig,
    statsTrigger,
    settingsTrigger,
}: RssSidebarProps) {
    const [workspaceOpen, setWorkspaceOpen] = useState(false);
    const [workspaceManageOpen, setWorkspaceManageOpen] = useState(false);
    const [folderOpen, setFolderOpen] = useState(false);
    const [feedOpen, setFeedOpen] = useState(false);
    const [importOpen, setImportOpen] = useState(false);
    const [viewMode, setViewMode] = useState<"unread" | "feeds">("feeds");
    const [deleteIntent, setDeleteIntent] = useState<DeleteIntent | null>(null);

    const [workspaceName, setWorkspaceName] = useState("");
    const [folderName, setFolderName] = useState("");
    const [feedDraft, setFeedDraft] = useState<FeedDraft>(EMPTY_DRAFT);
    const [editingFeedId, setEditingFeedId] = useState<string | null>(null);
    const [importSource, setImportSource] = useState("");

    const importInputRef = useRef<HTMLInputElement | null>(null);

    const config = snapshot?.config;
    const cache = snapshot?.cache;

    const activeWorkspaceId =
        config?.ui.active_workspace_id ?? config?.workspaces[0]?.id ?? "";

    const activeWorkspace = config?.workspaces.find(
        (workspace) => workspace.id === activeWorkspaceId,
    );

    const folders = useMemo(() => {
        if (!config) {
            return [];
        }

        return config.folders.filter(
            (folder) => folder.workspace_id === activeWorkspaceId,
        );
    }, [config, activeWorkspaceId]);

    const feedsByFolder = useMemo(() => {
        if (!config) {
            return new Map<string, FeedConfig[]>();
        }

        const grouped = new Map<string, FeedConfig[]>();
        for (const feed of config.feeds) {
            if (feed.workspace_id !== activeWorkspaceId) {
                continue;
            }

            const current = grouped.get(feed.folder_id) ?? [];
            current.push(feed);
            grouped.set(feed.folder_id, current);
        }

        return grouped;
    }, [config, activeWorkspaceId]);

    const getFeedUnreadCount = (feedId: string): number => {
        const bucket = cache?.feeds[feedId];
        if (!bucket) {
            return 0;
        }

        const readSet = new Set(bucket.read_entry_ids);
        return bucket.entries.filter((entry) => !readSet.has(entry.id)).length;
    };

    const updateDraft = <K extends keyof FeedDraft>(
        key: K,
        value: FeedDraft[K],
    ) => {
        setFeedDraft((prev) => ({ ...prev, [key]: value }));
    };

    const openCreateFeed = () => {
        const workspaceId = activeWorkspaceId;
        const defaultFolderId = folders[0]?.id ?? "";

        setEditingFeedId(null);
        setFeedDraft({
            ...EMPTY_DRAFT,
            workspaceId,
            folderId: defaultFolderId,
        });
        setFeedOpen(true);
    };

    const openEditFeed = (feed: FeedConfig) => {
        setEditingFeedId(feed.id);
        setFeedDraft({
            title: feed.title,
            url: feed.url,
            intervalSeconds: String(feed.interval_seconds),
            workspaceId: feed.workspace_id,
            folderId: feed.folder_id,
        });
        setFeedOpen(true);
    };

    const handleWorkspaceCreate = async () => {
        if (!workspaceName.trim()) {
            return;
        }

        await onCreateWorkspace({ name: workspaceName.trim() });
        setWorkspaceName("");
        setWorkspaceOpen(false);
    };

    const handleFolderCreate = async () => {
        if (!folderName.trim() || !activeWorkspaceId) {
            return;
        }

        await onCreateFolder({
            name: folderName.trim(),
            workspace_id: activeWorkspaceId,
        });
        setFolderName("");
        setFolderOpen(false);
    };

    const handleFeedSave = async () => {
        const intervalSeconds = Number(feedDraft.intervalSeconds);
        if (
            !feedDraft.title.trim() ||
            !feedDraft.url.trim() ||
            !feedDraft.workspaceId ||
            !feedDraft.folderId ||
            !Number.isFinite(intervalSeconds) ||
            intervalSeconds <= 0
        ) {
            return;
        }

        if (editingFeedId) {
            await onUpdateFeed({
                id: editingFeedId,
                title: feedDraft.title.trim(),
                url: feedDraft.url.trim(),
                interval_seconds: intervalSeconds,
                workspace_id: feedDraft.workspaceId,
                folder_id: feedDraft.folderId,
                enabled: true,
            });
        } else {
            await onCreateFeed({
                title: feedDraft.title.trim(),
                url: feedDraft.url.trim(),
                interval_seconds: intervalSeconds,
                workspace_id: feedDraft.workspaceId,
                folder_id: feedDraft.folderId,
                enabled: true,
            });
        }

        setFeedOpen(false);
        setEditingFeedId(null);
    };

    const handleImportFile = async (file: File | undefined) => {
        if (!file) {
            return;
        }

        const content = await file.text();
        setImportSource(content);
        setImportOpen(true);
    };

    const handleImportDrop: DragEventHandler<HTMLDivElement> = async (
        event,
    ) => {
        event.preventDefault();
        const file = event.dataTransfer.files.item(0);
        await handleImportFile(file ?? undefined);
    };

    const handleImportSubmit = async (mode: ImportMode) => {
        if (!importSource) {
            return;
        }

        await onImportConfig(mode, importSource);
        setImportOpen(false);
        setImportSource("");
    };

    const handleDeleteConfirm = async () => {
        if (!deleteIntent) {
            return;
        }

        if (deleteIntent.entity === "feed") {
            await onDeleteFeed(deleteIntent.id);
        } else if (deleteIntent.entity === "folder") {
            await onDeleteFolder(deleteIntent.id);
        } else {
            await onDeleteWorkspace(deleteIntent.id);
        }

        setDeleteIntent(null);
    };

    const foldersForDraftWorkspace = (config?.folders ?? []).filter(
        (folder) => folder.workspace_id === feedDraft.workspaceId,
    );

    return (
        <>
            <SidebarUI variant="floating">
                <SidebarHeader>
                    <SidebarMenu>
                        <SidebarMenuItem>
                            <div className="flex items-center gap-2">
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <SidebarMenuButton>
                                            {activeWorkspace?.name ??
                                                "Выберите workspace"}
                                        </SidebarMenuButton>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent className="w-[--radix-popper-anchor-width]">
                                        {(config?.workspaces ?? []).map(
                                            (workspace) => (
                                                <DropdownMenuItem
                                                    key={workspace.id}
                                                    onClick={() =>
                                                        onWorkspaceChange(
                                                            workspace.id,
                                                        )
                                                    }
                                                >
                                                    <span>
                                                        {workspace.name}
                                                    </span>
                                                </DropdownMenuItem>
                                            ),
                                        )}
                                        <DropdownMenuItem
                                            onClick={() =>
                                                setWorkspaceManageOpen(true)
                                            }
                                        >
                                            Управление workspace
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>

                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setWorkspaceOpen(true)}
                                >
                                    + WS
                                </Button>
                            </div>
                        </SidebarMenuItem>
                    </SidebarMenu>

                    <div className="mt-2 flex gap-2">
                        <Button
                            variant={
                                viewMode === "unread" ? "default" : "outline"
                            }
                            size="sm"
                            onClick={() => setViewMode("unread")}
                        >
                            Unread ({unreadEntries.length})
                        </Button>
                        <Button
                            variant={
                                viewMode === "feeds" ? "default" : "outline"
                            }
                            size="sm"
                            onClick={() => setViewMode("feeds")}
                        >
                            Feeds
                        </Button>
                    </div>

                    {viewMode === "feeds" ? (
                        <div className="mt-2 flex gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setFolderOpen(true)}
                                disabled={!activeWorkspaceId}
                            >
                                + Folder
                            </Button>
                            <Button
                                size="sm"
                                onClick={openCreateFeed}
                                disabled={!folders.length}
                            >
                                + Feed
                            </Button>
                        </div>
                    ) : null}
                </SidebarHeader>

                <SidebarContent>
                    {viewMode === "unread" ? (
                        <SidebarGroup>
                            <SidebarGroupLabel className="flex items-center justify-between gap-2">
                                <span>Все непрочитанные</span>
                                <Button
                                    variant="outline"
                                    size="xs"
                                    disabled={busy || unreadEntries.length === 0}
                                    onClick={() => {
                                        onMarkAllEntriesRead().catch(console.error);
                                    }}
                                >
                                    Прочитать всё
                                </Button>
                            </SidebarGroupLabel>
                            <SidebarGroupContent className="pl-2">
                                <SidebarMenu className="gap-1">
                                    {unreadEntries.map((item) => (
                                        <SidebarMenuItem
                                            key={`${item.feed_id}:${item.entry_id}`}
                                        >
                                            <SidebarMenuButton
                                                className="h-auto py-1.5"
                                                onClick={() =>
                                                    onSelectUnreadEntry(
                                                        item.feed_id,
                                                        item.entry_id,
                                                    )
                                                }
                                            >
                                                <span className="truncate">
                                                    {item.entry_title}
                                                </span>
                                            </SidebarMenuButton>
                                            <p className="px-2 text-[11px] text-muted-foreground">
                                                {item.feed_title}
                                            </p>
                                        </SidebarMenuItem>
                                    ))}
                                    {!unreadEntries.length ? (
                                        <p className="px-2 py-2 text-xs text-muted-foreground">
                                            Непрочитанных записей пока нет
                                        </p>
                                    ) : null}
                                </SidebarMenu>
                            </SidebarGroupContent>
                        </SidebarGroup>
                    ) : (
                        folders.map((folder) => {
                            const folderFeeds =
                                feedsByFolder.get(folder.id) ?? [];

                            return (
                                <SidebarGroup key={folder.id}>
                                    <SidebarGroupLabel className="flex items-center justify-between gap-2">
                                        <span className="truncate">{folder.name}</span>
                                        <Button
                                            variant="ghost"
                                            size="icon-sm"
                                            className="size-6"
                                            onClick={() =>
                                                setDeleteIntent({
                                                    entity: "folder",
                                                    id: folder.id,
                                                    name: folder.name,
                                                })
                                            }
                                            disabled={busy}
                                        >
                                            ✕
                                        </Button>
                                    </SidebarGroupLabel>
                                    <SidebarGroupContent className="pl-2">
                                        <SidebarMenu className="gap-1">
                                            {folderFeeds.map((feed) => {
                                                const health =
                                                    cache?.feeds[feed.id]
                                                        ?.health;
                                                const unreadCount =
                                                    getFeedUnreadCount(feed.id);

                                                return (
                                                    <SidebarMenuItem
                                                        key={feed.id}
                                                    >
                                                        <div className="flex items-center gap-1">
                                                            <SidebarMenuButton
                                                                isActive={
                                                                    activeFeedId ===
                                                                    feed.id
                                                                }
                                                                className="h-auto flex-1 py-1.5"
                                                                onClick={() =>
                                                                    onSelectFeed(
                                                                        feed.id,
                                                                    )
                                                                }
                                                            >
                                                                <span className="truncate">
                                                                    {feed.title}
                                                                </span>
                                                                {unreadCount >
                                                                0 ? (
                                                                    <span className="ml-2 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                                                        {
                                                                            unreadCount
                                                                        }
                                                                    </span>
                                                                ) : null}
                                                                {health?.is_fetching ? (
                                                                    <span className="ml-2 inline-flex size-3 animate-spin rounded-full border border-primary border-t-transparent" />
                                                                ) : null}
                                                            </SidebarMenuButton>

                                                            <Button
                                                                variant="ghost"
                                                                size="icon-sm"
                                                                className="size-7"
                                                                onClick={() => {
                                                                    onRefreshFeed(
                                                                        feed.id,
                                                                    ).catch(
                                                                        console.error,
                                                                    );
                                                                }}
                                                            >
                                                                ↻
                                                            </Button>

                                                            <DropdownMenu>
                                                                <DropdownMenuTrigger
                                                                    asChild
                                                                >
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="icon-sm"
                                                                        className="size-7"
                                                                    >
                                                                        •••
                                                                    </Button>
                                                                </DropdownMenuTrigger>
                                                                <DropdownMenuContent>
                                                                    <DropdownMenuItem
                                                                        onClick={() =>
                                                                            openEditFeed(
                                                                                feed,
                                                                            )
                                                                        }
                                                                    >
                                                                        Edit
                                                                    </DropdownMenuItem>
                                                                    <DropdownMenuItem
                                                                        onClick={() =>
                                                                            setDeleteIntent(
                                                                                {
                                                                                    entity: "feed",
                                                                                    id: feed.id,
                                                                                    name: feed.title,
                                                                                },
                                                                            )
                                                                        }
                                                                    >
                                                                        Delete
                                                                    </DropdownMenuItem>
                                                                </DropdownMenuContent>
                                                            </DropdownMenu>
                                                        </div>

                                                        {health?.last_error ? (
                                                            <p className="px-2 text-[11px] text-red-500">
                                                                {
                                                                    health.last_error
                                                                }
                                                            </p>
                                                        ) : null}
                                                    </SidebarMenuItem>
                                                );
                                            })}
                                        </SidebarMenu>
                                    </SidebarGroupContent>
                                </SidebarGroup>
                            );
                        })
                    )}
                </SidebarContent>

                <SidebarFooter>
                    <div
                        className="mb-2 rounded-md border border-dashed p-2 text-center text-xs text-muted-foreground"
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={handleImportDrop}
                    >
                        Drop JSON here to import
                    </div>

                    <input
                        ref={importInputRef}
                        type="file"
                        accept="application/json"
                        className="hidden"
                        onChange={async (event) => {
                            await handleImportFile(event.target.files?.[0]);
                            event.target.value = "";
                        }}
                    />

                    <div className="flex gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => importInputRef.current?.click()}
                        >
                            Import JSON
                        </Button>
                        <Button size="sm" onClick={onExportConfig}>
                            Export
                        </Button>
                    </div>

                    <div className="mt-2 grid grid-cols-2 gap-2">
                        <div>{statsTrigger}</div>
                        <div>{settingsTrigger}</div>
                    </div>
                </SidebarFooter>
            </SidebarUI>

            <Dialog open={workspaceOpen} onOpenChange={setWorkspaceOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Create workspace</DialogTitle>
                    </DialogHeader>
                    <FieldGroup>
                        <Field>
                            <Label htmlFor="workspace-name">Name</Label>
                            <Input
                                id="workspace-name"
                                value={workspaceName}
                                onChange={(event) =>
                                    setWorkspaceName(event.target.value)
                                }
                            />
                        </Field>
                    </FieldGroup>
                    <DialogFooter>
                        <Button
                            onClick={handleWorkspaceCreate}
                            disabled={busy || !workspaceName.trim()}
                        >
                            Create
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={workspaceManageOpen}
                onOpenChange={setWorkspaceManageOpen}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Manage workspaces</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-2">
                        {(config?.workspaces ?? []).map((workspace) => (
                            <div
                                key={workspace.id}
                                className="flex items-center justify-between rounded-md border p-2"
                            >
                                <div>
                                    <p className="text-sm font-medium">
                                        {workspace.name}
                                    </p>
                                    <p className="text-xs text-muted-foreground">
                                        {workspace.id}
                                    </p>
                                </div>
                                <div className="flex gap-2">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() =>
                                            onWorkspaceChange(workspace.id)
                                        }
                                        disabled={workspace.id === activeWorkspaceId}
                                    >
                                        Open
                                    </Button>
                                    <Button
                                        variant="destructive"
                                        size="sm"
                                        onClick={() =>
                                            setDeleteIntent({
                                                entity: "workspace",
                                                id: workspace.id,
                                                name: workspace.name,
                                            })
                                        }
                                        disabled={busy}
                                    >
                                        Delete
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog open={folderOpen} onOpenChange={setFolderOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Create folder</DialogTitle>
                        <DialogDescription>
                            Workspace: {activeWorkspace?.name ?? "-"}
                        </DialogDescription>
                    </DialogHeader>
                    <FieldGroup>
                        <Field>
                            <Label htmlFor="folder-name">Name</Label>
                            <Input
                                id="folder-name"
                                value={folderName}
                                onChange={(event) =>
                                    setFolderName(event.target.value)
                                }
                            />
                        </Field>
                    </FieldGroup>
                    <DialogFooter>
                        <Button
                            onClick={handleFolderCreate}
                            disabled={
                                busy || !folderName.trim() || !activeWorkspaceId
                            }
                        >
                            Create
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={feedOpen}
                onOpenChange={(open) => {
                    setFeedOpen(open);
                    if (!open) {
                        setEditingFeedId(null);
                    }
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {editingFeedId ? "Edit feed" : "Create feed"}
                        </DialogTitle>
                    </DialogHeader>

                    <FieldGroup>
                        <Field>
                            <Label htmlFor="feed-title">Title</Label>
                            <Input
                                id="feed-title"
                                value={feedDraft.title}
                                onChange={(event) =>
                                    updateDraft("title", event.target.value)
                                }
                            />
                        </Field>

                        <Field>
                            <Label htmlFor="feed-url">URL</Label>
                            <Input
                                id="feed-url"
                                value={feedDraft.url}
                                onChange={(event) =>
                                    updateDraft("url", event.target.value)
                                }
                            />
                        </Field>

                        <Field>
                            <Label htmlFor="feed-interval">
                                Interval seconds
                            </Label>
                            <Input
                                id="feed-interval"
                                type="number"
                                min={1}
                                value={feedDraft.intervalSeconds}
                                onChange={(event) =>
                                    updateDraft(
                                        "intervalSeconds",
                                        event.target.value,
                                    )
                                }
                            />
                        </Field>

                        <Field>
                            <Label htmlFor="feed-workspace">Workspace</Label>
                            <select
                                id="feed-workspace"
                                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                                value={feedDraft.workspaceId}
                                onChange={(event) => {
                                    const workspaceId = event.target.value;
                                    const firstFolder =
                                        (config?.folders ?? []).find(
                                            (folder) =>
                                                folder.workspace_id ===
                                                workspaceId,
                                        )?.id ?? "";

                                    updateDraft("workspaceId", workspaceId);
                                    updateDraft("folderId", firstFolder);
                                }}
                            >
                                <option value="">Select workspace</option>
                                {(config?.workspaces ?? []).map((workspace) => (
                                    <option
                                        key={workspace.id}
                                        value={workspace.id}
                                    >
                                        {workspace.name}
                                    </option>
                                ))}
                            </select>
                        </Field>

                        <Field>
                            <Label htmlFor="feed-folder">Folder</Label>
                            <select
                                id="feed-folder"
                                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                                value={feedDraft.folderId}
                                onChange={(event) =>
                                    updateDraft("folderId", event.target.value)
                                }
                            >
                                <option value="">Select folder</option>
                                {foldersForDraftWorkspace.map((folder) => (
                                    <option key={folder.id} value={folder.id}>
                                        {folder.name}
                                    </option>
                                ))}
                            </select>
                        </Field>
                    </FieldGroup>

                    <DialogFooter>
                        <Button onClick={handleFeedSave} disabled={busy}>
                            Save
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={importOpen} onOpenChange={setImportOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Import config</DialogTitle>
                        <DialogDescription>
                            Choose strategy for incoming JSON config.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => handleImportSubmit("replace")}
                            disabled={busy}
                        >
                            Replace
                        </Button>
                        <Button
                            onClick={() => handleImportSubmit("merge")}
                            disabled={busy}
                        >
                            Merge
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={Boolean(deleteIntent)}
                onOpenChange={(open) => {
                    if (!open) {
                        setDeleteIntent(null);
                    }
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Подтвердите удаление</DialogTitle>
                        <DialogDescription>
                            {deleteIntent
                                ? `Вы удаляете ${deleteIntent.name}. ${deleteDescriptions[deleteIntent.entity]}`
                                : ""}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setDeleteIntent(null)}
                        >
                            Отмена
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={handleDeleteConfirm}
                            disabled={busy}
                        >
                            Удалить
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
