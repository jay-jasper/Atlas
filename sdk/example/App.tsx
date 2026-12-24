import { closePanel, List, say, searchText, setting, toast, tool } from "atlas-sdk";
import { Text } from "nsh";

const fruit = ["苹果", "香蕉", "梨", "葡萄", "橙子", "草莓"];
const greet = () => (setting<boolean>("loud") ? say("你好！！", "HELLO!!") : say("你好", "Hello"));

function Fruit() {
  return (
    <List
      items={fruit.filter((f) => f.includes(searchText()))}
      id={(f) => f}
      title={(f) => f}
      preview={(f) => <Text>{say(`这是${f}`, `This is ${f}`)}</Text>}
      selectFirst={searchText() !== ""}
      multiple
      placeholder={say("找水果", "Find fruit")}
      empty={say("没有这种水果", "No such fruit")}
      actions={(f, all) => [
        {
          title: say("吃掉", "Eat"),
          run: () => {
            closePanel();
            toast(say(`吃了${all.join("、")}`, `Ate ${all.join(", ")}`));
          },
        },
        { title: say("只说名字", "Say its name"), shortcut: "shift+enter", run: () => toast(f) },
      ]}
    />
  );
}

tool({ fruit: { view: () => <Fruit /> }, hello: { run: () => toast(greet()) } });
