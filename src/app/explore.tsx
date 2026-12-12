import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  Image,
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
  accentColor: string; // Solid dark color on the left & bottom curve
  dbLink: string;
  imageUrl: string | null;
}

// ============================================================================
// 1. MOCK DATABASE DATA
// MODIFY HERE: Replace with data fetched from your future database
// ============================================================================
const ALL_GAMES_CATALOG: ExploreGameItem[] = [
  {
    id: "gotd-1",
    name: "Cyber Drift",
    description:
      "High-speed neon street racing. Dodge traffic, drift tight corners, and beat the clock.",
    accentColor: "#141824",
    dbLink: "https://api.yourdatabase.com/games/cyber-drift",
    imageUrl: null,
  },
  {
    id: "gotd-2",
    name: "Pixel Quest",
    description:
      "Explore retro dungeons, collect ancient relics, and defeat pixel bosses in bite-sized runs.",
    accentColor: "#1C1826",
    dbLink: "https://api.yourdatabase.com/games/pixel-quest",
    imageUrl: null,
  },
  {
    id: "gotd-3",
    name: "Shadow Arena",
    description:
      "Fast-paced tactical duels in the dark. Outsmart your opponent in under three minutes.",
    accentColor: "#181C1E",
    dbLink: "https://api.yourdatabase.com/games/shadow-arena",
    imageUrl: null,
  },
  {
    id: "gotd-4",
    name: "Neon Runner",
    description:
      "Endless rooftop parkour across a glowing cyberpunk skyline with one-tap controls.",
    accentColor: "#131F24",
    dbLink: "https://api.yourdatabase.com/games/neon-runner",
    imageUrl: null,
  },
  {
    id: "hist-1",
    name: "Space Miner",
    description:
      "Drill deep into asteroids, upgrade your laser rig, and haul rare minerals back to base.",
    accentColor: "#151922",
    dbLink: "https://api.yourdatabase.com/games/space-miner",
    imageUrl: null,
  },
  {
    id: "hist-2",
    name: "Castle Defense",
    description:
      "Build archers and catapults to hold the gates against waves of incoming raiders.",
    accentColor: "#1F1A17",
    dbLink: "https://api.yourdatabase.com/games/castle-defense",
    imageUrl: null,
  },
  {
    id: "hist-3",
    name: "Puzzle Box",
    description:
      "Rotate gears, unlock hidden latches, and solve mechanical brainteasers.",
    accentColor: "#171E1B",
    dbLink: "https://api.yourdatabase.com/games/puzzle-box",
    imageUrl: null,
  },
  {
    id: "hist-4",
    name: "Speed Rally",
    description:
      "Off-road dirt tracks with tight hairpins and dynamic weather challenges.",
    accentColor: "#211916",
    dbLink: "https://api.yourdatabase.com/games/speed-rally",
    imageUrl: null,
  },
];

// ============================================================================
// HIGH-RESOLUTION SIDE + INVERTED BOTTOM-UP CURVED FADE OVERLAY
// Pulled further to the left so the artwork/icon reveals earlier across the screen
// ============================================================================
const HORIZONTAL_STEPS = 64;
const BOTTOM_CURVE_STEPS = 48;

const HighResCurvedFadeOverlay = ({ color }: { color: string }) => {
  if (Platform.OS === "web") {
    return (
      <>
        {/* 1. Pulled left: solid strip ends earlier (6%) and fades out by 78% */}
        <View
          style={[
            styles.fullOverlay,
            {
              // @ts-ignore - web-only CSS property
              backgroundImage: `linear-gradient(to right, ${color} 0%, ${color} 6%, transparent 78%)`,
            },
          ]}
        />
        {/* 2. Inverted curve pulled left (centered at 84% X) */}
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
      {/* 1. Native horizontal fade pulled left (higher power curve drops opacity earlier) */}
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

      {/* 2. Native inverted curve pulled left */}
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

  useEffect(() => {
    if (gameId) {
      const idx = ALL_GAMES_CATALOG.findIndex((g) => g.id === gameId);
      if (idx >= 0) setCurrentIndex(idx);
    }
  }, [gameId]);

  const currentGame = ALL_GAMES_CATALOG[currentIndex];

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

  const handlePlayOrInstall = () => {
    console.log("Play / Install pressed for:", currentGame.name);
    console.log("Future Database Endpoint:", currentGame.dbLink);

    // TODO: Connect your game launch URL, deep link, or install logic here
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: currentGame.accentColor }]}
    >
      {/* ====================================================================
          RIGHT-SIDE FULL-HEIGHT GAME ICON + INVERTED CURVED FADE (Pulled Left)
          ==================================================================== */}
      <View style={styles.rightArtWrapper} pointerEvents="none">
        {currentGame.imageUrl ? (
          <Image
            source={{ uri: currentGame.imageUrl }}
            style={styles.gameIconImage}
          />
        ) : (
          <View style={styles.placeholderIconBox}>
            <Text style={styles.placeholderIconText}>game icon</Text>
          </View>
        )}

        <HighResCurvedFadeOverlay color={currentGame.accentColor} />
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
  // Right-side Full-Height Icon & Fade Styles (widened from 75% to 84% to pull left)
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
    color: "#E2E6EE",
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
    backgroundColor: "#D8DDE2",
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
  },
  playInstallText: {
    fontSize: 20,
    fontWeight: "700",
    color: "#111111",
  },
});