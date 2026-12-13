import { File, Paths } from "expo-file-system";
import * as Linking from "expo-linking";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { addToHistory, getHistoryIds } from "../utils/historyStore";
import { getApiBaseUrl } from "../utils/serverConfig";

const SCREEN_WIDTH = 411;
const FALLBACK_COLORS = ["#242E18", "#182B1E", "#2D2716", "#2B1B18", "#1F261A"];

export type GameCategory = "short" | "mid" | "long" | "daily";

const VALID_CATEGORIES: ReadonlySet<string> = new Set([
  "short",
  "mid",
  "long",
  "daily",
]);

export interface GameRecord {
  id: number;
  name: string;
  description: string;
  time: number; // minutes
  download: string;
  accentColor: string;
}

const gameCache = new Map<string, GameRecord>();

async function safeGetJson<T>(url: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(url);
    if (!res.ok) return fallback;
    return (await res.json()) as T;
  } catch {
    return fallback;
  }
}

async function fetchGame(id: number): Promise<GameRecord> {
  const baseUrl = getApiBaseUrl();
  const cacheKey = `${baseUrl}:${id}`;
  const cached = gameCache.get(cacheKey);
  if (cached) return cached;

  const [nameRes, descRes, timeRes, dlRes] = await Promise.all([
    safeGetJson<{ name?: string }>(`${baseUrl}/game/${id}/name`, {}),
    safeGetJson<{ description?: string | null }>(
      `${baseUrl}/game/${id}/description`,
      {},
    ),
    safeGetJson<{ time?: number | null }>(`${baseUrl}/game/${id}/time`, {}),
    safeGetJson<{ download?: string }>(`${baseUrl}/game/${id}/download`, {}),
  ]);

  const record: GameRecord = {
    id,
    name: nameRes.name || `Game #${id}`,
    description: descRes.description || "No description available.",
    time: Math.max(1, Math.round((timeRes.time ?? 300) / 60)),
    download: dlRes.download || "",
    accentColor: FALLBACK_COLORS[id % FALLBACK_COLORS.length],
  };

  gameCache.set(cacheKey, record);
  return record;
}

function getSurfaceColors(baseColor: string) {
  let [r, g, b] = [36, 46, 24];
  const hex = baseColor.match(/^#([0-9a-f]{6})$/i);
  const rgb = baseColor.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i);

  if (hex) {
    const val = parseInt(hex[1], 16);
    [r, g, b] = [(val >> 16) & 255, (val >> 8) & 255, val & 255];
  } else if (rgb) {
    [r, g, b] = [
      parseInt(rgb[1], 10),
      parseInt(rgb[2], 10),
      parseInt(rgb[3], 10),
    ];
  }

  return {
    cardFill: `rgb(${Math.min(255, r + 14)}, ${Math.min(255, g + 14)}, ${Math.min(255, b + 14)})`,
    cardBorder: `rgb(${Math.min(255, r + 32)}, ${Math.min(255, g + 32)}, ${Math.min(255, b + 32)})`,
    circleFill: `rgb(${Math.min(255, r + 12)}, ${Math.min(255, g + 12)}, ${Math.min(255, b + 12)})`,
    circleBorder: `rgb(${Math.min(255, r + 26)}, ${Math.min(255, g + 26)}, ${Math.min(255, b + 26)})`,
  };
}

function buildObtainiumJson(game: GameRecord): string {
  const payload = {
    apps: [
      {
        id: `com.experiencegarden.game.${game.id}`,
        url: game.download,
      },
    ],
  };

  return JSON.stringify(payload, null, 2);
}

