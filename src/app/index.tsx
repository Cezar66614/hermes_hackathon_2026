import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  FlatList,
  Image,
  ListRenderItem,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

// ============================================================================
// 0. DATA TYPE DEFINITIONS & THEME PALETTES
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

interface LoopedGameItem extends GameItem {
  _loopKey: string;
}

const DURATION_OPTIONS: DurationOption[] = [
  "All games",
  "10 mins",
  "5 mins",
  "3 mins",
];

const SETTINGS_DRAWER_WIDTH = 280;
const CARD_WIDTH = 162;
const CARD_GAP = 18;
const SNAP_INTERVAL = CARD_WIDTH + CARD_GAP; // 180px per card step

// Theme colors controlled by the Dark Mode switch in the Settings drawer
const LIGHT_THEME = {
  background: "#FFFFFF",
  textPrimary: "#111111",
  textHeading: "#000000",
  textMuted: "#666666",
  border: "#222222",
  icon: "#222222",
  cardPlaceholder: "#545454",
  playButtonBg: "#C5CBD1",
  playButtonText: "#000000",
  dropdownBg: "#D8DDE2",
  dropdownBorder: "#C2C8CE",
  dropdownSelected: "#B8C0C8",
  dropdownHome: "#C8CFD6",
  drawerBg: "#FFFFFF",
  drawerDivider: "#E5E7EB",
  drawerRowDivider: "#F1F3F5",
  closeBtnBg: "#F1F3F5",
};

const DARK_THEME = {
  background: "#121212",
  textPrimary: "#F5F5F5",
  textHeading: "#FFFFFF",
  textMuted: "#A0A6AD",
  border: "#E5E7EB",
  icon: "#F5F5F5",
  cardPlaceholder: "#2C2E33",
  playButtonBg: "#2E3238",
  playButtonText: "#FFFFFF",
  dropdownBg: "#25282E",
  dropdownBorder: "#363A42",
  dropdownSelected: "#3B404A",
  dropdownHome: "#323741",
  drawerBg: "#1A1C20",
  drawerDivider: "#2E3238",
  drawerRowDivider: "#25282E",
  closeBtnBg: "#2A2D34",
};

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

// ============================================================================
// INFINITE ROUND-ROBIN CAROUSEL COMPONENT (Used for Games of the day)
// Uses real-time onScroll wrapping so it loops endlessly on Web, iOS, & Android.
// ============================================================================
interface InfiniteCarouselProps {
  data: GameItem[];
  renderCard: (item: GameItem) => React.ReactElement;
}

const InfiniteCarousel = ({ data, renderCard }: InfiniteCarouselProps) => {
  const listRef = useRef<FlatList<LoopedGameItem>>(null);
  const isJumpingRef = useRef<boolean>(false);
  const shouldLoop = data.length > 1;
  const singleSetWidth = data.length * SNAP_INTERVAL;

  const loopedData: LoopedGameItem[] = useMemo(() => {
    if (!shouldLoop) {
      return data.map((item) => ({ ...item, _loopKey: `${item.id}-single` }));
    }
    return [0, 1, 2].flatMap((copyIndex) =>
      data.map((item) => ({
        ...item,
        _loopKey: `${item.id}-copy-${copyIndex}`,
      })),
    );
  }, [data, shouldLoop]);

  // Start centered on the middle copy whenever the dataset changes
  useEffect(() => {
    if (shouldLoop && listRef.current) {
      const timer = setTimeout(() => {
        listRef.current?.scrollToOffset({
          offset: singleSetWidth,
          animated: false,
        });
      }, 16);
      return () => clearTimeout(timer);
    }
  }, [shouldLoop, singleSetWidth]);

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!shouldLoop || singleSetWidth === 0 || isJumpingRef.current) return;

    const offsetX = e.nativeEvent.contentOffset.x;

    // Scrolled into the left buffer copy -> jump forward 1 full set
    if (offsetX < singleSetWidth * 0.5) {
      isJumpingRef.current = true;
      listRef.current?.scrollToOffset({
        offset: offsetX + singleSetWidth,
        animated: false,
      });
      requestAnimationFrame(() => {
        isJumpingRef.current = false;
      });
    }
    // Scrolled into the right buffer copy -> jump backward 1 full set
    else if (offsetX >= singleSetWidth * 1.5) {
      isJumpingRef.current = true;
      listRef.current?.scrollToOffset({
        offset: offsetX - singleSetWidth,
        animated: false,
      });
      requestAnimationFrame(() => {
        isJumpingRef.current = false;
      });
    }
  };

  return (
    <FlatList
      ref={listRef}
      key={shouldLoop ? `loop-${data.length}` : `single-${data.length}`}
      data={loopedData}
      renderItem={({ item }) => renderCard(item)}
      keyExtractor={(item) => item._loopKey}
      horizontal={true}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.carouselContent}
      decelerationRate="fast"
      snapToInterval={SNAP_INTERVAL}
      onScroll={handleScroll}
      scrollEventThrottle={16}
    />
  );
};

