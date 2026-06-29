import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import type { FeedEntry, Profile } from "../model/types";

type StatsFavoritesDialogProps = {
    profile: Profile;
    allEntries: FeedEntry[];
    favorites: FeedEntry[];
    favoriteEntryKeys: Set<string>;
    wordFilters: string[];
    onToggleFavorite: (feedId: string, entryId: string) => Promise<void>;
    children: ReactNode;
};

type CoreStats = {
    todayCount: number;
    weekCount: number;
    monthCount: number;
    histogram: number[];
    peakHour: number;
};

const buildFavoriteKey = (feedId: string, entryId: string) => `${feedId}::${entryId}`;

const startOfDay = (date: Date): Date => {
    const next = new Date(date);
    next.setHours(0, 0, 0, 0);
    return next;
};

const startOfWeek = (date: Date): Date => {
    const next = startOfDay(date);
    const dayOfWeek = next.getDay();
    const diffToMonday = (dayOfWeek + 6) % 7;
    next.setDate(next.getDate() - diffToMonday);
    return next;
};

const startOfMonth = (date: Date): Date => {
    const next = startOfDay(date);
    next.setDate(1);
    return next;
};

const computeCoreStats = (entries: FeedEntry[]): CoreStats => {
    const now = new Date();
    const dayStart = startOfDay(now);
    const weekStart = startOfWeek(now);
    const monthStart = startOfMonth(now);

    let todayCount = 0;
    let weekCount = 0;
    let monthCount = 0;
    const histogram = Array.from({ length: 24 }, () => 0);

    for (const entry of entries) {
        const published = new Date(entry.published_at);
        if (Number.isNaN(published.getTime())) {
            continue;
        }

        if (published >= dayStart) {
            todayCount += 1;
        }
        if (published >= weekStart) {
            weekCount += 1;
        }
        if (published >= monthStart) {
            monthCount += 1;
        }

        histogram[published.getHours()] += 1;
    }

    let peakHour = 0;
    for (let hour = 1; hour < histogram.length; hour += 1) {
        if (histogram[hour] > histogram[peakHour]) {
            peakHour = hour;
        }
    }

    return {
        todayCount,
        weekCount,
        monthCount,
        histogram,
        peakHour,
    };
};

const formatPublishedAt = (value: string): string => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return value;
    }

    return date.toLocaleString();
};

