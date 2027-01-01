// 给 runner.test.tsx 用的：一个只为定时的工具，做完就停。
import { mount, Text } from "nsh";
import { Window } from "nsh/desktop";
import { attach, contentOf, type Screen, startAll } from "./runner";
import { setTools, type Tool } from "./tools";

setTools([{ id: "a.b", name: "a", enabled: true, commands: [], widget: "list", permissions: [{ name: "schedule", why: "", sensitive: false, decision: "allowed" }] } as unknown as Tool]);
attach(new Proxy({}, { get: (_, name) => () => (name === "showing" ? null : undefined) }) as Screen);
void startAll();

mount(() => <Window id="main"><Text>{contentOf("a.b")?.rows[0]?.title ?? "空"}</Text></Window>);
