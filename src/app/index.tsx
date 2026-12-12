import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  FlatList,
  Image,
  ListRenderItem,
  PanResponder,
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
import { getApiBaseUrl, setApiBaseUrl } from "../utils/serverConfig";

// ============================================================================
// 0. DATA TYPE DEFINITIONS & THEME CONFIG
// ============================================================================
type DurationOption = "All games" | "10 mins" | "5 mins" | "3 mins";
type MenuOption = DurationOption | "Home";
type BackendCategory = "short" | "mid" | "long" | "daily" | "history";

const DURATION_TO_CATEGORY: Record<
  Exclude<DurationOption, "All games">,
  Exclude<BackendCategory, "daily" | "history">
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
  background: "#F8F9F4",
  textPrimary: "#191D14",
  textHeading: "#11150D",
  textMuted: "#5E6650",
  border: "#3B5E38",
  icon: "#2D3B1E",
  cardPlaceholder: "#DCE2CE",
  playButtonBg: "#556B2F",
  playButtonText: "#FFFFFF",
  dropdownBg: "#ECEFE2",
  dropdownBorder: "#CDD4BD",
  dropdownSelected: "#D5DEC2",
  dropdownHome: "#DFE6CE",
  drawerBg: "#F8F9F4",
  drawerDivider: "#DCE2CE",
  drawerRowDivider: "#ECEFE2",
  closeBtnBg: "#ECEFE2",
  switchTrackOff: "#CDD4BD",
  switchTrackOn: "#556B2F",
  dangerText: "#B53D2A",
};

const DARK_THEME = {
  background: "#131610",
  textPrimary: "#F3F5EE",
  textHeading: "#FFFFFF",
  textMuted: "#9DA68E",
  border: "#6E9C63",
  icon: "#DCE2CE",
  cardPlaceholder: "#282F21",
  playButtonBg: "#9AB056",
  playButtonText: "#13180C",
  dropdownBg: "#1F241A",
  dropdownBorder: "#323A2A",
  dropdownSelected: "#323D26",
  dropdownHome: "#2A3420",
  drawerBg: "#181C14",
  drawerDivider: "#2B3323",
  drawerRowDivider: "#21271B",
  closeBtnBg: "#282F21",
  switchTrackOff: "#323A2A",
  switchTrackOn: "#9AB056",
  dangerText: "#E06D5E",
};

