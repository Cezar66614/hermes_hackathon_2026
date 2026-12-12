import { useState } from "react";
import {
  FlatList,
  Image,
  ListRenderItem,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

// ============================================================================
// 0. DATA TYPE DEFINITIONS (Required by TypeScript)
// MODIFY HERE: Add extra fields (like genre, rating, etc.) when connecting your DB
// ============================================================================
type DurationOption = "All games" | "10 mins" | "5 mins" | "3 mins";

interface GameItem {
  id: string;
  name: string;
  duration: Exclude<DurationOption, "All games">; // Used by the bottom Play filter
  dbLink: string;
  imageUrl: string | null;
}

const DURATION_OPTIONS: DurationOption[] = [
  "All games",
  "10 mins",
  "5 mins",
  "3 mins",
];

// ============================================================================
// 1. MOCK DATABASE DATA
// MODIFY HERE: Replace these arrays with data fetched from your future database
// (e.g., Firebase, Supabase, or a REST API using useEffect).
// ============================================================================
const MOCK_GAMES_OF_THE_DAY: GameItem[] = [
  {
    id: "gotd-1",
    name: "Cyber Drift",
    duration: "5 mins",
    // Mock database link / route for when a user taps the card
    dbLink: "https://api.yourdatabase.com/games/cyber-drift",
    // Leave imageUrl as null to show the gray placeholder box, or add an image URL
    imageUrl: null,
  },
  {
    id: "gotd-2",
    name: "Pixel Quest",
    duration: "10 mins",
    dbLink: "https://api.yourdatabase.com/games/pixel-quest",
    imageUrl: null,
  },
  {
    id: "gotd-3",
    name: "Shadow Arena",
    duration: "3 mins",
    dbLink: "https://api.yourdatabase.com/games/shadow-arena",
    imageUrl: null,
  },
  {
    id: "gotd-4",
    name: "Neon Runner",
    duration: "5 mins",
    dbLink: "https://api.yourdatabase.com/games/neon-runner",
    imageUrl: null,
  },
];

const MOCK_HISTORY_GAMES: GameItem[] = [
  {
    id: "hist-1",
    name: "Space Miner",
    duration: "10 mins",
    dbLink: "https://api.yourdatabase.com/games/space-miner",
    imageUrl: null,
  },
  {
    id: "hist-2",
    name: "Castle Defense",
    duration: "10 mins",
    dbLink: "https://api.yourdatabase.com/games/castle-defense",
    imageUrl: null,
  },
  {
    id: "hist-3",
    name: "Puzzle Box",
    duration: "3 mins",
    dbLink: "https://api.yourdatabase.com/games/puzzle-box",
    imageUrl: null,
  },
  {
    id: "hist-4",
    name: "Speed Rally",
    duration: "5 mins",
    dbLink: "https://api.yourdatabase.com/games/speed-rally",
    imageUrl: null,
  },
];

// ============================================================================
// CUSTOM PURE-RN ICONS (Zero external icon libraries required)
// ============================================================================
const MagnifyingGlassIcon = () => (
  <View style={styles.iconContainer}>
    <View style={styles.iconLens} />
    <View style={styles.iconHandle} />
  </View>
);

// Solid block arrow matching your Play button wireframe (points up when closed, down when open)
const BlockArrowIcon = ({ pointDown }: { pointDown: boolean }) => (
  <View
    style={[
      styles.arrowContainer,
      pointDown && { transform: [{ rotate: "180deg" }] },
    ]}
  >
    <View style={styles.arrowHead} />
    <View style={styles.arrowStem} />
  </View>
);

export default function Index() {
  // Search bar state
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Bottom Play drop-up menu states
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [selectedDuration, setSelectedDuration] =
    useState<DurationOption>("All games");

  // ============================================================================
  // 2. DATABASE & NAVIGATION HANDLERS
  // MODIFY HERE: Connect your database fetch or screen navigation logic here.
  // ============================================================================
  const handleCardPress = (game: GameItem) => {
    console.log("Selected Game:", game.name);
    console.log("Duration:", game.duration);
    console.log("Future Database Endpoint:", game.dbLink);

    // TODO: When your database & details page are ready, navigate like this:
    // router.push({ pathname: "/game-details", params: { id: game.id, url: game.dbLink } });
  };

  const handleSelectDuration = (option: DurationOption) => {
    setSelectedDuration(option);
    setIsMenuOpen(false);
    console.log("Selected Play Filter:", option);

    // TODO: If filtering from your database instead of locally, trigger your query here.
  };

  // Filters the mock lists by BOTH search text and the selected Play duration
  const filterGames = (list: GameItem[]): GameItem[] => {
    return list.filter((item) => {
      const matchesSearch =
        !searchQuery.trim() ||
        item.name.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesDuration =
        selectedDuration === "All games" || item.duration === selectedDuration;

      return matchesSearch && matchesDuration;
    });
  };

  // ============================================================================
  // 3. REUSABLE CARD COMPONENT (Bigger dark gray box + Name underneath)
  // ============================================================================
  const renderGameCard: ListRenderItem<GameItem> = ({ item }) => (
    <TouchableOpacity
      style={styles.cardContainer}
      activeOpacity={0.75}
      onPress={() => handleCardPress(item)}
    >
      <View style={styles.gameBox}>
        {/* MODIFY HERE: Once your database provides real cover art URLs, 
            this Image component will automatically render inside the box */}
        {item.imageUrl ? (
          <Image source={{ uri: item.imageUrl }} style={styles.gameImage} />
        ) : null}
      </View>

      {/* Game title underneath the box */}
      <Text style={styles.gameName} numberOfLines={1}>
        {item.name}
      </Text>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.container}>
      {/* ====================================================================
          TOP SEARCH BAR
          ==================================================================== */}
      <View style={styles.searchSection}>
        <MagnifyingGlassIcon />
        <View style={styles.searchInputWrapper}>
          <TextInput
            style={styles.searchInput}
            placeholder="Search"
            placeholderTextColor="#222222"
            value={searchQuery}
            onChangeText={setSearchQuery}
            textAlign="center"
          />
        </View>
      </View>

      {/* ====================================================================
          SECTION 1: GAMES OF THE DAY (Horizontal Play Store-style scroll)
          ==================================================================== */}
      <View style={styles.sectionContainer}>
        <Text style={styles.sectionTitle}>Games of the day</Text>

        <FlatList
          data={filterGames(MOCK_GAMES_OF_THE_DAY)}
          renderItem={renderGameCard}
          keyExtractor={(item) => item.id}
          horizontal={true}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.carouselContent}
          decelerationRate="fast"
          snapToInterval={180} // Card width (162) + gap (18)
        />
      </View>

      {/* ====================================================================
          SECTION 2: HISTORY (Horizontal Play Store-style scroll)
          ==================================================================== */}
      <View style={styles.sectionContainer}>
        <Text style={styles.sectionTitle}>History</Text>

        <FlatList
          data={filterGames(MOCK_HISTORY_GAMES)}
          renderItem={renderGameCard}
          keyExtractor={(item) => item.id}
          horizontal={true}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.carouselContent}
          decelerationRate="fast"
          snapToInterval={180} // Card width (162) + gap (18)
        />
      </View>

      {/* Invisible backdrop so tapping outside closes the menu when open */}
      {isMenuOpen && (
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setIsMenuOpen(false)}
        />
      )}

      {/* ====================================================================
          BOTTOM PLAY BUTTON + UPWARD DROPDOWN MENU
          ==================================================================== */}
      <View style={styles.bottomPlayWrapper}>
        {/* Menu opens ABOVE the Play button */}
        {isMenuOpen && (
          <View style={styles.dropdownMenu}>
            {DURATION_OPTIONS.map((option, index) => {
              const isSelected = selectedDuration === option;
              const isLast = index === DURATION_OPTIONS.length - 1;

              return (
                <TouchableOpacity
                  key={option}
                  style={[
                    styles.dropdownItem,
                    !isLast && styles.dropdownItemBorder,
                    isSelected && styles.dropdownItemSelected,
                  ]}
                  activeOpacity={0.7}
                  onPress={() => handleSelectDuration(option)}
                >
                  <Text
                    style={[
                      styles.dropdownItemText,
                      isSelected && styles.dropdownItemTextSelected,
                    ]}
                  >
                    {option}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Main Rounded Pill "Play" Button */}
        <TouchableOpacity
          style={styles.playButton}
          activeOpacity={0.85}
          onPress={() => setIsMenuOpen((prev) => !prev)}
        >
          <View style={styles.playTextGroup}>
            <Text style={styles.playButtonText}>Play</Text>
            {selectedDuration !== "All games" && (
              <Text style={styles.playSubText}>{selectedDuration}</Text>
            )}
          </View>

          {/* Arrow points UP when closed, flips DOWN when menu is open */}
          <View style={styles.playArrowSlot}>
            <BlockArrowIcon pointDown={isMenuOpen} />
          </View>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

// ============================================================================
// 4. STYLES
// MODIFY HERE: Tweak sizes, colors, spacing, and fonts to match your theme.
// ============================================================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    paddingTop: 26,
  },
  // Custom Magnifying Glass Styles
  iconContainer: {
    width: 32,
    height: 34,
    marginRight: 14,
    position: "relative",
  },
  iconLens: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: "#444444",
    backgroundColor: "#F5F5F5",
    position: "absolute",
    top: 0,
    right: 0,
  },
  iconHandle: {
    width: 4,
    height: 15,
    backgroundColor: "#222222",
    borderRadius: 2,
    position: "absolute",
    bottom: 1,
    left: 6,
    transform: [{ rotate: "38deg" }],
  },
  // Search Bar Styles
  searchSection: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 26,
    marginTop: 30,
    marginBottom: 64,
  },
  searchInputWrapper: {
    flex: 1,
    borderBottomWidth: 1.5,
    borderBottomColor: "#222222",
    paddingBottom: 4,
    marginRight: 16,
  },
  searchInput: {
    fontSize: 16,
    color: "#111111",
    paddingVertical: 2,
  },
  // Section & Carousel Styles
  sectionContainer: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 26,
    fontWeight: "800",
    color: "#000000",
    paddingHorizontal: 26,
    marginBottom: 12,
  },
  carouselContent: {
    paddingLeft: 26,
    paddingRight: 10,
  },
  // Bigger Card Styles
  cardContainer: {
    width: 162, // Increased from 148 so boxes are larger while still peeking the 3rd card
    marginRight: 18,
    alignItems: "center",
  },
  gameBox: {
    width: 162,
    height: 174, // Increased from 158
    backgroundColor: "#545454",
    borderRadius: 16,
    overflow: "hidden",
    marginBottom: 8,
  },
  gameImage: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  gameName: {
    fontSize: 15,
    color: "#111111",
    textAlign: "center",
  },
  // Backdrop & Bottom Play Button + Drop-up Menu Styles
  menuBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  bottomPlayWrapper: {
    marginTop: "auto",
    paddingHorizontal: 24,
    paddingBottom: 24,
    position: "relative",
    zIndex: 20,
  },
  dropdownMenu: {
    position: "absolute",
    bottom: 98, // Anchors directly above the Play button
    left: 24,
    right: 24,
    backgroundColor: "#D8DDE2",
    borderRadius: 22,
    overflow: "hidden",
    elevation: 6,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
  },
  dropdownItem: {
    paddingVertical: 15,
    paddingHorizontal: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  dropdownItemBorder: {
    borderBottomWidth: 1,
    borderBottomColor: "#C2C8CE",
  },
  dropdownItemSelected: {
    backgroundColor: "#B8C0C8",
  },
  dropdownItemText: {
    fontSize: 18,
    fontWeight: "500",
    color: "#111111",
  },
  dropdownItemTextSelected: {
    fontWeight: "700",
  },
  playButton: {
    height: 66,
    backgroundColor: "#C5CBD1", // Matches the light cool-gray pill in your sketch
    borderRadius: 30,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  playTextGroup: {
    alignItems: "center",
  },
  playButtonText: {
    fontSize: 25,
    fontWeight: "500",
    color: "#000000",
  },
  playSubText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#333333",
    marginTop: -2,
  },
  playArrowSlot: {
    position: "absolute",
    right: 26,
  },
  // Solid Block Arrow Styles
  arrowContainer: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  arrowHead: {
    width: 0,
    height: 0,
    borderLeftWidth: 11,
    borderRightWidth: 11,
    borderBottomWidth: 12,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: "#000000",
  },
  arrowStem: {
    width: 10,
    height: 10,
    backgroundColor: "#000000",
  },
});
