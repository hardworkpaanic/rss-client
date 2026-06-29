import { Button } from "@/components/ui/button";
import type { FeedEntry } from "../model/types";

type FeedDetailsPanelProps = {
    entry: FeedEntry | undefined;
    isFavorite: boolean;
    onToggleFavorite: (feedId: string, entryId: string) => Promise<void>;
};

export function FeedDetailsPanel({
    entry,
    isFavorite,
    onToggleFavorite,
}: FeedDetailsPanelProps) {
    if (!entry) {
        return (
            <section className="flex h-[calc(100svh-1rem)] w-full items-center justify-center p-4">
                <p className="text-sm text-muted-foreground">
                    Выберите материал в ленте
                </p>
            </section>
        );
    }

    return (
        <section className="mt-2 h-[calc(100svh-1rem)] w-full overflow-y-auto p-4">
            <article className="mx-auto flex w-full max-w-3xl flex-col gap-5">
                <header className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                        <h1 className="text-3xl leading-tight font-semibold">
                            {entry.title}
                        </h1>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                                onToggleFavorite(entry.feed_id, entry.id).catch(
                                    console.error,
                                )
                            }
                        >
                            {isFavorite ? "★ В избранном" : "☆ В избранное"}
                        </Button>
                    </div>
                    <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
                        <span>{entry.published_at}</span>
                        <span>•</span>
                        <span>{entry.publisher}</span>
                    </div>
                </header>

                {entry.thumbnail_url ? (
                    <img
                        src={entry.thumbnail_url}
                        alt={entry.title}
                        className="max-h-[320px] w-full rounded-xl object-cover"
                    />
                ) : null}

                <p className="text-sm leading-7 text-foreground/90">
                    {entry.description}
                </p>

                <a
                    href={entry.url}
                    target="_blank"
                    rel="noreferrer"
                    className="w-fit text-sm text-primary underline-offset-4 hover:underline"
                >
                    Открыть оригинал
                </a>
            </article>
        </section>
    );
}
