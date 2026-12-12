import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  Image,
  Linking,
  PanResponder,
  Platform,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { addToHistory } from "../utils/historyStore";

const API_BASE_URL =
  Platform.OS === "web"
    ? "http://localhost:8010/proxy"
    : Platform.OS === "android"
      ? "http://10.0.2.2:3000"
      : "http://127.0.0.1:3000";

const SCREEN_WIDTH = 411;
const FALLBACK_COLORS = ["#2B1218", "#1C1826", "#181C1E", "#131F24", "#151922"];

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
  icon: string | null;
  description: string;
  time: number; // minutes
  download: string;
  fallbackAccentColor: string;
}

const gameCache = new Map<number, GameRecord>();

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
  const cached = gameCache.get(id);
  if (cached) return cached;

  const [nameRes, iconRes, descRes, timeRes, dlRes] = await Promise.all([
    safeGetJson<{ name?: string }>(`${API_BASE_URL}/game/${id}/name`, {}),
    safeGetJson<{ icon?: string | null }>(`${API_BASE_URL}/game/${id}/icon`, {}),
    safeGetJson<{ description?: string | null }>(
      `${API_BASE_URL}/game/${id}/description`,
      {},
    ),
    safeGetJson<{ time?: number | null }>(`${API_BASE_URL}/game/${id}/time`, {}),
    safeGetJson<{ download?: string }>(
      `${API_BASE_URL}/game/${id}/download`,
      {},
    ),
  ]);

  const cleanIcon = iconRes.icon ? iconRes.icon.replace(/\s+/g, "") : null;

  const record: GameRecord = {
    id,
    name: nameRes.name || `Game #${id}`,
    icon: cleanIcon,
    description: descRes.description || "",
    time: Math.max(1, Math.round((timeRes.time ?? 300) / 60)),
    download: dlRes.download || "",
    fallbackAccentColor: FALLBACK_COLORS[id % FALLBACK_COLORS.length],
  };

  gameCache.set(id, record);
  return record;
}

function normalizeBase64Uri(icon: string | null): string | null {
  if (!icon) return null;
  const cleaned = icon.replace(/\s+/g, "");
  if (cleaned.startsWith("data:image/") || cleaned.startsWith("http")) {
    return cleaned;
  }
  return `data:image/png;base64,${cleaned}`;
}

function extractDominantColorWeb(
  uri: string,
  fallbackColor: string,
): Promise<string> {
  return new Promise((resolve) => {
    if (Platform.OS !== "web" || typeof document === "undefined") {
      return resolve(fallbackColor);
    }

    const img = new window.Image();
    img.crossOrigin = "Anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(fallbackColor);

        canvas.width = 24;
        canvas.height = 24;
        ctx.drawImage(img, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);

        const buckets: Record<
          string,
          { count: number; r: number; g: number; b: number }
        > = {};
        let top = { count: 0, r: 43, g: 18, b: 24 };

        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
          if (a < 128) continue;
          if (r > 235 && g > 235 && b > 235) continue;
          if (r < 15 && g < 15 && b < 15) continue;

          const key = `${Math.round(r / 32) * 32}-${Math.round(g / 32) * 32}-${Math.round(b / 32) * 32
            }`;
          buckets[key] ??= { count: 0, r: 0, g: 0, b: 0 };
          buckets[key].count++;
          buckets[key].r += r;
          buckets[key].g += g;
          buckets[key].b += b;

          if (buckets[key].count > top.count) top = buckets[key];
        }

        if (!top.count) return resolve(fallbackColor);
        const avg = (sum: number) => Math.round((sum / top.count) * 0.65);
        resolve(`rgb(${avg(top.r)}, ${avg(top.g)}, ${avg(top.b)})`);
      } catch {
        resolve(fallbackColor);
      }
    };
    img.onerror = () => resolve(fallbackColor);
    img.src = uri;
  });
}

function getSubtleCircleColors(baseColor: string) {
  let [r, g, b] = [43, 18, 24];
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
    fill: `rgb(${Math.min(255, r + 9)}, ${Math.min(255, g + 9)}, ${Math.min(255, b + 9)})`,
    border: `rgb(${Math.min(255, r + 18)}, ${Math.min(255, g + 18)}, ${Math.min(255, b + 18)})`,
  };
}

const HORIZONTAL_STEPS = 64;
const BOTTOM_CURVE_STEPS = 48;

