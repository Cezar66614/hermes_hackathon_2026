import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  Image,
  Linking,
  Platform,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

// ============================================================================
// 0. DATA TYPE DEFINITION
// ============================================================================
interface ExploreGameItem {
  id: string;
  name: string;
  description: string;
  accentColor: string; // Automatically updated from the image's dominant color when imageUrl is loaded
  dbLink: string;
  launchUrl: string; // Opens when Play / Install is pressed
  imageUrl: string | null;
}

// ============================================================================
// 1. MOCK DATABASE DATA
// MODIFY HERE: Replace with data fetched from your future database
// ============================================================================
const ALL_GAMES_CATALOG: ExploreGameItem[] = [
  {
    id: "gotd-1",
    name: "Krillion",
    description:
      "Play as the Krillion shrimp! Navigate vibrant ocean currents, dodge deep-sea predators, and collect bioluminescent plankton in this fast-paced underwater adventure.",
    accentColor: "#2B1218", // Rich deep-crimson shrimp fallback color (auto-updates if imageUrl is set)
    dbLink: "https://api.yourdatabase.com/games/krillion",
    launchUrl: "https://krillion.io",
    // MODIFY HERE: Point to your Krillion shrimp image URL or local asset (e.g., require("../../assets/krillion.png"))
    imageUrl: "https://krillion.io/favicon.ico",
  },
  {
    id: "gotd-2",
    name: "Pixel Quest",
    description:
      "Explore retro dungeons, collect ancient relics, and defeat pixel bosses in bite-sized runs.",
    accentColor: "#1C1826",
    dbLink: "https://api.yourdatabase.com/games/pixel-quest",
    launchUrl: "https://krillion.io",
    imageUrl: null,
  },
  {
    id: "gotd-3",
    name: "Shadow Arena",
    description:
      "Fast-paced tactical duels in the dark. Outsmart your opponent in under three minutes.",
    accentColor: "#181C1E",
    dbLink: "https://api.yourdatabase.com/games/shadow-arena",
    launchUrl: "https://krillion.io",
    imageUrl: null,
  },
  {
    id: "gotd-4",
    name: "Neon Runner",
    description:
      "Endless rooftop parkour across a glowing cyberpunk skyline with one-tap controls.",
    accentColor: "#131F24",
    dbLink: "https://api.yourdatabase.com/games/neon-runner",
    launchUrl: "https://krillion.io",
    imageUrl: null,
  },
  {
    id: "hist-1",
    name: "Space Miner",
    description:
      "Drill deep into asteroids, upgrade your laser rig, and haul rare minerals back to base.",
    accentColor: "#151922",
    dbLink: "https://api.yourdatabase.com/games/space-miner",
    launchUrl: "https://krillion.io",
    imageUrl: null,
  },
  {
    id: "hist-2",
    name: "Castle Defense",
    description:
      "Build archers and catapults to hold the gates against waves of incoming raiders.",
    accentColor: "#1F1A17",
    dbLink: "https://api.yourdatabase.com/games/castle-defense",
    launchUrl: "https://krillion.io",
    imageUrl: null,
  },
  {
    id: "hist-3",
    name: "Puzzle Box",
    description:
      "Rotate gears, unlock hidden latches, and solve mechanical brainteasers.",
    accentColor: "#171E1B",
    dbLink: "https://api.yourdatabase.com/games/puzzle-box",
    launchUrl: "https://krillion.io",
    imageUrl: null,
  },
  {
    id: "hist-4",
    name: "Speed Rally",
    description:
      "Off-road dirt tracks with tight hairpins and dynamic weather challenges.",
    accentColor: "#211916",
    dbLink: "https://api.yourdatabase.com/games/speed-rally",
    launchUrl: "https://krillion.io",
    imageUrl: null,
  },
];

// ============================================================================
// DOMINANT COLOR EXTRACTOR (Zero external packages required)
// Samples pixel data on Web via an offscreen HTML5 Canvas and darkens slightly
// so white title/description text always stays crisp and readable.
// ============================================================================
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

        // Downsample to 24x24 for fast dominant color bucketing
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

          // Skip transparent, near-white, or pure-black background pixels
          if (a < 128) continue;
          if (r > 235 && g > 235 && b > 235) continue;
          if (r < 15 && g < 15 && b < 15) continue;

          // Quantize into 32-step buckets to find the most frequent color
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

        // Average the dominant bucket and apply a 0.65 shade factor for white-text contrast
        const avgR = Math.round((topBucket.r / topBucket.count) * 0.65);
        const avgG = Math.round((topBucket.g / topBucket.count) * 0.65);
        const avgB = Math.round((topBucket.b / topBucket.count) * 0.65);

        resolve(`rgb(${avgR}, ${avgG}, ${avgB})`);
      } catch {
        // Fallback if remote server blocks CORS pixel reading
        resolve(fallbackColor);
      }
    };
    img.onerror = () => resolve(fallbackColor);
    img.src = uri;
  });
}

