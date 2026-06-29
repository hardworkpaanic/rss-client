import { cn } from "@/lib/utils";
import type { FeedEntry } from "../model/types";
import {
    Item,
    ItemContent,
    ItemDescription,
    ItemMedia,
    ItemTitle,
} from "@/components/ui/item";
import { Button } from "@/components/ui/button";
import React from "react";

type FeedListPanelProps = {
    entries: FeedEntry[];
    unreadEntryIds: Set<string>;
    favoriteEntryIds: Set<string>;
    selectedEntryId: string | undefined;
    onSelectEntry: (entryId: string) => void;
    onRefreshFeed: () => Promise<void>;
    onToggleFavorite: (feedId: string, entryId: string) => Promise<void>;
    compactCards: boolean;
    showPreviewImages: boolean;
};

export function FeedListPanel({
    entries,
    unreadEntryIds,
    favoriteEntryIds,
    selectedEntryId,
    onSelectEntry,
    onRefreshFeed,
    onToggleFavorite,
    compactCards,
    showPreviewImages,
}: FeedListPanelProps) {
    const [isRefreshing, setIsRefreshing] = React.useState(false);

    const handleRefresh = async () => {
        setIsRefreshing(true);
        try {
            await onRefreshFeed();
        } finally {
            setIsRefreshing(false);
        }
    };

    return (
        <aside className="mt-2 h-[calc(100svh-1rem)] w-full max-w-[340px] overflow-y-auto p-2">
            <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <h2 className="text-sm font-medium">
                        Лента
                        {isRefreshing && (
                            <span className="ml-2 inline-flex size-3 animate-spin rounded-full border border-primary border-t-transparent" />
                        )}
                    </h2>
                    <span className="text-xs text-muted-foreground">
                        {entries.length} материалов
                    </span>
                </div>
                <Button
                    variant="ghost"
                    size="sm" // Убран дублирующийся size="icon", оставлен size="sm"
                    onClick={handleRefresh}
                    disabled={isRefreshing} // isLoading может не поддерживаться, используем disabled
                >
                    {isRefreshing ? "⟳" : "↻"}{" "}
                    {/* Меняем иконку при загрузке */}
                </Button>
            </div>

            <div className="flex flex-col gap-1.5">
                {entries.map((entry) => {
                    const isActive = entry.id === selectedEntryId;
                    const isUnread = unreadEntryIds.has(entry.id);
                    const isFavorite = favoriteEntryIds.has(entry.id);

                    return (
                        <Item
                            key={entry.id}
                            variant={isActive ? "muted" : "default"}
                            className={cn(
                                "cursor-pointer border-transparent",
                                isActive && "ring-1 ring-primary/25",
                            )}
                            onClick={() => onSelectEntry(entry.id)}
                        >
                            {showPreviewImages ? (
                                <ItemMedia variant="image">
                                    <img
                                        src={
                                            entry.thumbnail_url ||
                                            "https://picsum.photos/seed/rss-default/160/120"
                                        }
                                        alt={entry.title}
                                    />
                                </ItemMedia>
                            ) : null}
                            <ItemContent>
                                <div className="flex items-start justify-between gap-2">
                                    <ItemTitle>{entry.title}</ItemTitle>
                                    <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        className="shrink-0"
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            onToggleFavorite(entry.feed_id, entry.id).catch(
                                                console.error,
                                            );
                                        }}
                                        title={
                                            isFavorite
                                                ? "Убрать из избранного"
                                                : "Добавить в избранное"
                                        }
                                    >
                                        {isFavorite ? "★" : "☆"}
                                    </Button>
                                </div>
                                <ItemDescription
                                    className={compactCards ? "line-clamp-1" : undefined}
                                >
                                    {entry.publisher} · {entry.published_at}
                                    {isUnread ? (
                                        <span className="ml-2 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                            New
                                        </span>
                                    ) : null}
                                </ItemDescription>
                            </ItemContent>
                        </Item>
                    );
                })}
            </div>
        </aside>
    );
}
