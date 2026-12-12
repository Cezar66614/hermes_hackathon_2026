import { useRouter } from "expo-router";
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
// 0. DATA TYPE DEFINITIONS
// ============================================================================
type DurationOption = "All games" | "10 mins" | "5 mins" | "3 mins";
type MenuOption = DurationOption | "Home";

interface GameItem {
  id: string;
  name: string;
  duration: Exclude<DurationOption, "All games">;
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
// MODIFY HERE: Replace with your database fetch
// ============================================================================
const MOCK_GAMES_OF_THE_DAY: GameItem[] = [
  {
    id: "gotd-1",
    name: "Cyber Drift",
    duration: "5 mins",
    dbLink: "https://api.yourdatabase.com/games/cyber-drift",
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

// Combined catalog used when browsing in the filtered vertical scroll mode
const ALL_GAMES: GameItem[] = [...MOCK_GAMES_OF_THE_DAY, ...MOCK_HISTORY_GAMES];

const MagnifyingGlassIcon = () => (
  <View style={styles.iconContainer}>
    <View style={styles.iconLens} />
    <View style={styles.iconHandle} />
  </View>
);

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
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [selectedDuration, setSelectedDuration] =
    useState<DurationOption>("All games");

  // Tracks whether the user has picked an option from the Play menu
  const [isFilteredView, setIsFilteredView] = useState<boolean>(false);

  // Adds the "Home" option to the menu once the user enters filtered view
  const activeMenuOptions: MenuOption[] = isFilteredView
    ? [...DURATION_OPTIONS, "Home"]
    : DURATION_OPTIONS;

  // ============================================================================
  // 2. NAVIGATION & FILTER HANDLERS
  // ============================================================================
  const handleCardPress = (game: GameItem) => {
    router.push({
      pathname: "/explore",
      params: { gameId: game.id },
    });
  };

  // Handles menu selection: "Home" resets back to the initial screen,
  // while duration options filter the vertical grid.
  const handleSelectOption = (option: MenuOption) => {
    if (option === "Home") {
      setIsFilteredView(false);
      setSelectedDuration("All games");
      setIsMenuOpen(false);
      return;
    }

    setSelectedDuration(option);
    setIsFilteredView(true);
    setIsMenuOpen(false);
  };

  const filterGames = (list: GameItem[]): GameItem[] => {
    return list.filter((item) => {
      const matchesSearch =
        !searchQuery.trim() ||
        item.name.toLowerCase().includes(searchQuery.toLowerCase());

      // Only apply duration filter once a menu option has been selected
      const matchesDuration =
        !isFilteredView ||
        selectedDuration === "All games" ||
        item.duration === selectedDuration;

      return matchesSearch && matchesDuration;
    });
  };

  const renderGameCard: ListRenderItem<GameItem> = ({ item }) => (
    <TouchableOpacity
      style={isFilteredView ? styles.gridCardContainer : styles.cardContainer}
      activeOpacity={0.75}
      onPress={() => handleCardPress(item)}
    >
      <View style={styles.gameBox}>
        {item.imageUrl ? (
          <Image source={{ uri: item.imageUrl }} style={styles.gameImage} />
        ) : null}
      </View>
      <Text style={styles.gameName} numberOfLines={1}>
        {item.name}
      </Text>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.container}>
      {/* TOP SEARCH BAR */}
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

      {/* SECTION 1: GAMES OF THE DAY (or Selected Filter in Vertical Grid Mode) */}
      <View
        style={[
          styles.sectionContainer,
          isFilteredView && styles.filteredSectionContainer,
        ]}
      >
        <Text style={styles.sectionTitle}>
          {isFilteredView ? selectedDuration : "Games of the day"}
        </Text>

        {isFilteredView ? (
          // Vertical scroll-down grid showing all games matching the selected filter
          <FlatList
            key="vertical-grid"
            data={filterGames(ALL_GAMES)}
            renderItem={renderGameCard}
            keyExtractor={(item) => item.id}
            numColumns={2}
            showsVerticalScrollIndicator={false}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.gridContent}
          />
        ) : (
          // Default horizontal Play Store-style carousel
          <FlatList
            key="horizontal-carousel"
            data={filterGames(MOCK_GAMES_OF_THE_DAY)}
            renderItem={renderGameCard}
            keyExtractor={(item) => item.id}
            horizontal={true}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.carouselContent}
            decelerationRate="fast"
            snapToInterval={180}
          />
        )}
      </View>

      {/* SECTION 2: HISTORY (Hidden once a filter option is selected) */}
      {!isFilteredView && (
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
            snapToInterval={180}
          />
        </View>
      )}

      {isMenuOpen && (
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setIsMenuOpen(false)}
        />
      )}

      {/* BOTTOM PLAY BUTTON + UPWARD DROPDOWN MENU */}
      <View style={styles.bottomPlayWrapper}>
        {isMenuOpen && (
          <View style={styles.dropdownMenu}>
            {activeMenuOptions.map((option, index) => {
              const isSelected =
                isFilteredView &&
                option !== "Home" &&
                selectedDuration === option;
              const isHomeOption = option === "Home";
              const isLast = index === activeMenuOptions.length - 1;

              return (
                <TouchableOpacity
                  key={option}
                  style={[
                    styles.dropdownItem,
                    !isLast && styles.dropdownItemBorder,
                    isSelected && styles.dropdownItemSelected,
                    isHomeOption && styles.dropdownItemHome,
                  ]}
                  activeOpacity={0.7}
                  onPress={() => handleSelectOption(option)}
                >
                  <Text
                    style={[
                      styles.dropdownItemText,
                      isSelected && styles.dropdownItemTextSelected,
                      isHomeOption && styles.dropdownItemHomeText,
                    ]}
                  >
                    {option}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        <TouchableOpacity
          style={styles.playButton}
          activeOpacity={0.85}
          onPress={() => setIsMenuOpen((prev) => !prev)}
        >
          <View style={styles.playTextGroup}>
            <Text style={styles.playButtonText}>Play</Text>
            {isFilteredView && (
              <Text style={styles.playSubText}>{selectedDuration}</Text>
            )}
          </View>

          <View style={styles.playArrowSlot}>
            <BlockArrowIcon pointDown={isMenuOpen} />
          </View>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    paddingTop: 26,
  },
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
  searchSection: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 26,
    marginTop: 24,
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
  sectionContainer: {
    marginBottom: 24,
  },
  filteredSectionContainer: {
    flex: 1,
    marginBottom: 0,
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
  // Vertical 2-column grid layout styles (used when a filter option is active)
  gridContent: {
    paddingHorizontal: 26,
    paddingBottom: 110, // Keeps bottom row clear of the Play button
  },
  gridRow: {
    justifyContent: "space-between",
    marginBottom: 18,
  },
  gridCardContainer: {
    width: 162,
    alignItems: "center",
  },
  // Horizontal card layout styles
  cardContainer: {
    width: 162,
    marginRight: 18,
    alignItems: "center",
  },
  gameBox: {
    width: 162,
    height: 174,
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
    bottom: 98,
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
  dropdownItemHome: {
    backgroundColor: "#C8CFD6",
  },
  dropdownItemText: {
    fontSize: 18,
    fontWeight: "500",
    color: "#111111",
  },
  dropdownItemTextSelected: {
    fontWeight: "700",
  },
  dropdownItemHomeText: {
    fontWeight: "700",
  },
  playButton: {
    height: 66,
    backgroundColor: "#C5CBD1",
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