// ============================================================================
// THEME-AWARE PURE-RN ICONS (Automatically adapt to Light / Dark theme)
// ============================================================================
const GoogleSearchIcon = ({ color }: { color: string }) => (
  <View style={styles.searchIconContainer}>
    <View style={[styles.searchIconLens, { borderColor: color }]} />
    <View style={[styles.searchIconHandle, { backgroundColor: color }]} />
  </View>
);

const GearIcon = ({
  color,
  holeColor,
}: {
  color: string;
  holeColor: string;
}) => (
  <View style={styles.gearContainer}>
    <View style={[styles.gearToothBar, { backgroundColor: color }]} />
    <View
      style={[
        styles.gearToothBar,
        { backgroundColor: color, transform: [{ rotate: "45deg" }] },
      ]}
    />
    <View
      style={[
        styles.gearToothBar,
        { backgroundColor: color, transform: [{ rotate: "90deg" }] },
      ]}
    />
    <View
      style={[
        styles.gearToothBar,
        { backgroundColor: color, transform: [{ rotate: "135deg" }] },
      ]}
    />
    <View style={[styles.gearOuterBody, { backgroundColor: color }]} />
    <View style={[styles.gearInnerHole, { backgroundColor: holeColor }]} />
  </View>
);

const BlockArrowIcon = ({
  pointDown,
  color,
}: {
  pointDown: boolean;
  color: string;
}) => (
  <View
    style={[
      styles.arrowContainer,
      pointDown && { transform: [{ rotate: "180deg" }] },
    ]}
  >
    <View style={[styles.arrowHead, { borderBottomColor: color }]} />
    <View style={[styles.arrowStem, { backgroundColor: color }]} />
  </View>
);

