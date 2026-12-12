import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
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

// ============================================================================
// 0. DATABASE SCHEMA TYPES
// Matches your backend endpoints:
//   - Lists: /games/short | /games/mid | /games/long | /games/daily
//   - Item:  /game/{id} -> { name, icon (base64), description, time, download }
// ============================================================================
export type GameCategory = "short" | "mid" | "long" | "daily";

export interface GameRecord {
  id: string;
  name: string;        // /game/{id}/name -> string
  icon: string | null; // /game/{id}/icon -> base64 encoded img (raw base64 or data URI)
  description: string; // /game/{id}/description -> string
  time: number;        // /game/{id}/time -> number (minutes)
  download: string;    // /game/{id}/download -> string (link)
  fallbackAccentColor: string; // Used when icon is null or CORS blocks pixel reading
}

export interface GamesByCategory {
  short: string[]; // /games/short -> array of game IDs
  mid: string[];   // /games/mid   -> array of game IDs
  long: string[];  // /games/long  -> array of game IDs
  daily: string[]; // /games/daily -> array of game IDs
}

// ============================================================================
// 1. MOCK DATABASE DATA (Structured like your future backend)
// MODIFY HERE: Replace these mock tables with fetch() calls to:
//   - GET /games/{category}
//   - GET /game/{id}
// ============================================================================
const MOCK_GAME_CATEGORIES: GamesByCategory = {
  short: ["shadow-arena", "puzzle-box"],
  mid: ["krillion", "neon-runner", "speed-rally"],
  long: ["pixel-quest", "space-miner", "castle-defense"],
  daily: ["krillion", "pixel-quest", "shadow-arena", "neon-runner"],
};

// Tiny valid 1x1 crimson PNG base64 sample for Krillion (replace with real base64 string from DB)
const SAMPLE_KRILLION_BASE64 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const MOCK_GAMES_BY_ID: Record<string, GameRecord> = {
  krillion: {
    id: "krillion",
    name: "Krillion",
    icon: null, // Set to a base64 string (with or without "data:image/...;base64,") when DB is connected
    description:
      "Play as the Krillion shrimp! Navigate vibrant ocean currents, dodge deep-sea predators, and collect bioluminescent plankton in this fast-paced underwater adventure.",
    time: 5,
    download: "https://krillion.io",
    fallbackAccentColor: "#2B1218",
  },
  "pixel-quest": {
    id: "pixel-quest",
    name: "Pixel Quest",
    icon: null,
    description:
      "Explore retro dungeons, collect ancient relics, and defeat pixel bosses in bite-sized runs.",
    time: 10,
    download: "https://krillion.io",
    fallbackAccentColor: "#1C1826",
  },
  "shadow-arena": {
    id: "shadow-arena",
    name: "Shadow Arena",
    icon: null,
    description:
      "Fast-paced tactical duels in the dark. Outsmart your opponent in under three minutes.",
    time: 3,
    download: "https://krillion.io",
    fallbackAccentColor: "#181C1E",
  },
  "neon-runner": {
    id: "neon-runner",
    name: "Neon Runner",
    icon: null,
    description:
      "Endless rooftop parkour across a glowing cyberpunk skyline with one-tap controls.",
    time: 5,
    download: "https://krillion.io",
    fallbackAccentColor: "#131F24",
  },
  "space-miner": {
    id: "space-miner",
    name: "Space Miner",
    icon: null,
    description:
      "Drill deep into asteroids, upgrade your laser rig, and haul rare minerals back to base.",
    time: 10,
    download: "https://krillion.io",
    fallbackAccentColor: "#151922",
  },
  "castle-defense": {
    id: "castle-defense",
    name: "Castle Defense",
    icon: null,
    description:
      "Build archers and catapults to hold the gates against waves of incoming raiders.",
    time: 10,
    download: "https://krillion.io",
    fallbackAccentColor: "#1F1A17",
  },
  "puzzle-box": {
    id: "puzzle-box",
    name: "Puzzle Box",
    icon: null,
    description:
      "Rotate gears, unlock hidden latches, and solve mechanical brainteasers.",
    time: 3,
    download: "https://krillion.io",
    fallbackAccentColor: "#171E1B",
  },
  "speed-rally": {
    id: "speed-rally",
    name: "Speed Rally",
    icon: null,
    description:
      "Off-road dirt tracks with tight hairpins and dynamic weather challenges.",
    time: 5,
    download: "https://krillion.io",
    fallbackAccentColor: "#211916",
  },
};

