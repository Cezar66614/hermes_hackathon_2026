import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  Image,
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
  accentColor: string; // Solid color on the left that fades into the game icon on the right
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

export default function Explore() {
  const router = useRouter();
  const { gameId } = useLocalSearchParams<{ gameId?: string }>();
  const [currentIndex, setCurrentIndex] = useState<number>(0);

  // Jump to the specific game if opened by tapping a card on index.tsx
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
      prev === 0 ? ALL_GAMES_CATALOG.length - 1 : prev - 1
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
      style={[
        styles.container,
        { backgroundColor: currentGame.accentColor },
      ]}
    >
      {/* ====================================================================
          BACKGROUND RIGHT-SIDE GAME ICON + SOLID-COLOR-TO-ICON FADE
          ==================================================================== */}
      <View style={styles.rightArtWrapper} pointerEvents="none">
        {currentGame.imageUrl ? (
          <Image
            source={{ uri: currentGame.imageUrl }}
            style={styles.gameIconImage}
          />
        ) : (
          /* Placeholder box for the game icon on the right edge */
          <View style={styles.placeholderIconBox}>
            <Text style={styles.placeholderIconText}>game icon</Text>
          </View>
        )}

        {/* Stepped horizontal opacity bands creating a smooth solid color -> icon fade */}
        <View
          style={[
            styles.fadeBand,
            {
              left: "0%",
              width: "24%",
              backgroundColor: currentGame.accentColor,
              opacity: 1,
            },
          ]}
        />
        <View
          style={[
            styles.fadeBand,
            {
              left: "24%",
              width: "16%",
              backgroundColor: currentGame.accentColor,
              opacity: 0.85,
            },
          ]}
        />
        <View
          style={[
            styles.fadeBand,
            {
              left: "40%",
              width: "16%",
              backgroundColor: currentGame.accentColor,
              opacity: 0.6,
            },
          ]}
        />
        <View
          style={[
            styles.fadeBand,
            {
              left: "56%",
              width: "16%",
              backgroundColor: currentGame.accentColor,
              opacity: 0.32,
            },
          ]}
        />
        <View
          style={[
            styles.fadeBand,
            {
              left: "72%",
              width: "28%",
              backgroundColor: currentGame.accentColor,
              opacity: 0.1,
            },
          ]}
        />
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
  // Right-side Icon & Fade Styles
  rightArtWrapper: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: "68%",
    justifyContent: "center",
    alignItems: "flex-end",
  },
  gameIconImage: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  placeholderIconBox: {
    width: "88%",
    height: "62%",
    backgroundColor: "#4A5260",
    borderTopLeftRadius: 28,
    borderBottomLeftRadius: 28,
    justifyContent: "center",
    alignItems: "center",
  },
  placeholderIconText: {
    color: "#E0E4EC",
    fontSize: 18,
    fontWeight: "600",
    transform: [{ rotate: "-90deg" }],
  },
  fadeBand: {
    position: "absolute",
    top: 0,
    bottom: 0,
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