const HighResCurvedFadeOverlay = ({ color }: { color: string }) => {
  if (Platform.OS === "web") {
    return (
      <>
        <View
          style={[
            styles.fullOverlay,
            {
              // @ts-ignore - web-only CSS property
              backgroundImage: `linear-gradient(to right, ${color} 0%, ${color} 6%, transparent 78%)`,
            },
          ]}
        />
        <View
          style={[
            styles.fullOverlay,
            {
              // @ts-ignore - web-only CSS property
              backgroundImage: `radial-gradient(125% 74% at 84% 24%, transparent 0%, transparent 46%, ${color} 84%, ${color} 100%)`,
            },
          ]}
        />
      </>
    );
  }

  return (
    <>
      <View style={styles.nativeFadeRow}>
        {Array.from({ length: HORIZONTAL_STEPS }).map((_, i) => (
          <View
            key={`h-${i}`}
            style={{
              flex: 1,
              height: "100%",
              backgroundColor: color,
              opacity: Math.pow(1 - i / (HORIZONTAL_STEPS - 1), 2.3),
            }}
          />
        ))}
      </View>

      <View style={styles.nativeBottomCurveWrapper}>
        {Array.from({ length: BOTTOM_CURVE_STEPS }).map((_, i) => {
          const progress = i / (BOTTOM_CURVE_STEPS - 1);
          return (
            <View
              key={`b-${i}`}
              style={{
                flex: 1,
                width: `${Math.round(35 + progress * 65)}%` as any,
                alignSelf: "flex-start",
                backgroundColor: color,
                opacity: Math.pow(progress, 1.45),
                borderTopRightRadius: 140,
              }}
            />
          );
        })}
      </View>
    </>
  );
};

