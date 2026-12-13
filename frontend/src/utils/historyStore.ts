let historyIds: number[] = [];

export function getHistoryIds(): number[] {
    return historyIds;
}

export function addToHistory(id: number): void {
    historyIds = [id, ...historyIds.filter((existingId) => existingId !== id)];
}

export function clearHistory(): void {
    historyIds = [];
}