import { List, menuBar, openCommand, openLink, openWindow, say, searchText, tool } from "atlas-sdk";
import { keepBar } from "./bar";
import { Board, copyPrice, sourceLine } from "./Board";
import type { Coin } from "./catalog";
import { nameOf } from "./catalog";
import { rateLine, rateTrouble, show } from "./exchange";
import { Glance } from "./Glance";
import { agoText, begin, liveOf, paprikaShown, quoteOf, trouble, watch } from "./market";
import { Disc } from "./parts";
import { changeText } from "./prices";
import { Prefs } from "./Prefs";
import { PAPRIKA_HOME } from "./source";
import { coins } from "./store";

/** 搜索面板收起来时工具不知道，这么久没动过就不再取价。 */
const LEASE = 2 * 60_000;
function Prices() {
  watch({ ms: LEASE, touched: searchText });
  const typed = () => searchText().trim().toLowerCase();
  const shown = () => coins().filter((one) => `${one.symbol} ${one.name} ${nameOf(one, true)}`.toLowerCase().includes(typed()));
  const detail = (coin: Coin) => { const [quote, live] = [quoteOf(coin), liveOf(coin)]; return live ? changeText(live.change) : quote ? say(`${agoText(quote.at)}的价格`, `Price from ${agoText(quote.at)}`) : say("暂无价格", "No current price"); };
  return (
    <List
      items={shown()}
      id={(coin) => coin.id}
      title={(coin) => `${coin.symbol}  ${show(quoteOf(coin)?.price)}`}
      detail={detail}
      icon={(coin) => <Disc symbol={coin.symbol} size={24} />}
      actions={(coin) => [
        { title: say("复制价格", "Copy price"), run: () => copyPrice(coin) },
        { title: say("查看走势和提醒", "Show chart and alerts"), shortcut: "mod+o", run: () => openCommand("board", { id: coin.id }) },
      ]}
      always={[
        { title: say("打开币价窗口", "Open window"), run: () => openCommand("board") },
        ...(paprikaShown() ? [{ title: "Powered by CoinPaprika", run: () => openLink(PAPRIKA_HOME) }] : []),
      ]}
      selectFirst={typed() !== ""}
      placeholder={say("搜索自选", "Search your list")}
      status={trouble()?.text ?? rateTrouble() ?? ([rateLine(), paprikaShown() ? "Powered by CoinPaprika" : ""].filter(Boolean).join(say("，", ". ")) || sourceLine())}
      empty={typed() ? say("自选中没有此币，可在币价窗口中添加", "Not in your list. Add it in the window") : say("还没有自选，可在币价窗口中添加", "Your list is empty. Add coins in the window")}
    />
  );
}

menuBar.panel(() => <Glance />, { width: 340 });
tool({
  board: { window: { title: () => say("币价", "Coin prices"), width: 860, height: 640, minWidth: 660, minHeight: 440, view: (input) => <Board id={input.id} /> } },
  list: { view: () => <Prices /> },
  settings: { window: { title: () => say("币价设置", "Coin prices settings"), width: 580, height: 620, minWidth: 500, minHeight: 420, view: () => <Prefs /> } },
}, () => {
  begin();
  keepBar();
}, undefined, () => openWindow("settings"));