// ============================================================================
// BASE64 IMAGE NORMALIZER & DOMINANT COLOR EXTRACTOR
// ============================================================================
function normalizeBase64Uri(icon: string | null): string | null {
  if (!icon) return null;
  if (icon.startsWith("data:image/") || icon.startsWith("http")) {
    return icon;
  }
  // Automatically prefixes raw base64 strings from your database
  return `data:image/png;base64,${icon}`;
}

function extractDominantColorWeb(
  uri: string,
  fallbackColor: string,
): Promise<string> {
  return new Promise((resolve) => {
    if (Platform.OS !== "web" || typeof document === "undefined") {
      resolve(fallbackColor);
      return;
    }

    const img = new window.Image();
    img.crossOrigin = "Anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(fallbackColor);
          return;
        }

        canvas.width = 24;
        canvas.height = 24;
        ctx.drawImage(img, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);

        const colorBuckets: Record<
          string,
          { count: number; r: number; g: number; b: number }
        > = {};
        let topBucket = { count: 0, r: 43, g: 18, b: 24 };

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];

          if (a < 128) continue;
          if (r > 235 && g > 235 && b > 235) continue;
          if (r < 15 && g < 15 && b < 15) continue;

          const key = `${Math.round(r / 32) * 32}-${Math.round(g / 32) * 32}-${Math.round(b / 32) * 32
            }`;
          if (!colorBuckets[key]) {
            colorBuckets[key] = { count: 0, r: 0, g: 0, b: 0 };
          }
          colorBuckets[key].count += 1;
          colorBuckets[key].r += r;
          colorBuckets[key].g += g;
          colorBuckets[key].b += b;

          if (colorBuckets[key].count > topBucket.count) {
            topBucket = colorBuckets[key];
          }
        }

        if (topBucket.count === 0) {
          resolve(fallbackColor);
          return;
        }

        const avgR = Math.round((topBucket.r / topBucket.count) * 0.65);
        const avgG = Math.round((topBucket.g / topBucket.count) * 0.65);
        const avgB = Math.round((topBucket.b / topBucket.count) * 0.65);

        resolve(`rgb(${avgR}, ${avgG}, ${avgB})`);
      } catch {
        resolve(fallbackColor);
      }
    };
    img.onerror = () => resolve(fallbackColor);
    img.src = uri;
  });
}

function getSubtleCircleColors(baseColor: string): {
  fill: string;
  border: string;
} {
  let r = 43;
  let g = 18;
  let b = 24;

  const hexMatch = baseColor.match(/^#([0-9a-f]{6})$/i);
  const rgbMatch = baseColor.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i);

  if (hexMatch) {
    const intVal = parseInt(hexMatch[1], 16);
    r = (intVal >> 16) & 255;
    g = (intVal >> 8) & 255;
    b = intVal & 255;
  } else if (rgbMatch) {
    r = parseInt(rgbMatch[1], 10);
    g = parseInt(rgbMatch[2], 10);
    b = parseInt(rgbMatch[3], 10);
  }

  return {
    fill: `rgb(${Math.min(255, r + 9)}, ${Math.min(255, g + 9)}, ${Math.min(255, b + 9)})`,
    border: `rgb(${Math.min(255, r + 18)}, ${Math.min(255, g + 18)}, ${Math.min(255, b + 18)})`,
  };
}

// ============================================================================
// CUSTOM KRILLION SHRIMP ARTWORK FALLBACK
// ============================================================================
const KrillionShrimpPlaceholder = () => (
  <View style={styles.krillionArtStage}>
    <View style={styles.krillionGlowRing} />
    <Text style={styles.krillionEmoji}>🦐</Text>
    <Text style={styles.krillionBadgeText}>KRILLION</Text>
  </View>
);

// ============================================================================
// HIGH-RESOLUTION SIDE + INVERTED BOTTOM-UP CURVED FADE OVERLAY
// ============================================================================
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
        {Array.from({ length: HORIZONTAL_STEPS }).map((_, index) => {
          const progress = index / (HORIZONTAL_STEPS - 1);
          const opacity = Math.pow(1 - progress, 2.3);

          return (
            <View
              key={`h-${index}`}
              style={{
                flex: 1,
                height: "100%",
                backgroundColor: color,
                opacity,
              }}
            />
          );
        })}
      </View>

      <View style={styles.nativeBottomCurveWrapper}>
        {Array.from({ length: BOTTOM_CURVE_STEPS }).map((_, index) => {
          const progress = index / (BOTTOM_CURVE_STEPS - 1);
          const opacity = Math.pow(progress, 1.45);
          const dynamicWidth = `${Math.round(35 + progress * 65)}%`;

          return (
            <View
              key={`b-${index}`}
              style={{
                flex: 1,
                width: dynamicWidth as any,
                alignSelf: "flex-start",
                backgroundColor: color,
                opacity,
                borderTopRightRadius: 140,
              }}
            />
          );
        })}
      </View>
    </>
  );
};

