import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Assist, Grid } from "./Overlay";

const log = signal("");
const choose = (chosen: unknown) => log.set(JSON.stringify(chosen));
mount(() => (
  <Window id="main">
  <View style={{ flex: 1 }}>
    <View style={{ width: 600, height: 400 }}><Grid request={{ area: [0, 0, 600, 400], columns: 6, rows: 4 }} choose={choose} /></View>
    <View style={{ width: 600, height: 300 }}>
      <Assist request={{ area: [0, 0, 600, 300], windows: [{ id: 7, name: "备忘录", title: "清单", icon: null }] }} choose={choose} />
    </View>
    <Text testID="log">{log()}</Text>
  </View>
  </Window>
));