// ============================================================================
// CUSTOM KRILLION SHRIMP ARTWORK FALLBACK
// Renders if the remote Krillion image URL fails or is offline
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

export default function Explore() {
  const router = useRouter();
  const { gameId } = useLocalSearchParams<{ gameId?: string }>();
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [imageLoadFailed, setImageLoadFailed] = useState<boolean>(false);
  const [dominantColor, setDominantColor] = useState<string>(
    ALL_GAMES_CATALOG[0].accentColor,
  );

  useEffect(() => {
    if (gameId) {
      const idx = ALL_GAMES_CATALOG.findIndex((g) => g.id === gameId);
      if (idx >= 0) setCurrentIndex(idx);
    }
  }, [gameId]);

  const currentGame = ALL_GAMES_CATALOG[currentIndex];

  // Reset image error state and compute dominant color whenever the active game changes
  useEffect(() => {
    setImageLoadFailed(false);
    setDominantColor(currentGame.accentColor);

    if (currentGame.imageUrl) {
      extractDominantColorWeb(
        currentGame.imageUrl,
        currentGame.accentColor,
      ).then((extracted) => {
        setDominantColor(extracted);
      });
    }
  }, [currentGame]);

  // ============================================================================
  // 2. NAVIGATION & ACTION HANDLERS
  // ============================================================================
  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
  };

  const handlePrevGame = () => {
    setCurrentIndex((prev) =>
      prev === 0 ? ALL_GAMES_CATALOG.length - 1 : prev - 1,
    );
  };

  const handleNextGame = () => {
    setCurrentIndex((prev) => (prev + 1) % ALL_GAMES_CATALOG.length);
  };

  const handlePlayOrInstall = async () => {
    const targetUrl = currentGame.launchUrl || "https://krillion.io";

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
    >
      {/* ====================================================================
          RIGHT-SIDE FULL-HEIGHT GAME ICON + INVERTED CURVED FADE
          ==================================================================== */}
      <View style={styles.rightArtWrapper} pointerEvents="none">
        {currentGame.imageUrl && !imageLoadFailed ? (
          <Image
            source={{ uri: currentGame.imageUrl }}
            style={styles.gameIconImage}
            onError={() => setImageLoadFailed(true)}
          />
        ) : currentGame.id === "gotd-1" ? (
          <KrillionShrimpPlaceholder />
        ) : (
          <View style={styles.placeholderIconBox}>
            <Text style={styles.placeholderIconText}>game icon</Text>
          </View>
        )}

        <HighResCurvedFadeOverlay color={dominantColor} />
      </View>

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
          UPPER-LEFT CONTENT: Game name & Game description
          ==================================================================== */}
      <View style={styles.infoBlock}>
        <Text style={styles.gameTitle}>{currentGame.name}</Text>
        <Text style={styles.gameDescription}>{currentGame.description}</Text>
      </View>

      {/* ====================================================================
          BOTTOM CONTROLS: <- [ Play / Install ] ->
          ==================================================================== */}
      <View style={styles.bottomControls}>
        <TouchableOpacity
          style={styles.arrowButton}
          activeOpacity={0.7}
          onPress={handlePrevGame}
        >
          <Text style={styles.arrowText}>←</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.playInstallButton}
          activeOpacity={0.85}
          onPress={handlePlayOrInstall}
        >
          <Text style={styles.playInstallText}>Play / Install</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.arrowButton}
          activeOpacity={0.7}
          onPress={handleNextGame}
        >
          <Text style={styles.arrowText}>→</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

// ============================================================================
// 3. STYLES
// ============================================================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: 24,
  },
  // Right-side Full-Height Icon & Fade Styles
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
  // Krillion Shrimp Artwork Stage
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
  // Top Back Button Styles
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
  // Game Title & Description Styles
  infoBlock: {
    paddingHorizontal: 24,
    maxWidth: "78%",
    zIndex: 10,
  },
  gameTitle: {
    fontSize: 34,
    fontWeight: "800",
    color: "#FFFFFF",
    marginBottom: 14,
  },
  gameDescription: {
    fontSize: 17,
    lineHeight: 24,
    color: "#F3E8EA",
  },
  // Bottom <- [ Play / Install ] -> Controls
  bottomControls: {
    marginTop: "auto",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 28,
    zIndex: 10,
  },
  arrowButton: {
    width: 48,
    height: 54,
    justifyContent: "center",
    alignItems: "center",
  },
  arrowText: {
    fontSize: 30,
    color: "#FFFFFF",
    fontWeight: "600",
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