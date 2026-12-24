// 测试用的舞台：一个列表，条目由测试给。
import { host, signal, Text, View } from "nsh";
import { colors, List, searchText, tool } from "atlas-sdk";

const items = signal(["甲", "乙", "丙"]);
host.on("items", (all) => items.set(all as string[]));
const did = signal("");

tool({
  list: {
    view: () => (
      <View style={{ flex: 1, backgroundColor: colors().panel }}>
        <List
          items={items()}
          id={(s) => s}
          title={(s) => s}
          empty="空"
          multiple
          selectFirst={searchText() !== ""}
          actions={(s, all) => [{ title: "做", run: () => did.set(all.length > 1 ? all.join("+") : s) }]}
        />
        <Text testID="did">{did()}</Text>
      </View>
    ),
  },
});