export function StatsFavoritesDialog({
    profile,
    allEntries,
    favorites,
    favoriteEntryKeys,
    wordFilters,
    onToggleFavorite,
    children,
}: StatsFavoritesDialogProps) {
    const [open, setOpen] = useState(false);
    const [pendingFavoriteKey, setPendingFavoriteKey] = useState<string | null>(null);

    const stats = useMemo(() => computeCoreStats(allEntries), [allEntries]);

    const wordStats = useMemo(() => {
        const normalizedWords = wordFilters
            .map((word) => word.trim())
            .filter((word) => word.length > 0)
            .map((word) => ({ original: word, normalized: word.toLocaleLowerCase() }));

        return normalizedWords.map((wordMeta) => {
            let count = 0;
            for (const entry of allEntries) {
                const text = `${entry.title} ${entry.description}`.toLocaleLowerCase();
                if (text.includes(wordMeta.normalized)) {
                    count += 1;
                }
            }

            return {
                word: wordMeta.original,
                count,
            };
        });
    }, [allEntries, wordFilters]);

    const favoritesSorted = useMemo(() => {
        return [...favorites].sort(
            (left, right) =>
                new Date(right.published_at).getTime() -
                new Date(left.published_at).getTime(),
        );
    }, [favorites]);

    const histogramMax = useMemo(() => {
        return Math.max(1, ...stats.histogram);
    }, [stats.histogram]);

    const handleToggleFavorite = async (feedId: string, entryId: string) => {
        const key = buildFavoriteKey(feedId, entryId);
        setPendingFavoriteKey(key);
        try {
            await onToggleFavorite(feedId, entryId);
        } finally {
            setPendingFavoriteKey((current) => (current === key ? null : current));
        }
    };

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>{children}</DialogTrigger>
            <DialogContent className="w-[min(96vw,1080px)] max-w-[1080px] overflow-hidden p-0">
                <div className="max-h-[92svh] overflow-y-auto">
                    <header
                        className="relative min-h-[190px] overflow-hidden p-6"
                        style={{
                            backgroundImage: profile.backgroundDataUrl
                                ? `url(${profile.backgroundDataUrl})`
                                : "linear-gradient(135deg, #123d5a 0%, #214d3b 40%, #584311 100%)",
                            backgroundSize: "cover",
                            backgroundPosition: "center",
                        }}
                    >
                        <div className="absolute inset-0 bg-black/45" />
                        <div className="relative z-10 flex items-end gap-4">
                            <div className="size-20 overflow-hidden rounded-full border border-white/70 bg-white/20">
                                {profile.avatarDataUrl ? (
                                    <img
                                        src={profile.avatarDataUrl}
                                        alt={profile.displayName || "Profile"}
                                        className="size-full object-cover"
                                    />
                                ) : (
                                    <div className="flex size-full items-center justify-center text-2xl font-semibold text-white">
                                        {(profile.displayName.trim()[0] || "R").toUpperCase()}
                                    </div>
                                )}
                            </div>
                            <div>
                                <p className="text-xs uppercase tracking-[0.2em] text-white/80">
                                    RSS Dashboard
                                </p>
                                <h2 className="text-xl font-semibold text-white">
                                    {profile.displayName || "Reader"}
                                </h2>
                                <p className="text-xs text-white/80">
                                    {profile.email || "Личная статистика и избранные материалы"}
                                </p>
                            </div>
                        </div>
                    </header>

                    <div className="space-y-6 p-5 sm:p-6">
                        <DialogHeader className="space-y-1">
                            <DialogTitle>Статистика и избранное</DialogTitle>
                            <DialogDescription>
                                Аналитика строится по published_at в локальной таймзоне устройства.
                            </DialogDescription>
                        </DialogHeader>

                        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            <article className="rounded-xl border bg-card p-4">
                                <p className="text-xs text-muted-foreground">Сегодня</p>
                                <p className="mt-1 text-2xl font-semibold">{stats.todayCount}</p>
                            </article>
                            <article className="rounded-xl border bg-card p-4">
                                <p className="text-xs text-muted-foreground">Текущая неделя</p>
                                <p className="mt-1 text-2xl font-semibold">{stats.weekCount}</p>
                            </article>
                            <article className="rounded-xl border bg-card p-4">
                                <p className="text-xs text-muted-foreground">Текущий месяц</p>
                                <p className="mt-1 text-2xl font-semibold">{stats.monthCount}</p>
                            </article>
                            <article className="rounded-xl border bg-card p-4">
                                <p className="text-xs text-muted-foreground">Пиковый час</p>
                                <p className="mt-1 text-2xl font-semibold">
                                    {String(stats.peakHour).padStart(2, "0")}:00
                                </p>
                            </article>
                        </section>

                        <section className="rounded-xl border bg-card p-4">
                            <h3 className="text-sm font-medium">Почасовая активность</h3>
                            <div className="mt-3 overflow-x-auto">
                                <div className="flex h-32 min-w-[760px] items-end gap-1">
                                    {stats.histogram.map((count, hour) => {
                                        const barHeight = Math.max(
                                            6,
                                            Math.round((count / histogramMax) * 100),
                                        );

                                        return (
                                            <div
                                                key={hour}
                                                className="flex w-7 flex-col items-center gap-1"
                                            >
                                                <div className="text-[10px] text-muted-foreground">
                                                    {count}
                                                </div>
                                                <div
                                                    className="w-full rounded-t bg-primary/70"
                                                    style={{ height: `${barHeight}%` }}
                                                />
                                                <div className="text-[10px] text-muted-foreground">
                                                    {String(hour).padStart(2, "0")}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </section>

                        <section className="rounded-xl border bg-card p-4">
                            <h3 className="text-sm font-medium">Фильтры слов</h3>
                            {wordStats.length === 0 ? (
                                <p className="mt-2 text-xs text-muted-foreground">
                                    Добавьте слова в настройках, чтобы видеть отдельную статистику.
                                </p>
                            ) : (
                                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                    {wordStats.map((item) => (
                                        <article
                                            key={item.word.toLocaleLowerCase()}
                                            className="rounded-lg border p-3"
                                        >
                                            <p className="text-xs text-muted-foreground">Слово</p>
                                            <p className="text-sm font-medium">{item.word}</p>
                                            <p className="mt-2 text-xl font-semibold">{item.count}</p>
                                        </article>
                                    ))}
                                </div>
                            )}
                        </section>

                        <section className="rounded-xl border bg-card p-4">
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-sm font-medium">Избранные материалы</h3>
                                <span className="text-xs text-muted-foreground">
                                    {favoritesSorted.length} шт.
                                </span>
                            </div>
                            <Separator className="my-3" />

                            {favoritesSorted.length === 0 ? (
                                <p className="text-xs text-muted-foreground">
                                    Пока нет избранного. Нажмите на звезду в списке или в карточке новости.
                                </p>
                            ) : (
                                <div className="space-y-2">
                                    {favoritesSorted.map((entry) => {
                                        const key = buildFavoriteKey(entry.feed_id, entry.id);
                                        const isFavorite = favoriteEntryKeys.has(key);
                                        const isPending = pendingFavoriteKey === key;

                                        return (
                                            <article
                                                key={key}
                                                className="rounded-lg border p-3"
                                            >
                                                <div className="flex items-start justify-between gap-3">
                                                    <div>
                                                        <h4 className="line-clamp-2 text-sm font-medium">
                                                            {entry.title}
                                                        </h4>
                                                        <p className="mt-1 text-xs text-muted-foreground">
                                                            {entry.publisher} · {formatPublishedAt(entry.published_at)}
                                                        </p>
                                                    </div>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        disabled={!isFavorite || isPending}
                                                        onClick={() =>
                                                            handleToggleFavorite(
                                                                entry.feed_id,
                                                                entry.id,
                                                            )
                                                        }
                                                        title="Удалить из избранного"
                                                    >
                                                        {isPending ? "…" : "★"}
                                                    </Button>
                                                </div>

                                                <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">
                                                    {entry.description}
                                                </p>
                                                <a
                                                    href={entry.url}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="mt-2 inline-block text-xs text-primary underline-offset-4 hover:underline"
                                                >
                                                    Открыть оригинал
                                                </a>
                                            </article>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
