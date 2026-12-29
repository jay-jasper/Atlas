import { Text } from "nsh";
import { Window } from "nsh/desktop";
import { glow } from "./Glow";

Window.open(() => <Text onPress={glow}>亮</Text>, { id: "stage", title: "stage" });
