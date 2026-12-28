import { clipboard, List, say, searchText, setting, toast, tool } from "atlas-sdk";

const GREETINGS = [
  { id: "hi", zh: "你好", en: "Hello" },
  { id: "morning", zh: "早上好", en: "Good morning" },
  { id: "bye", zh: "回头见", en: "See you" },
];
type Greeting = (typeof GREETINGS)[number];

const words = (one: Greeting) => say(one.zh, one.en) + (setting<boolean>("loud") ? say("！", "!") : "");

function Greet() {
  const copy = async (one: Greeting) => {
    await clipboard.write({ text: words(one) });
    toast(say("已复制", "Copied"));
  };
  return (
    <List
      items={GREETINGS.filter((one) => words(one).toLowerCase().includes(searchText().toLowerCase()))}
      id={(one) => one.id}
      title={words}
      selectFirst={searchText() !== ""}
      placeholder={say("找一句", "Find a greeting")}
      empty={say("没有找到", "Nothing found")}
      actions={(one) => [{ title: say("复制", "Copy"), run: () => copy(one) }]}
    />
  );
}

tool({ greet: { view: () => <Greet /> } });