// ============================================================================
// 1. BACKEND FETCH HELPERS (/games/{tag}, /game/{id}/{name,icon})
// ============================================================================
const cardCache = new Map<string, GameItem>();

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
  const baseUrl = getApiBaseUrl();
  const cacheKey = `${baseUrl}:${id}`;
  const cached = cardCache.get(cacheKey);
  if (cached) return cached;

  const [nameRes, iconRes] = await Promise.all([
    safeGetJson<{ name?: string }>(`${baseUrl}/game/${id}/name`, {}),
    safeGetJson<{ icon?: string | null }>(`${baseUrl}/game/${id}/icon`, {}),
  ]);

  const item: GameItem = {
    id,
    name: nameRes.name || `Game #${id}`,
    imageUrl: toImageUri(iconRes.icon ?? null),
  };

  cardCache.set(cacheKey, item);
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
  const baseUrl = getApiBaseUrl();

  if (endpoint === "/games") {
    const categories = ["short", "mid", "long"] as const;
    const responses = await Promise.all(
      categories.map((cat) =>
        safeGetJson<{ id?: unknown[] }>(`${baseUrl}/games/${cat}`, {
          id: [],
        }),
      ),
    );
    const uniqueIds = Array.from(
      new Set(responses.flatMap((res) => extractValidIds(res))),
    ).sort((a, b) => a - b);

    return Promise.all(uniqueIds.map((id) => fetchGameCard(id)));
  }

  const res = await fetch(`${baseUrl}${endpoint}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: { id?: unknown[] } = await res.json();
  const ids = extractValidIds(data);
  return Promise.all(ids.map((id) => fetchGameCard(id)));
}

// ============================================================================
// CIRCULAR INFINITE CAROUSEL (1-by-1 page snap + half-card neighbor peek)
// ============================================================================
interface PagedGameCarouselProps {
  data: GameItem[];
  renderCard: (item: GameItem, onCenterPress: () => void) => React.ReactElement;
}

const PagedGameCarousel = ({ data, renderCard }: PagedGameCarouselProps) => {
  const [viewportWidth, setViewportWidth] = useState<number>(0);

  const shouldLoop = data.length > 1;
  const baseCount = data.length;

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

  const translateX = useRef(new Animated.Value(0)).current;
  const activeIndexRef = useRef<number>(shouldLoop ? baseCount : 0);
  const stepWidthRef = useRef<number>(0);
  const baseCountRef = useRef<number>(baseCount);
  const shouldLoopRef = useRef<boolean>(shouldLoop);
  const wheelLockRef = useRef<boolean>(false);

  baseCountRef.current = baseCount;
  shouldLoopRef.current = shouldLoop;

  const sideInset =
    viewportWidth > 0 ? Math.max(16, (viewportWidth - CARD_WIDTH) / 2) : 26;
  const dynamicGap =
    viewportWidth > 0
      ? Math.max(14, Math.round(sideInset - CARD_WIDTH * 0.5))
      : CARD_GAP;
  const stepWidth = CARD_WIDTH + dynamicGap;
  stepWidthRef.current = stepWidth;

  const normalizeIndex = useCallback(
    (idx: number) => {
      const n = baseCountRef.current;
      if (!shouldLoopRef.current || n <= 1) return 0;

      let normalized = idx;
      while (normalized < n) normalized += n;
      while (normalized >= n * 2) normalized -= n;

      if (normalized !== idx) {
        activeIndexRef.current = normalized;
        translateX.setValue(-normalized * stepWidthRef.current);
      }
      return normalized;
    },
    [translateX],
  );

  const snapToIndex = useCallback(
    (targetIndex: number) => {
      const n = baseCountRef.current;
      if (n === 0) return;

      const clamped = shouldLoopRef.current
        ? Math.max(0, Math.min(n * 3 - 1, targetIndex))
        : 0;

      activeIndexRef.current = clamped;

      Animated.spring(translateX, {
        toValue: -clamped * stepWidthRef.current,
        tension: 75,
        friction: 11,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          normalizeIndex(clamped);
        }
      });
    },
    [normalizeIndex, translateX],
  );

  useEffect(() => {
    const startIdx = shouldLoop ? baseCount : 0;
    activeIndexRef.current = startIdx;
    translateX.setValue(-startIdx * stepWidth);
  }, [shouldLoop, baseCount, stepWidth, translateX]);

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
      onPanResponderGrant: () => {
        translateX.stopAnimation();
        normalizeIndex(activeIndexRef.current);
      },
      onPanResponderMove: (_, g) => {
        const idx = activeIndexRef.current;
        const step = stepWidthRef.current;
        const dx = shouldLoopRef.current ? g.dx : g.dx * 0.25;
        translateX.setValue(-idx * step + dx);
      },
      onPanResponderRelease: (_, g) => {
        const idx = activeIndexRef.current;
        const step = stepWidthRef.current;

        if (!shouldLoopRef.current) {
          snapToIndex(0);
          return;
        }

        let delta: -1 | 0 | 1 = 0;
        if (g.dx < -step * 0.35 || g.vx < -0.4) delta = 1;
        else if (g.dx > step * 0.35 || g.vx > 0.4) delta = -1;

        snapToIndex(idx + delta);
      },
      onPanResponderTerminate: () => {
        snapToIndex(activeIndexRef.current);
      },
    }),
  ).current;

  const handleWheel = (e: any) => {
    const delta = e.nativeEvent.deltaX || e.nativeEvent.deltaY;
    if (!delta || !shouldLoopRef.current) return;
    e.preventDefault?.();

    if (wheelLockRef.current) return;
    wheelLockRef.current = true;

    const current = normalizeIndex(activeIndexRef.current);
    snapToIndex(current + (delta > 0 ? 1 : -1));

    setTimeout(() => {
      wheelLockRef.current = false;
    }, 280);
  };

  return (
    <View
      style={styles.pagerContainer}
      onLayout={(e) => setViewportWidth(e.nativeEvent.layout.width)}
      // @ts-ignore - web-only wheel handler
      onWheel={handleWheel}
      {...panResponder.panHandlers}
    >
      {viewportWidth > 0 && (
        <Animated.View
          style={[
            styles.pagerTrack,
            {
              paddingHorizontal: sideInset,
              transform: [{ translateX }],
            },
          ]}
        >
          {loopedData.map((item, index) => (
            <View
              key={item._loopKey}
              style={{
                width: CARD_WIDTH,
                marginRight: index < loopedData.length - 1 ? dynamicGap : 0,
              }}
            >
              {renderCard(item, () => snapToIndex(index))}
            </View>
          ))}
        </Animated.View>
      )}
    </View>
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

const PlayMenuIcon = ({
  isOpen,
  color,
}: {
  isOpen: boolean;
  color: string;
}) => {
  if (isOpen) {
    return (
      <View style={styles.menuIconContainer}>
        <View
          style={[
            styles.menuCloseBar,
            { backgroundColor: color, transform: [{ rotate: "45deg" }] },
          ]}
        />
        <View
          style={[
            styles.menuCloseBar,
            { backgroundColor: color, transform: [{ rotate: "-45deg" }] },
          ]}
        />
      </View>
    );
  }

  return (
    <View style={styles.menuIconContainer}>
      {[0, 1, 2].map((row) => (
        <View key={row} style={styles.menuIconRow}>
          <View style={[styles.menuIconDot, { backgroundColor: color }]} />
          <View style={[styles.menuIconLine, { backgroundColor: color }]} />
        </View>
      ))}
    </View>
  );
};

export default function Index() {
  const router = useRouter();

  // Server connection state (front page)
  const [serverInput, setServerInput] = useState<string>(getApiBaseUrl());
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);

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
  const [notificationsEnabled, setNotificationsEnabled] =
    useState<boolean>(true);

  const theme = isDarkMode ? DARK_THEME : LIGHT_THEME;
  const slideAnim = useRef(new Animated.Value(SETTINGS_DRAWER_WIDTH)).current;

  const handleConnect = async () => {
    setConnectionError(null);
    setIsConnecting(true);
    cardCache.clear();

    const url = setApiBaseUrl(serverInput);

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      console.log("Fetching:", `${url}/games/daily`);
      const res = await fetch(`${url}/games/daily`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) {
        throw new Error(`Server responded with HTTP ${res.status}`);
      }
      setIsConnected(true);
    } catch (err: any) {
      setConnectionError(
        err?.name === "AbortError"
          ? `Connection timed out reaching ${url}`
          : `Failed reaching ${url}: ${err?.message || String(err)}`,
      );
    } finally {
      setIsConnecting(false);
    }
  };

  // Load daily games (/games/daily) and initial catalog (short + mid + long) once connected
  useEffect(() => {
    if (!isConnected) return;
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
  }, [isConnected]);

  // Query backend by category whenever filtered view duration changes
  useEffect(() => {
    if (!isConnected || !isFilteredView) return;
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
  }, [isConnected, isFilteredView, selectedDuration]);

  // Sync History with games where "Play / Install" was pressed
  useFocusEffect(
    useCallback(() => {
      if (!isConnected) return;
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
    }, [isConnected]),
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
    onCenterPress?: () => void,
    isHistoryRow?: boolean,
  ) => (
    <TouchableOpacity
      style={
        isHistoryRow
          ? styles.cardContainer
          : isFilteredView
            ? styles.gridCardContainer
            : styles.pagedCardContainer
      }
      activeOpacity={0.75}
      onPress={() => {
        onCenterPress?.();
        handleCardPress(item, sourceCategory);
      }}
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

  const renderHistoryItem: ListRenderItem<GameItem> = ({ item }) =>
    renderCardContent(item, "history", undefined, true);

  // ============================================================================
  // FRONT PAGE: SERVER IP & PORT SETUP
  // ============================================================================
  if (!isConnected) {
    return (
      <SafeAreaView
        style={[styles.setupContainer, { backgroundColor: theme.background }]}
      >
        <View style={styles.setupCard}>
          <Text style={[styles.setupTitle, { color: theme.textHeading }]}>
            Experience Garden
          </Text>
          <Text style={[styles.setupSubtitle, { color: theme.textMuted }]}>
            Enter your backend server IP and port
          </Text>

          <TextInput
            style={[
              styles.setupInput,
              {
                color: theme.textPrimary,
                borderColor: theme.border,
                backgroundColor: theme.drawerRowDivider,
              },
            ]}
            placeholder="e.g. 192.168.1.42:3000"
            placeholderTextColor={theme.textMuted}
            value={serverInput}
            onChangeText={setServerInput}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onSubmitEditing={handleConnect}
          />

          {connectionError ? (
            <Text style={[styles.setupErrorText, { color: theme.dangerText }]}>
              {connectionError}
            </Text>
          ) : null}

          <TouchableOpacity
            style={[
              styles.setupButton,
              { backgroundColor: theme.playButtonBg },
              isConnecting && { opacity: 0.6 },
            ]}
            activeOpacity={0.85}
            disabled={isConnecting}
            onPress={handleConnect}
          >
            <Text
              style={[styles.setupButtonText, { color: theme.playButtonText }]}
            >
              {isConnecting ? "Connecting..." : "Connect"}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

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
          <PagedGameCarousel
            data={filterBySearch(dailyGames)}
            renderCard={(item, onCenterPress) =>
              renderCardContent(item, "daily", onCenterPress)
            }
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
            renderItem={renderHistoryItem}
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
              <Text
                style={[styles.playSubText, { color: theme.playButtonText }]}
              >
                {selectedDuration}
              </Text>
            )}
          </View>

          <View style={styles.playArrowSlot}>
            <PlayMenuIcon
              isOpen={isMenuOpen}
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
                  trackColor={{
                    false: theme.switchTrackOff,
                    true: theme.switchTrackOn,
                  }}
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
                  trackColor={{
                    false: theme.switchTrackOff,
                    true: theme.switchTrackOn,
                  }}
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
                  closeSettings();
                  setIsConnected(false);
                }}
              >
                <View style={styles.settingsLabelGroup}>
                  <Text
                    style={[
                      styles.settingsItemTitle,
                      { color: theme.textPrimary },
                    ]}
                  >
                    Server Connection
                  </Text>
                  <Text
                    style={[
                      styles.settingsItemSubtitle,
                      { color: theme.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {getApiBaseUrl()}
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
  setupContainer: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  setupCard: {
    width: "100%",
  },
  setupTitle: {
    fontSize: 30,
    fontWeight: "800",
    marginBottom: 8,
  },
  setupSubtitle: {
    fontSize: 15,
    marginBottom: 24,
  },
  setupInput: {
    height: 54,
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 16,
    fontSize: 16,
    marginBottom: 14,
  },
  setupErrorText: {
    fontSize: 13,
    marginBottom: 14,
  },
  setupButton: {
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  setupButtonText: {
    fontSize: 18,
    fontWeight: "700",
  },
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
  pagerContainer: {
    width: "100%",
    overflow: "hidden",
  },
  pagerTrack: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  pagedCardContainer: {
    width: CARD_WIDTH,
    alignItems: "center",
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
    height: CARD_WIDTH,
    borderRadius: 16,
    overflow: "hidden",
    marginBottom: 8,
  },
  gameImage: {
    width: "100%",
    height: "100%",
    resizeMode: "contain",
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
    opacity: 0.85,
  },
  playArrowSlot: {
    position: "absolute",
    right: 26,
  },
  menuIconContainer: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  menuIconRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    width: 20,
  },
  menuIconDot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 1.75,
  },
  menuIconLine: {
    width: 13.5,
    height: 2.6,
    borderRadius: 1.3,
  },
  menuCloseBar: {
    position: "absolute",
    width: 20,
    height: 2.8,
    borderRadius: 1.4,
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