import type { Profile, UserSettings } from "./types";

export type LocalPreferences = {
    profile: Profile;
    settings: UserSettings;
};

const STORAGE_KEY = "rss_local_preferences_v1";

export const DEFAULT_PROFILE: Profile = {
    displayName: "Reader",
    email: "",
    avatarDataUrl: "",
    backgroundDataUrl: "",
};

export const DEFAULT_SETTINGS: UserSettings = {
    compactCards: false,
    showPreviewImages: true,
    theme: "system",
    fontSize: "normal",
    enableSoundAlerts: true,
    soundSource: "default",
    customSoundDataUrl: "",
    wordFilters: [],
};

const isObject = (value: unknown): value is Record<string, unknown> => {
    return typeof value === "object" && value !== null;
};

export const loadLocalPreferences = (): LocalPreferences => {
    if (typeof window === "undefined") {
        return { profile: DEFAULT_PROFILE, settings: DEFAULT_SETTINGS };
    }

    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            return { profile: DEFAULT_PROFILE, settings: DEFAULT_SETTINGS };
        }

        const parsed = JSON.parse(raw) as unknown;
        if (!isObject(parsed)) {
            return { profile: DEFAULT_PROFILE, settings: DEFAULT_SETTINGS };
        }

        const profile = isObject(parsed.profile) ? parsed.profile : {};
        const settings = isObject(parsed.settings) ? parsed.settings : {};

        return {
            profile: {
                displayName:
                    typeof profile.displayName === "string"
                        ? profile.displayName
                        : DEFAULT_PROFILE.displayName,
                email:
                    typeof profile.email === "string"
                        ? profile.email
                        : DEFAULT_PROFILE.email,
                avatarDataUrl:
                    typeof profile.avatarDataUrl === "string"
                        ? profile.avatarDataUrl
                        : DEFAULT_PROFILE.avatarDataUrl,
                backgroundDataUrl:
                    typeof profile.backgroundDataUrl === "string"
                        ? profile.backgroundDataUrl
                        : DEFAULT_PROFILE.backgroundDataUrl,
            },
            settings: {
                compactCards:
                    typeof settings.compactCards === "boolean"
                        ? settings.compactCards
                        : DEFAULT_SETTINGS.compactCards,
                showPreviewImages:
                    typeof settings.showPreviewImages === "boolean"
                        ? settings.showPreviewImages
                        : DEFAULT_SETTINGS.showPreviewImages,
                theme:
                    settings.theme === "light" ||
                    settings.theme === "dark" ||
                    settings.theme === "system"
                        ? settings.theme
                        : DEFAULT_SETTINGS.theme,
                fontSize:
                    settings.fontSize === "small" ||
                    settings.fontSize === "normal" ||
                    settings.fontSize === "large"
                        ? settings.fontSize
                        : DEFAULT_SETTINGS.fontSize,
                enableSoundAlerts:
                    typeof settings.enableSoundAlerts === "boolean"
                        ? settings.enableSoundAlerts
                        : DEFAULT_SETTINGS.enableSoundAlerts,
                soundSource:
                    settings.soundSource === "default" ||
                    settings.soundSource === "custom"
                        ? settings.soundSource
                        : DEFAULT_SETTINGS.soundSource,
                customSoundDataUrl:
                    typeof settings.customSoundDataUrl === "string"
                        ? settings.customSoundDataUrl
                        : DEFAULT_SETTINGS.customSoundDataUrl,
                wordFilters: Array.isArray(settings.wordFilters)
                    ? settings.wordFilters.filter(
                          (word): word is string => typeof word === "string",
                      )
                    : DEFAULT_SETTINGS.wordFilters,
            },
        };
    } catch {
        return { profile: DEFAULT_PROFILE, settings: DEFAULT_SETTINGS };
    }
};

export const saveLocalPreferences = (preferences: LocalPreferences) => {
    if (typeof window === "undefined") {
        return;
    }

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
};
