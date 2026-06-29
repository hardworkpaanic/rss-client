import { type ChangeEvent, type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import type { Profile, SettingsSection, UserSettings } from "../model/types";

type ProfileSettingsDialogProps = {
    profile: Profile;
    settings: UserSettings;
    busy?: boolean;
    onSave: (payload: { profile: Profile; settings: UserSettings }) => void;
    onClearCachePreservingFavorites: () => Promise<void>;
    onClearFavorites: () => Promise<void>;
    children: ReactNode;
};

const sections: Array<{ id: SettingsSection; label: string; hint: string }> = [
    {
        id: "profile",
        label: "Профиль",
        hint: "Имя, email, аватар и фон",
    },
    {
        id: "appearance",
        label: "Внешний вид",
        hint: "Тема и размер шрифта",
    },
    {
        id: "reading",
        label: "Чтение",
        hint: "Карточки и изображения",
    },
    {
        id: "notifications",
        label: "Уведомления",
        hint: "Звук новых записей",
    },
    {
        id: "data",
        label: "Данные",
        hint: "Очистка кэша, избранного и фильтры слов",
    },
];

const readDataUrl = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("failed to read file"));
        reader.readAsDataURL(file);
    });
};

export function ProfileSettingsDialog({
    profile,
    settings,
    busy = false,
    onSave,
    onClearCachePreservingFavorites,
    onClearFavorites,
    children,
}: ProfileSettingsDialogProps) {
    const [open, setOpen] = useState(false);
    const [activeSection, setActiveSection] =
        useState<SettingsSection>("profile");
    const [nextProfile, setNextProfile] = useState(profile);
    const [nextSettings, setNextSettings] = useState(settings);
    const [wordDraft, setWordDraft] = useState("");

    useEffect(() => {
        if (open) {
            setNextProfile(profile);
            setNextSettings(settings);
            setActiveSection("profile");
            setWordDraft("");
        }
    }, [open, profile, settings]);

    const updateProfile = <K extends keyof Profile>(key: K, value: Profile[K]) => {
        setNextProfile((prev) => ({ ...prev, [key]: value }));
    };

    const updateSettings = <K extends keyof UserSettings>(
        key: K,
        value: UserSettings[K],
    ) => {
        setNextSettings((prev) => ({ ...prev, [key]: value }));
    };

    const handleSave = () => {
        onSave({ profile: nextProfile, settings: nextSettings });
        setOpen(false);
    };

    const addWordFilter = () => {
        const word = wordDraft.trim();
        if (!word) {
            return;
        }

        if (
            nextSettings.wordFilters.some(
                (item) => item.toLocaleLowerCase() === word.toLocaleLowerCase(),
            )
        ) {
            setWordDraft("");
            return;
        }

        updateSettings("wordFilters", [...nextSettings.wordFilters, word]);
        setWordDraft("");
    };

    const removeWordFilter = (word: string) => {
        updateSettings(
            "wordFilters",
            nextSettings.wordFilters.filter(
                (item) => item.toLocaleLowerCase() !== word.toLocaleLowerCase(),
            ),
        );
    };

    const handleImageUpload = async (
        event: ChangeEvent<HTMLInputElement>,
        key: "avatarDataUrl" | "backgroundDataUrl",
    ) => {
        const file = event.target.files?.[0];
        if (!file) {
            return;
        }

        try {
            const dataUrl = await readDataUrl(file);
            updateProfile(key, dataUrl);
        } catch {
            // Ignore invalid file read.
        } finally {
            event.target.value = "";
        }
    };

    const handleSoundUpload = async (
        event: ChangeEvent<HTMLInputElement>,
    ) => {
        const file = event.target.files?.[0];
        if (!file) {
            return;
        }

        try {
            const dataUrl = await readDataUrl(file);
            updateSettings("customSoundDataUrl", dataUrl);
            updateSettings("soundSource", "custom");
        } catch {
            // Ignore invalid file read.
        } finally {
            event.target.value = "";
        }
    };

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>{children}</DialogTrigger>

            <DialogContent className="w-[min(96vw,980px)] max-w-[980px] p-0">
                <div className="flex min-h-[540px] w-full">
                    <aside className="flex w-[260px] flex-col border-r border-border p-4">
                        <DialogHeader>
                            <DialogTitle>Настройки</DialogTitle>
                            <DialogDescription>
                                Параметры аккаунта и интерфейса
                            </DialogDescription>
                        </DialogHeader>

                        <Separator className="my-4" />

                        <div className="flex flex-col gap-2">
                            {sections.map((section) => (
                                <button
                                    key={section.id}
                                    type="button"
                                    onClick={() => setActiveSection(section.id)}
                                    className={[
                                        "flex w-full flex-col rounded-md border px-3 py-2 text-left text-xs transition-colors",
                                        activeSection === section.id
                                            ? "border-primary/25 bg-primary/10 text-foreground"
                                            : "border-transparent hover:bg-muted",
                                    ].join(" ")}
                                >
                                    <span className="font-medium">
                                        {section.label}
                                    </span>
                                    <span className="text-muted-foreground">
                                        {section.hint}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </aside>

                    <section className="flex flex-1 flex-col p-4">
                        {activeSection === "profile" && (
                            <FieldGroup>
                                <Field>
                                    <Label htmlFor="settings-display-name">
                                        Имя аккаунта
                                    </Label>
                                    <Input
                                        id="settings-display-name"
                                        value={nextProfile.displayName}
                                        onChange={(event) =>
                                            updateProfile(
                                                "displayName",
                                                event.target.value,
                                            )
                                        }
                                    />
                                </Field>
                                <Field>
                                    <Label htmlFor="settings-email">Email</Label>
                                    <Input
                                        id="settings-email"
                                        type="email"
                                        value={nextProfile.email}
                                        onChange={(event) =>
                                            updateProfile(
                                                "email",
                                                event.target.value,
                                            )
                                        }
                                    />
                                </Field>
                                <Field>
                                    <Label htmlFor="settings-avatar">
                                        Аватар
                                    </Label>
                                    <Input
                                        id="settings-avatar"
                                        type="file"
                                        accept="image/*"
                                        onChange={(event) =>
                                            handleImageUpload(event, "avatarDataUrl")
                                        }
                                    />
                                </Field>
                                <Field>
                                    <Label htmlFor="settings-background">
                                        Фон карточки профиля
                                    </Label>
                                    <Input
                                        id="settings-background"
                                        type="file"
                                        accept="image/*"
                                        onChange={(event) =>
                                            handleImageUpload(
                                                event,
                                                "backgroundDataUrl",
                                            )
                                        }
                                    />
                                </Field>

                                <div className="rounded-lg border border-border p-3">
                                    <p className="mb-2 text-xs font-medium text-muted-foreground">
                                        Карточка профиля (черновик)
                                    </p>
                                    <div
                                        className="rounded-lg border border-border p-4"
                                        style={{
                                            backgroundImage:
                                                nextProfile.backgroundDataUrl
                                                    ? `url(${nextProfile.backgroundDataUrl})`
                                                    : undefined,
                                            backgroundSize: "cover",
                                            backgroundPosition: "center",
                                        }}
                                    >
                                        <div className="rounded-lg bg-background/90 p-3 backdrop-blur">
                                            <div className="flex items-center gap-3">
                                                <div className="size-14 overflow-hidden rounded-full border bg-muted">
                                                    {nextProfile.avatarDataUrl ? (
                                                        <img
                                                            src={
                                                                nextProfile.avatarDataUrl
                                                            }
                                                            alt={
                                                                nextProfile.displayName
                                                            }
                                                            className="size-full object-cover"
                                                        />
                                                    ) : null}
                                                </div>
                                                <div>
                                                    <p className="text-sm font-semibold">
                                                        {nextProfile.displayName ||
                                                            "Без имени"}
                                                    </p>
                                                    <p className="text-xs text-muted-foreground">
                                                        {nextProfile.email ||
                                                            "email не указан"}
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                                                <div className="rounded-md border border-dashed p-2">
                                                    Статистика (скоро)
                                                </div>
                                                <div className="rounded-md border border-dashed p-2">
                                                    Избранное (скоро)
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </FieldGroup>
                        )}

                        {activeSection === "appearance" && (
                            <FieldGroup>
                                <Field>
                                    <Label htmlFor="settings-theme">Тема</Label>
                                    <select
                                        id="settings-theme"
                                        className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                                        value={nextSettings.theme}
                                        onChange={(event) =>
                                            updateSettings(
                                                "theme",
                                                event.target
                                                    .value as UserSettings["theme"],
                                            )
                                        }
                                    >
                                        <option value="system">System</option>
                                        <option value="light">Light</option>
                                        <option value="dark">Dark</option>
                                    </select>
                                </Field>
                                <Field>
                                    <Label htmlFor="settings-font-size">
                                        Размер шрифта
                                    </Label>
                                    <select
                                        id="settings-font-size"
                                        className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                                        value={nextSettings.fontSize}
                                        onChange={(event) =>
                                            updateSettings(
                                                "fontSize",
                                                event.target
                                                    .value as UserSettings["fontSize"],
                                            )
                                        }
                                    >
                                        <option value="small">Small</option>
                                        <option value="normal">Normal</option>
                                        <option value="large">Large</option>
                                    </select>
                                </Field>
                            </FieldGroup>
                        )}

                        {activeSection === "reading" && (
                            <FieldGroup>
                                <label className="flex items-center justify-between rounded-md border p-3 text-xs">
                                    <span>Компактный вид карточек</span>
                                    <input
                                        type="checkbox"
                                        checked={nextSettings.compactCards}
                                        onChange={(event) =>
                                            updateSettings(
                                                "compactCards",
                                                event.target.checked,
                                            )
                                        }
                                        className="size-4 accent-primary"
                                    />
                                </label>
                                <label className="flex items-center justify-between rounded-md border p-3 text-xs">
                                    <span>Показывать изображения в карточках</span>
                                    <input
                                        type="checkbox"
                                        checked={nextSettings.showPreviewImages}
                                        onChange={(event) =>
                                            updateSettings(
                                                "showPreviewImages",
                                                event.target.checked,
                                            )
                                        }
                                        className="size-4 accent-primary"
                                    />
                                </label>
                            </FieldGroup>
                        )}

                        {activeSection === "notifications" && (
                            <FieldGroup>
                                <label className="flex items-center justify-between rounded-md border p-3 text-xs">
                                    <span>Звуковые уведомления</span>
                                    <input
                                        type="checkbox"
                                        checked={nextSettings.enableSoundAlerts}
                                        onChange={(event) =>
                                            updateSettings(
                                                "enableSoundAlerts",
                                                event.target.checked,
                                            )
                                        }
                                        className="size-4 accent-primary"
                                    />
                                </label>
                                <Field>
                                    <Label htmlFor="settings-sound-source">
                                        Источник звука
                                    </Label>
                                    <select
                                        id="settings-sound-source"
                                        className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                                        value={nextSettings.soundSource}
                                        onChange={(event) =>
                                            updateSettings(
                                                "soundSource",
                                                event.target
                                                    .value as UserSettings["soundSource"],
                                            )
                                        }
                                    >
                                        <option value="default">
                                            Default (assets/defult.mp3)
                                        </option>
                                        <option value="custom">Custom</option>
                                    </select>
                                </Field>
                                <Field>
                                    <Label htmlFor="settings-custom-sound">
                                        Загрузить свой звук
                                    </Label>
                                    <Input
                                        id="settings-custom-sound"
                                        type="file"
                                        accept="audio/*"
                                        onChange={handleSoundUpload}
                                    />
                                    {nextSettings.customSoundDataUrl ? (
                                        <p className="text-xs text-muted-foreground">
                                            Кастомный звук загружен
                                        </p>
                                    ) : (
                                        <p className="text-xs text-muted-foreground">
                                            Будет использоваться дефолтный звук
                                        </p>
                                    )}
                                </Field>
                            </FieldGroup>
                        )}

                        {activeSection === "data" && (
                            <FieldGroup>
                                <div className="rounded-lg border p-3">
                                    <p className="text-xs font-medium">
                                        Очистка данных
                                    </p>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                        Кэш очищает записи лент и прочитанные ID, избранное сохраняется.
                                    </p>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={() =>
                                                onClearCachePreservingFavorites().catch(
                                                    console.error,
                                                )
                                            }
                                            disabled={busy}
                                        >
                                            Очистить кэш (избранное сохранится)
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="destructive"
                                            onClick={() =>
                                                onClearFavorites().catch(console.error)
                                            }
                                            disabled={busy}
                                        >
                                            Очистить избранное
                                        </Button>
                                    </div>
                                </div>

                                <div className="rounded-lg border p-3">
                                    <p className="text-xs font-medium">Фильтры слов</p>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                        Поиск выполняется по title + description без учета регистра.
                                    </p>
                                    <div className="mt-3 flex gap-2">
                                        <Input
                                            value={wordDraft}
                                            placeholder="Например: rust"
                                            onChange={(event) =>
                                                setWordDraft(event.target.value)
                                            }
                                            onKeyDown={(event) => {
                                                if (event.key === "Enter") {
                                                    event.preventDefault();
                                                    addWordFilter();
                                                }
                                            }}
                                        />
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={addWordFilter}
                                        >
                                            Добавить
                                        </Button>
                                    </div>

                                    <div className="mt-3 flex flex-wrap gap-2">
                                        {nextSettings.wordFilters.map((word) => (
                                            <span
                                                key={word.toLocaleLowerCase()}
                                                className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs"
                                            >
                                                {word}
                                                <button
                                                    type="button"
                                                    className="text-muted-foreground hover:text-foreground"
                                                    onClick={() => removeWordFilter(word)}
                                                    aria-label={`Удалить слово ${word}`}
                                                >
                                                    ✕
                                                </button>
                                            </span>
                                        ))}
                                        {nextSettings.wordFilters.length === 0 ? (
                                            <p className="text-xs text-muted-foreground">
                                                Список слов пока пуст.
                                            </p>
                                        ) : null}
                                    </div>
                                </div>
                            </FieldGroup>
                        )}

                        <DialogFooter className="mt-auto pt-4">
                            <DialogClose asChild>
                                <Button variant="outline">Отмена</Button>
                            </DialogClose>
                            <Button type="button" onClick={handleSave} disabled={busy}>
                                Сохранить изменения
                            </Button>
                        </DialogFooter>
                    </section>
                </div>
            </DialogContent>
        </Dialog>
    );
}
