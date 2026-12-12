import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  FlatList,
  Image,
  ListRenderItem,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { clearHistory, getHistoryIds } from "../utils/historyStore";

// ============================================================================
// 0. DATA TYPE DEFINITIONS & BACKEND CONFIG
// ============================================================================
const API_BASE_URL =
  Platform.OS === "web"
    ? "http://localhost:8010/proxy"
    : Platform.OS === "android"
      ? "http://10.0.2.2:3000"
      : "http://127.0.0.1:3000";

type DurationOption = "All games" | "10 mins" | "5 mins" | "3 mins";
type MenuOption = DurationOption | "Home";
type BackendCategory = "short" | "mid" | "long" | "daily";

const DURATION_TO_CATEGORY: Record<
  Exclude<DurationOption, "All games">,
  BackendCategory
> = {
  "3 mins": "short",
  "5 mins": "mid",
  "10 mins": "long",
};

interface GameItem {
  id: number;
  name: string;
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
const SNAP_INTERVAL = CARD_WIDTH + CARD_GAP;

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
// 1. BACKEND FETCH HELPERS (/games/{tag}, /game/{id}/{name,icon})
// ============================================================================
const cardCache = new Map<number, GameItem>();

function toImageUri(icon: string | null): string | null {
  if (!icon) return null;
  const cleaned = icon.replace(/\s+/g, "");
  return cleaned.startsWith("data:image/") || cleaned.startsWith("http")
    ? cleaned
    : `data:image/png;base64,${cleaned}`;
}

async function safeGetJson<T>(url: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(url);
    if (!res.ok) return fallback;
    return (await res.json()) as T;
  } catch {
    return fallback;
  }
}

async function fetchGameCard(id: number): Promise<GameItem> {
  const cached = cardCache.get(id);
  if (cached) return cached;

  const [nameRes, iconRes] = await Promise.all([
    safeGetJson<{ name?: string }>(`${API_BASE_URL}/game/${id}/name`, {}),
    safeGetJson<{ icon?: string | null }>(`${API_BASE_URL}/game/${id}/icon`, {}),
  ]);

  const item: GameItem = {
    id,
    name: nameRes.name || `Game #${id}`,
    imageUrl: toImageUri(iconRes.icon ?? null),
  };

  cardCache.set(id, item);
  return item;
}

function extractValidIds(data: { id?: unknown[] }): number[] {
  return Array.isArray(data.id)
    ? data.id.filter(
      (v): v is number =>
        typeof v === "number" && Number.isInteger(v) && v > 0,
    )
    : [];
}

