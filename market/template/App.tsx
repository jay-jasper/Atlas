import { clipboard, List, searchText, setting, t, toast, tool } from "atlas-sdk";

const GREETINGS = ["hi", "morning", "bye"] as const;
type Greeting = (typeof GREETINGS)[number];

// 界面上的字都在 locales/app.yml，一种语言一行
const words = (one: Greeting) => {
  const text = t(`greeting.${one}`);
  return setting<boolean>("loud") ? t("loud", { text }) : text;
};

function Greet() {
  const copy = async (one: Greeting) => {
    await clipboard.write({ text: words(one) });
    toast(t("copied"));
  };
  return (
    <List
      items={GREETINGS.filter((one) => words(one).toLowerCase().includes(searchText().toLowerCase()))}
      id={(one) => one}
      title={words}
      selectFirst={searchText() !== ""}
      placeholder={t("find")}
      empty={t("nothing")}
      actions={(one) => [{ title: t("copy"), run: () => copy(one) }]}
    />
  );
}

tool({ greet: { view: () => <Greet /> } });