export default function Index() {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [selectedDuration, setSelectedDuration] =
    useState<DurationOption>("All games");
  const [isFilteredView, setIsFilteredView] = useState<boolean>(false);

  // ============================================================================
  // SETTINGS DRAWER STATE & THEME TOGGLE
  // MODIFY HERE: Add states for your future settings options below
  // ============================================================================
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [notificationsEnabled, setNotificationsEnabled] =
    useState<boolean>(true);

  const theme = isDarkMode ? DARK_THEME : LIGHT_THEME;
  const slideAnim = useRef(new Animated.Value(SETTINGS_DRAWER_WIDTH)).current;

  const openSettings = () => {
    setIsMenuOpen(false);
    setIsSettingsOpen(true);
    Animated.timing(slideAnim, {
      toValue: 0,
      duration: 240,
      useNativeDriver: true,
    }).start();
  };

  const closeSettings = () => {
    Animated.timing(slideAnim, {
      toValue: SETTINGS_DRAWER_WIDTH,
      duration: 200,
      useNativeDriver: true,
    }).start(() => {
      setIsSettingsOpen(false);
    });
  };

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

      const matchesDuration =
        !isFilteredView ||
        selectedDuration === "All games" ||
        item.duration === selectedDuration;

      return matchesSearch && matchesDuration;
    });
  };

  const renderCardContent = (item: GameItem) => (
    <TouchableOpacity
      style={isFilteredView ? styles.gridCardContainer : styles.cardContainer}
      activeOpacity={0.75}
      onPress={() => handleCardPress(item)}
    >
      <View
        style={[styles.gameBox, { backgroundColor: theme.cardPlaceholder }]}
      >
        {item.imageUrl ? (
          <Image source={{ uri: item.imageUrl }} style={styles.gameImage} />
        ) : null}
      </View>
      <Text
        style={[styles.gameName, { color: theme.textPrimary }]}
        numberOfLines={1}
      >
        {item.name}
      </Text>
    </TouchableOpacity>
  );

  const renderGridItem: ListRenderItem<GameItem> = ({ item }) =>
    renderCardContent(item);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      {/* ====================================================================
          TOP SEARCH BAR + SETTINGS GEAR BUTTON
          ==================================================================== */}
      <View style={styles.searchSection}>
        <GoogleSearchIcon color={theme.icon} />
        <View
          style={[
            styles.searchInputWrapper,
            { borderBottomColor: theme.border },
          ]}
        >
          <TextInput
            style={[styles.searchInput, { color: theme.textPrimary }]}
            placeholder="Search"
            placeholderTextColor={theme.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            textAlign="center"
          />
        </View>
        <TouchableOpacity
          style={styles.settingsButton}
          activeOpacity={0.7}
          onPress={openSettings}
          accessibilityLabel="Open settings"
        >
          <GearIcon color={theme.icon} holeColor={theme.background} />
        </TouchableOpacity>
      </View>

      {/* SECTION 1: GAMES OF THE DAY (Infinite round-robin scroll, or Vertical Grid when filtered) */}
      <View
        style={[
          styles.sectionContainer,
          isFilteredView && styles.filteredSectionContainer,
        ]}
      >
        <Text style={[styles.sectionTitle, { color: theme.textHeading }]}>
          {isFilteredView ? selectedDuration : "Games of the day"}
        </Text>

        {isFilteredView ? (
          <FlatList
            key="vertical-grid"
            data={filterGames(ALL_GAMES)}
            renderItem={renderGridItem}
            keyExtractor={(item) => item.id}
            numColumns={2}
            showsVerticalScrollIndicator={false}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.gridContent}
          />
        ) : (
          <InfiniteCarousel
            data={filterGames(MOCK_GAMES_OF_THE_DAY)}
            renderCard={renderCardContent}
          />
        )}
      </View>

      {/* SECTION 2: HISTORY (Standard horizontal scroll, no infinite loop) */}
      {!isFilteredView && (
        <View style={styles.sectionContainer}>
          <Text style={[styles.sectionTitle, { color: theme.textHeading }]}>
            History
          </Text>
          <FlatList
            data={filterGames(MOCK_HISTORY_GAMES)}
            renderItem={renderGridItem}
            keyExtractor={(item) => item.id}
            horizontal={true}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.carouselContent}
            decelerationRate="fast"
            snapToInterval={SNAP_INTERVAL}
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
          <View
            style={[styles.dropdownMenu, { backgroundColor: theme.dropdownBg }]}
          >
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
                    !isLast && {
                      borderBottomWidth: 1,
                      borderBottomColor: theme.dropdownBorder,
                    },
                    isSelected && { backgroundColor: theme.dropdownSelected },
                    isHomeOption && { backgroundColor: theme.dropdownHome },
                  ]}
                  activeOpacity={0.7}
                  onPress={() => handleSelectOption(option)}
                >
                  <Text
                    style={[
                      styles.dropdownItemText,
                      { color: theme.textPrimary },
                      (isSelected || isHomeOption) &&
                        styles.dropdownItemTextBold,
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
          style={[styles.playButton, { backgroundColor: theme.playButtonBg }]}
          activeOpacity={0.85}
          onPress={() => setIsMenuOpen((prev) => !prev)}
        >
          <View style={styles.playTextGroup}>
            <Text
              style={[styles.playButtonText, { color: theme.playButtonText }]}
            >
              Play
            </Text>
            {isFilteredView && (
              <Text style={[styles.playSubText, { color: theme.textMuted }]}>
                {selectedDuration}
              </Text>
            )}
          </View>

          <View style={styles.playArrowSlot}>
            <BlockArrowIcon
              pointDown={isMenuOpen}
              color={theme.playButtonText}
            />
          </View>
        </TouchableOpacity>
      </View>

      {/* ====================================================================
          SLIDING SETTINGS MENU (Slides in from the right side)
          MODIFY HERE: Add or customize your future settings rows inside
          ==================================================================== */}
      {isSettingsOpen && (
        <>
          <Pressable style={styles.settingsBackdrop} onPress={closeSettings} />
          <Animated.View
            style={[
              styles.settingsDrawer,
              {
                backgroundColor: theme.drawerBg,
                transform: [{ translateX: slideAnim }],
              },
            ]}
          >
            {/* Drawer Header */}
            <View
              style={[
                styles.settingsHeader,
                { borderBottomColor: theme.drawerDivider },
              ]}
            >
              <Text
                style={[styles.settingsTitle, { color: theme.textPrimary }]}
              >
                Settings
              </Text>
              <TouchableOpacity
                onPress={closeSettings}
                style={[
                  styles.closeDrawerButton,
                  { backgroundColor: theme.closeBtnBg },
                ]}
                activeOpacity={0.7}
              >
                <Text
                  style={[styles.closeDrawerText, { color: theme.textPrimary }]}
                >
                  ✕
                </Text>
              </TouchableOpacity>
            </View>

            {/* Settings Options */}
            <View style={styles.settingsList}>
              <View
                style={[
                  styles.settingsRow,
                  { borderBottomColor: theme.drawerRowDivider },
                ]}
              >
                <View style={styles.settingsLabelGroup}>
                  <Text
                    style={[
                      styles.settingsItemTitle,
                      { color: theme.textPrimary },
                    ]}
                  >
                    Dark Theme
                  </Text>
                  <Text
                    style={[
                      styles.settingsItemSubtitle,
                      { color: theme.textMuted },
                    ]}
                  >
                    Switch between light and dark mode
                  </Text>
                </View>
                <Switch
                  value={isDarkMode}
                  onValueChange={setIsDarkMode}
                  trackColor={{ false: "#C5CBD1", true: "#4A5568" }}
                  thumbColor="#FFFFFF"
                />
              </View>

              <View
                style={[
                  styles.settingsRow,
                  { borderBottomColor: theme.drawerRowDivider },
                ]}
              >
                <View style={styles.settingsLabelGroup}>
                  <Text
                    style={[
                      styles.settingsItemTitle,
                      { color: theme.textPrimary },
                    ]}
                  >
                    Sound Effects
                  </Text>
                  <Text
                    style={[
                      styles.settingsItemSubtitle,
                      { color: theme.textMuted },
                    ]}
                  >
                    In-game audio & UI clicks
                  </Text>
                </View>
                <Switch
                  value={soundEnabled}
                  onValueChange={setSoundEnabled}
                  trackColor={{ false: "#C5CBD1", true: "#4A5568" }}
                  thumbColor="#FFFFFF"
                />
              </View>

              <View
                style={[
                  styles.settingsRow,
                  { borderBottomColor: theme.drawerRowDivider },
                ]}
              >
                <View style={styles.settingsLabelGroup}>
                  <Text
                    style={[
                      styles.settingsItemTitle,
                      { color: theme.textPrimary },
                    ]}
                  >
                    Daily Reminders
                  </Text>
                  <Text
                    style={[
                      styles.settingsItemSubtitle,
                      { color: theme.textMuted },
                    ]}
                  >
                    Notify for Games of the day
                  </Text>
                </View>
                <Switch
                  value={notificationsEnabled}
                  onValueChange={setNotificationsEnabled}
                  trackColor={{ false: "#C5CBD1", true: "#4A5568" }}
                  thumbColor="#FFFFFF"
                />
              </View>

              <TouchableOpacity
                style={[
                  styles.settingsRow,
                  { borderBottomColor: theme.drawerRowDivider },
                ]}
                activeOpacity={0.7}
                onPress={() => {
                  // TODO: Connect to account/database sync settings
                  console.log("Account / Sync pressed");
                }}
              >
                <View style={styles.settingsLabelGroup}>
                  <Text
                    style={[
                      styles.settingsItemTitle,
                      { color: theme.textPrimary },
                    ]}
                  >
                    Account & Sync
                  </Text>
                  <Text
                    style={[
                      styles.settingsItemSubtitle,
                      { color: theme.textMuted },
                    ]}
                  >
                    Manage saved game progress
                  </Text>
                </View>
                <Text
                  style={[styles.settingsChevron, { color: theme.textMuted }]}
                >
                  ›
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.settingsRow,
                  { borderBottomColor: theme.drawerRowDivider },
                ]}
                activeOpacity={0.7}
                onPress={() => {
                  // TODO: Hook up to clear history in your database
                  console.log("Clear History pressed");
                }}
              >
                <View style={styles.settingsLabelGroup}>
                  <Text
                    style={[
                      styles.settingsItemTitle,
                      { color: theme.textPrimary },
                    ]}
                  >
                    Clear History
                  </Text>
                  <Text
                    style={[
                      styles.settingsItemSubtitle,
                      { color: theme.textMuted },
                    ]}
                  >
                    Reset recently played games
                  </Text>
                </View>
                <Text
                  style={[styles.settingsChevron, { color: theme.textMuted }]}
                >
                  ›
                </Text>
              </TouchableOpacity>
            </View>

            {/* Drawer Footer */}
            <View style={styles.settingsFooter}>
              <Text
                style={[styles.settingsVersionText, { color: theme.textMuted }]}
              >
                Version 1.0.0
              </Text>
            </View>
          </Animated.View>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: 26,
  },
  // Google Material-Style Magnifying Glass Icon
  searchIconContainer: {
    width: 26,
    height: 26,
    marginRight: 12,
    position: "relative",
  },
  searchIconLens: {
    width: 19,
    height: 19,
    borderRadius: 9.5,
    borderWidth: 2.4,
    backgroundColor: "transparent",
    position: "absolute",
    top: 1,
    left: 1,
  },
  searchIconHandle: {
    width: 2.6,
    height: 9,
    borderRadius: 1.3,
    position: "absolute",
    bottom: 1,
    right: 4,
    transform: [{ rotate: "-45deg" }],
  },
  // Pure-RN Gear Icon
  gearContainer: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  gearToothBar: {
    position: "absolute",
    width: 4,
    height: 26,
    borderRadius: 1.5,
  },
  gearOuterBody: {
    position: "absolute",
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  gearInnerHole: {
    position: "absolute",
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  // Search Bar + Settings Button Row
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
    paddingBottom: 4,
    marginRight: 16,
  },
  searchInput: {
    fontSize: 16,
    paddingVertical: 2,
  },
  settingsButton: {
    padding: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  // Game Sections
  sectionContainer: {
    marginBottom: 44,
  },
  filteredSectionContainer: {
    flex: 1,
    marginBottom: 0,
  },
  sectionTitle: {
    fontSize: 26,
    fontWeight: "800",
    paddingHorizontal: 26,
    marginBottom: 12,
  },
  carouselContent: {
    paddingLeft: 26,
    paddingRight: 10,
  },
  gridContent: {
    paddingHorizontal: 26,
    paddingBottom: 110,
  },
  gridRow: {
    justifyContent: "space-between",
    marginBottom: 18,
  },
  gridCardContainer: {
    width: CARD_WIDTH,
    alignItems: "center",
  },
  cardContainer: {
    width: CARD_WIDTH,
    marginRight: CARD_GAP,
    alignItems: "center",
  },
  gameBox: {
    width: CARD_WIDTH,
    height: 174,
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
    textAlign: "center",
  },
  // Play Menu & Bottom Button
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
  dropdownItemText: {
    fontSize: 18,
    fontWeight: "500",
  },
  dropdownItemTextBold: {
    fontWeight: "700",
  },
  playButton: {
    height: 66,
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
  },
  playSubText: {
    fontSize: 12,
    fontWeight: "600",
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
  },
  arrowStem: {
    width: 10,
    height: 10,
  },
  // Sliding Settings Drawer Styles
  settingsBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0, 0, 0, 0.35)",
    zIndex: 30,
  },
  settingsDrawer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    width: SETTINGS_DRAWER_WIDTH,
    paddingTop: 52,
    paddingHorizontal: 22,
    paddingBottom: 28,
    zIndex: 40,
    borderTopLeftRadius: 24,
    borderBottomLeftRadius: 24,
    elevation: 12,
    shadowColor: "#000000",
    shadowOffset: { width: -4, height: 0 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
  },
  settingsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 18,
    borderBottomWidth: 1,
    marginBottom: 12,
  },
  settingsTitle: {
    fontSize: 24,
    fontWeight: "800",
  },
  closeDrawerButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  closeDrawerText: {
    fontSize: 16,
    fontWeight: "600",
  },
  settingsList: {
    flex: 1,
  },
  settingsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  settingsLabelGroup: {
    flex: 1,
    paddingRight: 12,
  },
  settingsItemTitle: {
    fontSize: 16,
    fontWeight: "600",
    marginBottom: 2,
  },
  settingsItemSubtitle: {
    fontSize: 12,
  },
  settingsChevron: {
    fontSize: 22,
    fontWeight: "500",
  },
  settingsFooter: {
    paddingTop: 12,
    alignItems: "center",
  },
  settingsVersionText: {
    fontSize: 12,
  },
});