async function fetchGamesByEndpoint(endpoint: string): Promise<GameItem[]> {
  if (endpoint === "/games") {
    const categories = ["short", "mid", "long"] as const;
    const responses = await Promise.all(
      categories.map((cat) =>
        safeGetJson<{ id?: unknown[] }>(`${API_BASE_URL}/games/${cat}`, {
          id: [],
        }),
      ),
    );
    const uniqueIds = Array.from(
      new Set(responses.flatMap((res) => extractValidIds(res))),
    ).sort((a, b) => a - b);

    return Promise.all(uniqueIds.map((id) => fetchGameCard(id)));
  }

  const res = await fetch(`${API_BASE_URL}${endpoint}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: { id?: unknown[] } = await res.json();
  const ids = extractValidIds(data);
  return Promise.all(ids.map((id) => fetchGameCard(id)));
}

// ============================================================================
// INFINITE ROUND-ROBIN CAROUSEL COMPONENT (Used for Games of the day)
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

    if (offsetX < singleSetWidth * 0.5) {
      isJumpingRef.current = true;
      listRef.current?.scrollToOffset({
        offset: offsetX + singleSetWidth,
        animated: false,
      });
      requestAnimationFrame(() => {
        isJumpingRef.current = false;
      });
    } else if (offsetX >= singleSetWidth * 1.5) {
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
// THEME-AWARE PURE-RN ICONS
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

  const [dailyGames, setDailyGames] = useState<GameItem[]>([]);
  const [catalogGames, setCatalogGames] = useState<GameItem[]>([]);
  const [historyGames, setHistoryGames] = useState<GameItem[]>([]);

  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [notificationsEnabled, setNotificationsEnabled] =
    useState<boolean>(true);

  const theme = isDarkMode ? DARK_THEME : LIGHT_THEME;
  const slideAnim = useRef(new Animated.Value(SETTINGS_DRAWER_WIDTH)).current;

  // Load daily games (/games/daily) and initial catalog (short + mid + long)
  useEffect(() => {
    let active = true;
    fetchGamesByEndpoint("/games/daily")
      .then((items) => active && setDailyGames(items))
      .catch((err) => console.error("Failed to fetch /games/daily:", err));

    fetchGamesByEndpoint("/games")
      .then((items) => active && setCatalogGames(items))
      .catch((err) => console.error("Failed to fetch all games:", err));

    return () => {
      active = false;
    };
  }, []);

  // Query backend by category whenever filtered view duration changes
  useEffect(() => {
    if (!isFilteredView) return;
    let active = true;

    const endpoint =
      selectedDuration === "All games"
        ? "/games"
        : `/games/${DURATION_TO_CATEGORY[selectedDuration]}`;

    fetchGamesByEndpoint(endpoint)
      .then((items) => active && setCatalogGames(items))
      .catch((err) => console.error(`Failed to fetch ${endpoint}:`, err));

    return () => {
      active = false;
    };
  }, [isFilteredView, selectedDuration]);

  // Sync History with games where "Play / Install" was pressed
  useFocusEffect(
    useCallback(() => {
      let active = true;
      const ids = getHistoryIds();

      if (ids.length === 0) {
        setHistoryGames([]);
        return;
      }

      Promise.all(ids.map((id) => fetchGameCard(id)))
        .then((items) => {
          if (active) setHistoryGames(items);
        })
        .catch((err) => console.error("Failed to load history games:", err));

      return () => {
        active = false;
      };
    }, []),
  );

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
  const handleCardPress = (game: GameItem, sourceCategory?: BackendCategory) => {
    const activeCategory =
      sourceCategory ??
      (isFilteredView && selectedDuration !== "All games"
        ? DURATION_TO_CATEGORY[selectedDuration]
        : undefined);

    router.push({
      pathname: "/explore",
      params: activeCategory
        ? { gameId: String(game.id), category: activeCategory }
        : { gameId: String(game.id) },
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

  const filterBySearch = (list: GameItem[]): GameItem[] => {
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase();
    return list.filter((item) => item.name.toLowerCase().includes(q));
  };

  const renderCardContent = (
    item: GameItem,
    sourceCategory?: BackendCategory,
  ) => (
    <TouchableOpacity
      style={isFilteredView ? styles.gridCardContainer : styles.cardContainer}
      activeOpacity={0.75}
      onPress={() => handleCardPress(item, sourceCategory)}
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
      {/* TOP SEARCH BAR + SETTINGS GEAR BUTTON */}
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

      {/* SECTION 1: GAMES OF THE DAY (or Filtered Category Grid) */}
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
            data={filterBySearch(catalogGames)}
            renderItem={renderGridItem}
            keyExtractor={(item) => String(item.id)}
            numColumns={2}
            showsVerticalScrollIndicator={false}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.gridContent}
          />
        ) : (
          <InfiniteCarousel
            data={filterBySearch(dailyGames)}
            renderCard={(item) => renderCardContent(item, "daily")}
          />
        )}
      </View>

      {/* SECTION 2: HISTORY */}
      {!isFilteredView && (
        <View style={styles.sectionContainer}>
          <Text style={[styles.sectionTitle, { color: theme.textHeading }]}>
            History
          </Text>
          <FlatList
            data={filterBySearch(historyGames)}
            renderItem={renderGridItem}
            keyExtractor={(item) => String(item.id)}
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

      {/* SLIDING SETTINGS MENU */}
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
                onPress={() => console.log("Account / Sync pressed")}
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
                  clearHistory();
                  setHistoryGames([]);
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