export default function Explore() {
  const router = useRouter();
  const { gameId, category } = useLocalSearchParams<{
    gameId?: string;
    category?: string;
  }>();

  const isHistoryMode = category === "history";

  const [gameIds, setGameIds] = useState<number[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentGame, setCurrentGame] = useState<GameRecord | null>(null);

  const slideX = useRef(new Animated.Value(0)).current;
  const contentOpacity = useRef(new Animated.Value(1)).current;
  const isAnimatingRef = useRef(false);
  const totalRef = useRef(0);
  totalRef.current = gameIds.length;

  const isHistoryModeRef = useRef(isHistoryMode);
  isHistoryModeRef.current = isHistoryMode;

  const wrapIndex = (i: number, total: number) =>
    total > 0 ? ((i % total) + total) % total : 0;

  // 1. Query GET /games/{category} (or history IDs / aggregated all games)
  useEffect(() => {
    let active = true;
    const baseUrl = getApiBaseUrl();

    const extractIds = (data: { id?: unknown[] }): number[] =>
      Array.isArray(data.id)
        ? data.id.filter(
          (v): v is number =>
            typeof v === "number" && Number.isInteger(v) && v > 0,
        )
        : [];

    const loadIds = async (): Promise<number[]> => {
      if (category === "history") {
        return getHistoryIds();
      }

      if (category && VALID_CATEGORIES.has(category)) {
        const res = await fetch(`${baseUrl}/games/${category}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: { id?: unknown[] } = await res.json();
        return extractIds(data);
      }

      const categories = ["short", "mid", "long"] as const;
      const responses = await Promise.all(
        categories.map((cat) =>
          safeGetJson<{ id?: unknown[] }>(`${baseUrl}/games/${cat}`, {
            id: [],
          }),
        ),
      );
      return Array.from(
        new Set(responses.flatMap((res) => extractIds(res))),
      ).sort((a, b) => a - b);
    };

    loadIds()
      .then((ids) => {
        if (!active) return;
        setGameIds(ids);

        const parsedParamId = gameId ? Number(gameId) : NaN;
        const startIdx = Number.isInteger(parsedParamId)
          ? ids.indexOf(parsedParamId)
          : -1;
        setCurrentIndex(startIdx >= 0 ? startIdx : 0);
      })
      .catch((err) => {
        console.error("Failed to fetch game IDs:", err);
        if (active) setGameIds([]);
      });

    return () => {
      active = false;
    };
  }, [category, gameId]);

  // 2. Query /game/{id}/{name,description,time,download} for current game & prefetch neighbors
  useEffect(() => {
    const total = gameIds.length;
    if (!total) return;

    let active = true;
    const activeId = gameIds[wrapIndex(currentIndex, total)];

    fetchGame(activeId)
      .then((rec) => {
        if (active) setCurrentGame(rec);
      })
      .catch((err) => console.error(`Failed to fetch game ${activeId}:`, err));

    if (!isHistoryMode && total > 1) {
      fetchGame(gameIds[wrapIndex(currentIndex + 1, total)]).catch(() => { });
      fetchGame(gameIds[wrapIndex(currentIndex - 1, total)]).catch(() => { });
    }

    return () => {
      active = false;
    };
  }, [gameIds, currentIndex, isHistoryMode]);

  // 3. Circular slide transition (delta: +1 next, -1 prev)
  const triggerSlideTransition = useCallback(
    (delta: 1 | -1) => {
      const total = totalRef.current;
      if (isHistoryModeRef.current || isAnimatingRef.current || total === 0) {
        return;
      }
      isAnimatingRef.current = true;

      const exitTargetX =
        delta === 1 ? -SCREEN_WIDTH * 0.65 : SCREEN_WIDTH * 0.65;

      Animated.parallel([
        Animated.timing(slideX, {
          toValue: exitTargetX,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(contentOpacity, {
          toValue: 0,
          duration: 160,
          useNativeDriver: true,
        }),
      ]).start(() => {
        setCurrentIndex((prev) => wrapIndex(prev + delta, total));
        slideX.setValue(-exitTargetX);

        Animated.parallel([
          Animated.spring(slideX, {
            toValue: 0,
            tension: 68,
            friction: 11,
            useNativeDriver: true,
          }),
          Animated.timing(contentOpacity, {
            toValue: 1,
            duration: 210,
            useNativeDriver: true,
          }),
        ]).start(() => {
          isAnimatingRef.current = false;
        });
      });
    },
    [contentOpacity, slideX],
  );

  // 4. Touch / mouse swipe gestures (disabled in history mode)
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        !isHistoryModeRef.current &&
        !isAnimatingRef.current &&
        Math.abs(g.dx) > 12 &&
        Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
      onPanResponderMove: (_, g) => {
        slideX.setValue(g.dx);
        contentOpacity.setValue(
          1 - Math.min(Math.abs(g.dx) / (SCREEN_WIDTH * 0.8), 0.6),
        );
      },
      onPanResponderRelease: (_, g) => {
        if (g.dx < -65 || g.vx < -0.45) return triggerSlideTransition(1);
        if (g.dx > 65 || g.vx > 0.45) return triggerSlideTransition(-1);

        Animated.parallel([
          Animated.spring(slideX, {
            toValue: 0,
            tension: 75,
            friction: 10,
            useNativeDriver: true,
          }),
          Animated.timing(contentOpacity, {
            toValue: 1,
            duration: 150,
            useNativeDriver: true,
          }),
        ]).start();
      },
      onPanResponderTerminate: () => {
        Animated.parallel([
          Animated.spring(slideX, { toValue: 0, useNativeDriver: true }),
          Animated.timing(contentOpacity, {
            toValue: 1,
            duration: 150,
            useNativeDriver: true,
          }),
        ]).start();
      },
    }),
  ).current;

  const handlePlayOrInstall = async () => {
    if (!currentGame) return;
    addToHistory(currentGame.id);

    if (isHistoryMode) {
      const updated = getHistoryIds();
      setGameIds(updated);
      const nextIdx = updated.indexOf(currentGame.id);
      if (nextIdx >= 0) setCurrentIndex(nextIdx);
    }

    const targetUrl = currentGame.download;
    if (!targetUrl) return;

    // Android: Open Obtainium directly using the URL (pre-fills Add App screen)
    // Android: Open Obtainium directly using the query-parameter deep link
    if (Platform.OS === "android") {
      const deepLink = `obtainium://add?url=${encodeURIComponent(targetUrl)}`;

      try {
        await Linking.openURL(deepLink);
        return;
      } catch {
        // Obtainium not installed — fall through to JSON download/share
      }
    }

    const jsonContent = buildObtainiumJson(currentGame);
    const safeSlug =
      currentGame.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || `game-${currentGame.id}`;
    const fileName = `${safeSlug}-obtainium.json`;

    if (Platform.OS === "web" && typeof window !== "undefined") {
      const blob = new Blob([jsonContent], { type: "application/json" });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
      return;
    }

    const file = new File(Paths.cache, fileName);
    file.write(jsonContent);

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(file.uri, {
        mimeType: "application/json",
        dialogTitle: `Import ${currentGame.name} into Obtainium`,
        UTI: "public.json",
      });
    }
  };

  const bgColor = currentGame?.accentColor ?? FALLBACK_COLORS[0];
  const surface = getSurfaceColors(bgColor);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: bgColor }]}
      {...panResponder.panHandlers}
    >
      {/* TOP BAR: <- back (positioned comfortably below status bar) */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={[
            styles.backButton,
            {
              backgroundColor: surface.circleFill,
              borderColor: surface.circleBorder,
            },
          ]}
          activeOpacity={0.75}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
        >
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.backText}>back</Text>
        </TouchableOpacity>
      </View>

      {/* MAIN GAME DETAILS */}
      {currentGame && (
        <Animated.View
          style={[
            styles.contentWrapper,
            {
              opacity: contentOpacity,
              transform: [{ translateX: slideX }],
            },
          ]}
        >
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
          >
            <Text style={styles.gameTitle}>{currentGame.name}</Text>

            <View
              style={[
                styles.timeBadge,
                {
                  backgroundColor: surface.cardFill,
                  borderColor: surface.cardBorder,
                },
              ]}
            >
              <Text style={styles.timeBadgeText}>
                ⏱ {currentGame.time} min{currentGame.time === 1 ? "" : "s"}
              </Text>
            </View>

            <View
              style={[
                styles.descriptionCard,
                {
                  backgroundColor: surface.cardFill,
                  borderColor: surface.cardBorder,
                },
              ]}
            >
              <Text style={styles.gameDescription}>
                {currentGame.description}
              </Text>
            </View>
          </ScrollView>
        </Animated.View>
      )}

      {/* BOTTOM CONTROLS: aligned horizontally at the same vertical center */}
      <View style={styles.bottomControls}>
        {!isHistoryMode && (
          <TouchableOpacity
            style={styles.arrowColumnButton}
            activeOpacity={0.75}
            onPress={() => triggerSlideTransition(-1)}
          >
            <View
              style={[
                styles.subtleArrowCircle,
                {
                  backgroundColor: surface.circleFill,
                  borderColor: surface.circleBorder,
                },
              ]}
            >
              <Text style={styles.arrowText}>←</Text>
            </View>
            <Text style={styles.arrowSubLabel}>last</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.playInstallButton}
          activeOpacity={0.85}
          onPress={handlePlayOrInstall}
        >
          <Text style={styles.playInstallText}>Play / Install</Text>
        </TouchableOpacity>

        {!isHistoryMode && (
          <TouchableOpacity
            style={styles.arrowColumnButton}
            activeOpacity={0.75}
            onPress={() => triggerSlideTransition(1)}
          >
            <View
              style={[
                styles.subtleArrowCircle,
                {
                  backgroundColor: surface.circleFill,
                  borderColor: surface.circleBorder,
                },
              ]}
            >
              <Text style={styles.arrowText}>→</Text>
            </View>
            <Text style={styles.arrowSubLabel}>next</Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    paddingHorizontal: 24,
    paddingTop: 44,
    marginBottom: 24,
    zIndex: 10,
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  backArrow: {
    fontSize: 20,
    color: "#FFFFFF",
    marginRight: 6,
    fontWeight: "700",
    lineHeight: 22,
  },
  backText: {
    fontSize: 17,
    color: "#F3F5EE",
    fontWeight: "600",
  },
  contentWrapper: {
    flex: 1,
    paddingHorizontal: 24,
  },
  scrollContent: {
    paddingBottom: 24,
  },
  gameTitle: {
    fontSize: 38,
    lineHeight: 44,
    fontWeight: "800",
    color: "#FFFFFF",
    letterSpacing: -0.5,
    marginBottom: 14,
  },
  timeBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1.5,
    marginBottom: 22,
  },
  timeBadgeText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#DCE8C8",
    letterSpacing: 0.3,
  },
  descriptionCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
  },
  gameDescription: {
    fontSize: 18,
    lineHeight: 28,
    fontWeight: "400",
    color: "#F6F8F2",
    letterSpacing: 0.2,
  },
  bottomControls: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28,
    zIndex: 10,
  },
  arrowColumnButton: {
    width: 60,
    alignItems: "center",
    justifyContent: "center",
  },
  subtleArrowCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  arrowText: {
    fontSize: 24,
    color: "#FFFFFF",
    fontWeight: "700",
    lineHeight: 26,
  },
  arrowSubLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#E8EDE0",
    marginTop: 6,
    letterSpacing: 0.4,
  },
  playInstallButton: {
    flex: 1,
    height: 54,
    marginHorizontal: 12,
    backgroundColor: "#ECEFE2",
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
  },
  playInstallText: {
    fontSize: 20,
    fontWeight: "700",
    color: "#11150D",
  },
});