export default function Explore() {
  const router = useRouter();
  const { gameId, category } = useLocalSearchParams<{
    gameId?: string;
    category?: string;
  }>();

  const [gameIds, setGameIds] = useState<number[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentGame, setCurrentGame] = useState<GameRecord | null>(null);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [dominantColor, setDominantColor] = useState(FALLBACK_COLORS[0]);

  const slideX = useRef(new Animated.Value(0)).current;
  const contentOpacity = useRef(new Animated.Value(1)).current;
  const isAnimatingRef = useRef(false);
  const totalRef = useRef(0);
  totalRef.current = gameIds.length;

  const wrapIndex = (i: number, total: number) =>
    total > 0 ? ((i % total) + total) % total : 0;

  // 1. Query GET /games/{category} (or aggregate short + mid + long for all games)
  useEffect(() => {
    let active = true;

    const extractIds = (data: { id?: unknown[] }): number[] =>
      Array.isArray(data.id)
        ? data.id.filter(
          (v): v is number =>
            typeof v === "number" && Number.isInteger(v) && v > 0,
        )
        : [];

    const loadIds = async (): Promise<number[]> => {
      if (category && VALID_CATEGORIES.has(category)) {
        const res = await fetch(`${API_BASE_URL}/games/${category}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: { id?: unknown[] } = await res.json();
        return extractIds(data);
      }

      const categories = ["short", "mid", "long"] as const;
      const responses = await Promise.all(
        categories.map((cat) =>
          safeGetJson<{ id?: unknown[] }>(`${API_BASE_URL}/games/${cat}`, {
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

        // Start from tapped gameId if present in this category, otherwise index 0 (beginning of JSON array)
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

  // 2. Query /game/{id}/{name,icon,description,time,download} for current game & prefetch neighbors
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

    if (total > 1) {
      fetchGame(gameIds[wrapIndex(currentIndex + 1, total)]).catch(() => { });
      fetchGame(gameIds[wrapIndex(currentIndex - 1, total)]).catch(() => { });
    }

    return () => {
      active = false;
    };
  }, [gameIds, currentIndex]);

  // 3. Extract dominant color from current game's icon
  const resolvedIconUri = normalizeBase64Uri(currentGame?.icon ?? null);

  useEffect(() => {
    if (!currentGame) return;
    setImageLoadFailed(false);
    setDominantColor(currentGame.fallbackAccentColor);

    if (resolvedIconUri) {
      extractDominantColorWeb(
        resolvedIconUri,
        currentGame.fallbackAccentColor,
      ).then(setDominantColor);
    }
  }, [currentGame, resolvedIconUri]);

  // 4. Circular slide transition (delta: +1 next, -1 prev)
  const triggerSlideTransition = useCallback(
    (delta: 1 | -1) => {
      const total = totalRef.current;
      if (isAnimatingRef.current || total === 0) return;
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

  // 5. Touch / mouse swipe gestures
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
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

    const targetUrl = currentGame.download;
    if (!targetUrl) return;

    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.open(targetUrl, "_blank", "noopener,noreferrer");
      return;
    }

    if (await Linking.canOpenURL(targetUrl)) {
      await Linking.openURL(targetUrl);
    }
  };

  const circleColors = getSubtleCircleColors(dominantColor);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: dominantColor }]}
      {...panResponder.panHandlers}
    >
      {/* RIGHT-SIDE FULL-HEIGHT BASE64 GAME ICON + INVERTED CURVED FADE */}
      <Animated.View
        style={[
          styles.rightArtWrapper,
          {
            opacity: contentOpacity,
            transform: [{ translateX: Animated.multiply(slideX, 0.45) }],
          },
        ]}
        pointerEvents="none"
      >
        {resolvedIconUri && !imageLoadFailed ? (
          <Image
            source={{ uri: resolvedIconUri }}
            style={styles.gameIconImage}
            onError={() => setImageLoadFailed(true)}
          />
        ) : (
          <View style={styles.placeholderIconBox}>
            <Text style={styles.placeholderIconText}>game icon</Text>
          </View>
        )}

        <HighResCurvedFadeOverlay color={dominantColor} />
      </Animated.View>

      {/* TOP BAR: <- back */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.backButton}
          activeOpacity={0.7}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
        >
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.backText}>back</Text>
        </TouchableOpacity>
      </View>

      {/* UPPER-LEFT CONTENT */}
      {currentGame && (
        <Animated.View
          style={[
            styles.infoBlock,
            {
              opacity: contentOpacity,
              transform: [{ translateX: slideX }],
            },
          ]}
        >
          <Text style={styles.gameTitle}>{currentGame.name}</Text>

          <View
            style={[
              styles.timeBadge,
              {
                backgroundColor: circleColors.fill,
                borderColor: circleColors.border,
              },
            ]}
          >
            <Text style={styles.timeBadgeText}>{currentGame.time} mins</Text>
          </View>

          <Text style={styles.gameDescription}>{currentGame.description}</Text>
        </Animated.View>
      )}

      {/* BOTTOM CONTROLS */}
      <View style={styles.bottomControls}>
        <TouchableOpacity
          style={styles.arrowColumnButton}
          activeOpacity={0.7}
          onPress={() => triggerSlideTransition(-1)}
        >
          <View
            style={[
              styles.subtleArrowCircle,
              {
                backgroundColor: circleColors.fill,
                borderColor: circleColors.border,
              },
            ]}
          >
            <Text style={styles.arrowText}>←</Text>
          </View>
          <Text style={styles.arrowSubLabel}>back</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.playInstallButton}
          activeOpacity={0.85}
          onPress={handlePlayOrInstall}
        >
          <Text style={styles.playInstallText}>Play / Install</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.arrowColumnButton}
          activeOpacity={0.7}
          onPress={() => triggerSlideTransition(1)}
        >
          <View
            style={[
              styles.subtleArrowCircle,
              {
                backgroundColor: circleColors.fill,
                borderColor: circleColors.border,
              },
            ]}
          >
            <Text style={styles.arrowText}>→</Text>
          </View>
          <Text style={styles.arrowSubLabel}>next</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: 24,
  },
  rightArtWrapper: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: "84%",
  },
  gameIconImage: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  placeholderIconBox: {
    width: "100%",
    height: "100%",
    backgroundColor: "#4A5260",
    justifyContent: "center",
    alignItems: "center",
  },
  placeholderIconText: {
    color: "#E0E4EC",
    fontSize: 18,
    fontWeight: "600",
    transform: [{ rotate: "-90deg" }],
  },
  fullOverlay: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  },
  nativeFadeRow: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
  },
  nativeBottomCurveWrapper: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: "36%",
    flexDirection: "column",
  },
  topBar: {
    paddingHorizontal: 24,
    marginBottom: 28,
    zIndex: 10,
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    paddingVertical: 6,
  },
  backArrow: {
    fontSize: 24,
    color: "#FFFFFF",
    marginRight: 8,
    fontWeight: "600",
  },
  backText: {
    fontSize: 20,
    color: "#FFFFFF",
    fontWeight: "500",
  },
  infoBlock: {
    paddingHorizontal: 24,
    maxWidth: "78%",
    zIndex: 10,
  },
  gameTitle: {
    fontSize: 34,
    fontWeight: "800",
    color: "#FFFFFF",
    marginBottom: 8,
  },
  timeBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 12,
  },
  timeBadgeText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#E2E6EE",
  },
  gameDescription: {
    fontSize: 17,
    lineHeight: 24,
    color: "#F3E8EA",
  },
  bottomControls: {
    marginTop: "auto",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 28,
    zIndex: 10,
  },
  arrowColumnButton: {
    width: 56,
    alignItems: "center",
    justifyContent: "center",
  },
  subtleArrowCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  arrowText: {
    fontSize: 24,
    color: "#FFFFFF",
    fontWeight: "600",
    lineHeight: 26,
  },
  arrowSubLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#E2E6EE",
    marginTop: 4,
    letterSpacing: 0.4,
  },
  playInstallButton: {
    flex: 1,
    height: 58,
    marginHorizontal: 10,
    backgroundColor: "#F5E6E8",
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
  },
  playInstallText: {
    fontSize: 20,
    fontWeight: "700",
    color: "#1A0A0D",
  },
});