// Matches the 411dp Nothing Phone (3a) frame width in _layout.tsx
const SCREEN_WIDTH = 411;

// Legacy ID bridge so existing index.tsx params ("gotd-1", "hist-2", etc.) still resolve
const LEGACY_ID_MAP: Record<string, string> = {
  "gotd-1": "krillion",
  "gotd-2": "pixel-quest",
  "gotd-3": "shadow-arena",
  "gotd-4": "neon-runner",
  "hist-1": "space-miner",
  "hist-2": "castle-defense",
  "hist-3": "puzzle-box",
  "hist-4": "speed-rally",
};

export default function Explore() {
  const router = useRouter();
  const { gameId, category } = useLocalSearchParams<{
    gameId?: string;
    category?: GameCategory;
  }>();

  const [gamesList, setGamesList] = useState<GameRecord[]>(
    Object.values(MOCK_GAMES_BY_ID),
  );
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [imageLoadFailed, setImageLoadFailed] = useState<boolean>(false);
  const [dominantColor, setDominantColor] = useState<string>(
    MOCK_GAMES_BY_ID.krillion.fallbackAccentColor,
  );

  // Animated values driving the horizontal slide + fade transition
  const slideX = useRef(new Animated.Value(0)).current;
  const contentOpacity = useRef(new Animated.Value(1)).current;
  const isAnimatingRef = useRef<boolean>(false);
  const gamesLengthRef = useRef<number>(gamesList.length);
  gamesLengthRef.current = gamesList.length;

  // ============================================================================
  // 2. DATA LOADER (/games/{category} -> /game/{id})
  // MODIFY HERE: Swap the mock lookup with real fetch() requests to your API
  // ============================================================================
  useEffect(() => {
    let isMounted = true;

    async function loadGamesFromDatabase() {
      // 1. Resolve list of game IDs from /games/{category} (or all unique IDs)
      const targetIds: string[] =
        category && MOCK_GAME_CATEGORIES[category]
          ? MOCK_GAME_CATEGORIES[category]
          : Object.keys(MOCK_GAMES_BY_ID);

      // 2. Resolve each /game/{id} record
      // TODO: Replace with:
      // const records = await Promise.all(
      //   targetIds.map((id) => fetch(`${BASE_URL}/game/${id}`).then((r) => r.json()))
      // );
      const records: GameRecord[] = targetIds
        .map((id) => MOCK_GAMES_BY_ID[id])
        .filter((item): item is GameRecord => Boolean(item));

      if (!isMounted || records.length === 0) return;

      setGamesList(records);

      if (gameId) {
        const normalizedId = LEGACY_ID_MAP[gameId] || gameId;
        const idx = records.findIndex((g) => g.id === normalizedId);
        setCurrentIndex(idx >= 0 ? idx : 0);
      } else {
        setCurrentIndex(0);
      }
    }

    loadGamesFromDatabase();
    return () => {
      isMounted = false;
    };
  }, [category, gameId]);

  const currentGame = gamesList[currentIndex] || MOCK_GAMES_BY_ID.krillion;
  const resolvedIconUri = normalizeBase64Uri(currentGame.icon);
  const circleColors = getSubtleCircleColors(dominantColor);

  useEffect(() => {
    setImageLoadFailed(false);
    setDominantColor(currentGame.fallbackAccentColor);

    if (resolvedIconUri) {
      extractDominantColorWeb(
        resolvedIconUri,
        currentGame.fallbackAccentColor,
      ).then((extracted) => {
        setDominantColor(extracted);
      });
    }
  }, [currentGame, resolvedIconUri]);

  // ============================================================================
  // 3. ANIMATED SWIPE TRANSITION (Shared by touch gestures & arrow buttons)
  // ============================================================================
  const triggerSlideTransition = (direction: "next" | "prev") => {
    const total = gamesLengthRef.current;
    if (isAnimatingRef.current || total <= 1) return;
    isAnimatingRef.current = true;

    const exitTargetX =
      direction === "next" ? -SCREEN_WIDTH * 0.65 : SCREEN_WIDTH * 0.65;
    const enterStartX =
      direction === "next" ? SCREEN_WIDTH * 0.65 : -SCREEN_WIDTH * 0.65;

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
      setCurrentIndex((prev) =>
        direction === "next"
          ? (prev + 1) % total
          : prev === 0
            ? total - 1
            : prev - 1,
      );

      slideX.setValue(enterStartX);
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
  };

  // ============================================================================
  // 4. TOUCH / MOUSE PAN RESPONDER
  // ============================================================================
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gestureState) => {
        return (
          !isAnimatingRef.current &&
          Math.abs(gestureState.dx) > 12 &&
          Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.2
        );
      },
      onPanResponderMove: (_, gestureState) => {
        slideX.setValue(gestureState.dx);
        const dragProgress = Math.min(
          Math.abs(gestureState.dx) / (SCREEN_WIDTH * 0.8),
          0.6,
        );
        contentOpacity.setValue(1 - dragProgress);
      },
      onPanResponderRelease: (_, gestureState) => {
        const swipeThreshold = 65;
        const velocityThreshold = 0.45;

        if (
          gestureState.dx < -swipeThreshold ||
          gestureState.vx < -velocityThreshold
        ) {
          triggerSlideTransition("next");
        } else if (
          gestureState.dx > swipeThreshold ||
          gestureState.vx > velocityThreshold
        ) {
          triggerSlideTransition("prev");
        } else {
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
        }
      },
      onPanResponderTerminate: () => {
        Animated.parallel([
          Animated.spring(slideX, {
            toValue: 0,
            useNativeDriver: true,
          }),
          Animated.timing(contentOpacity, {
            toValue: 1,
            duration: 150,
            useNativeDriver: true,
          }),
        ]).start();
      },
    }),
  ).current;

  // ============================================================================
  // 5. NAVIGATION & ACTION HANDLERS
  // ============================================================================
  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
  };

  const handlePrevGame = () => {
    triggerSlideTransition("prev");
  };

  const handleNextGame = () => {
    triggerSlideTransition("next");
  };

  const handlePlayOrInstall = async () => {
    const targetUrl = currentGame.download || "https://krillion.io";

    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.open(targetUrl, "_blank", "noopener,noreferrer");
      return;
    }

    const supported = await Linking.canOpenURL(targetUrl);
    if (supported) {
      await Linking.openURL(targetUrl);
    }
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: dominantColor }]}
      {...panResponder.panHandlers}
    >
      {/* ====================================================================
          RIGHT-SIDE FULL-HEIGHT BASE64 GAME ICON + INVERTED CURVED FADE
          ==================================================================== */}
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
        ) : currentGame.id === "krillion" ? (
          <KrillionShrimpPlaceholder />
        ) : (
          <View style={styles.placeholderIconBox}>
            <Text style={styles.placeholderIconText}>game icon</Text>
          </View>
        )}

        <HighResCurvedFadeOverlay color={dominantColor} />
      </Animated.View>

      {/* ====================================================================
          TOP BAR: <- back
          ==================================================================== */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.backButton}
          activeOpacity={0.7}
          onPress={handleBack}
        >
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.backText}>back</Text>
        </TouchableOpacity>
      </View>

      {/* ====================================================================
          UPPER-LEFT CONTENT: /game/{id}/name, /time & /description
          ==================================================================== */}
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

      {/* ====================================================================
          BOTTOM CONTROLS: Aligned on the same level as Play / Install
          ==================================================================== */}
      <View style={styles.bottomControls}>
        <TouchableOpacity
          style={styles.arrowColumnButton}
          activeOpacity={0.7}
          onPress={handlePrevGame}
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
          onPress={handleNextGame}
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

// ============================================================================
// 6. STYLES
// ============================================================================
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
  krillionArtStage: {
    width: "100%",
    height: "100%",
    backgroundColor: "#8C2636",
    justifyContent: "center",
    alignItems: "center",
  },
  krillionGlowRing: {
    position: "absolute",
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: "#FF5E6C",
    opacity: 0.25,
  },
  krillionEmoji: {
    fontSize: 132,
    marginBottom: 12,
  },
  krillionBadgeText: {
    color: "#FFD4D9",
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: 4,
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