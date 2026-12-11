import { Stack } from "expo-router";
import { Platform, StyleSheet, View } from "react-native";

export default function RootLayout() {
  return (
    <View style={styles.outerStage}>
      {/* Nothing Phone (3a) logical viewport: 411 x 911 dp (1080 x 2392 px @ 2.625x) */}
      <View style={styles.nothingPhone3aFrame}>
        <Stack screenOptions={{ headerShown: false }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outerStage: {
    flex: 1,
    backgroundColor: "#121212",
    justifyContent: "center",
    alignItems: "center",
  },
  nothingPhone3aFrame: {
    width: 411,
    height: 911,
    backgroundColor: "#FFFFFF",
    overflow: "hidden",
    ...(Platform.OS === "web"
      ? {
          borderRadius: 36,
          borderWidth: 2,
          borderColor: "#333333",
        }
      : {}),
  },
});
