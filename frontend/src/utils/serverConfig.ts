import { Platform } from "react-native";

const DEFAULT_SERVER_URL =
    Platform.OS === "web"
        ? "http://localhost:8010/proxy"
        : "http://192.168.1.42:3000";

let currentServerUrl: string = DEFAULT_SERVER_URL;

export function normalizeServerUrl(input: string): string {
    const trimmed = input.trim().replace(/\/+$/, "");
    if (!trimmed) return DEFAULT_SERVER_URL;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `http://${trimmed}`;
}

export function getApiBaseUrl(): string {
    return currentServerUrl;
}

export function setApiBaseUrl(rawInput: string): string {
    currentServerUrl = normalizeServerUrl(rawInput);
    return currentServerUrl;
}