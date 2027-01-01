// 应用市场：左边挑类别，右边看工具；点开一个是它自己的一页。安装前都要经过安装页。
import { Tools } from "atlas-native";
import { computed, Image, type JSX, openUrl, resource, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { CATEGORIES, type CategoryId, shadesOf } from "../categories";
import { checkMarket, during, eachOf, everyOffer, featured, fetchOffer, findOffers, isBusy, listedPicks, marketTime, type Offer, offerIcon, offers, offline, type Order, type Place, reasonOf, sortOffers, systemsOf, updateAll, updates, whyNot } from "../market";
import { shelves } from "../picks";
import { colors, pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { runsWhen } from "../tools";
import { languageName, openInstall, sizeText } from "./Install";
import { PageBar } from "./Main";
import { accent, Choice, edge, Empty, fieldStyle, Group, Keys, Line, Pill, Symbol } from "./parts";
import { permissionName } from "./Permissions";
import { Badge } from "./RowIcon";
import { notify } from "./Toast";

/** 下载好，交给安装页。一批里有没下载成的，别的照样装。 */
async function install(list: Offer[]): Promise<void> {
  const { done, lost } = await eachOf(list.filter((offer) => !isBusy(offer.id) && !whyNot(offer)), (offer) => during(offer.id, () => fetchOffer(offer)));
  if (lost) notify(t("market.failed", { reason: lost }), true);
  if (done.length) await openInstall(done);
}

/** 左边选的哪一项。离开这页再回来还在。 */
type Shelf = "discover" | "mine" | "updates" | CategoryId;
const shelf = signal<Shelf>("discover");
const SYMBOLS: Record<Shelf, string> = {
  discover: "sparkle.magnifyingglass", mine: "checkmark.circle", updates: "arrow.down.circle",
  launcher: "square.grid.2x2", capture: "camera.viewfinder", recording: "record.circle", "clipboard-text": "doc.on.clipboard", monitor: "chart.xyaxis.line", desktop: "macwindow.on.rectangle",
  input: "keyboard", files: "folder", system: "switch.2", audio: "speaker.wave.2", speech: "waveform", ai: "sparkles", productivity: "checklist", color: "eyedropper",
  developer: "chevron.left.forwardslash.chevron.right", automation: "bolt",
};
const isKind = (id: Shelf): id is CategoryId => id in CATEGORIES;
const nameOf = (id: Shelf) => (isKind(id) ? t(`category.${id}`) : t(`store.${id}`));
/** 每类先摆几个。 */
const FEW = 4;

interface Goes {
  /** 看一个工具自己的页。 */
  look: (offer: string) => void;
  /** 去装着的那个的设置。 */
  open: (tool: string) => void;
}

export function Store(props: Goes & { offer?: string }) {
  const c = pageColors;
  const text = signal("");
  const order = signal<Order>("official");
  const searching = () => text().trim() !== "";
  const kinds = () => (Object.keys(CATEGORIES) as CategoryId[]).filter((id) => offers().some((offer) => offer.category === id));
  const mine = () => sortOffers(offers().filter((offer) => offer.installed), order());
  /** 更新完了，“可更新”就没了。 */
  const at = (): Shelf => (shelf() === "updates" && !updates().length ? "mine" : shelf());
  const found = computed(() => {
    const id = at();
    if (searching()) return findOffers(text(), "all", order());
    return id === "mine" ? mine() : id === "updates" ? updates() : findOffers("", isKind(id) ? id : "all", order());
  });
  const missing = () => found().filter((offer) => !offer.installed && !offer.lacks);
  const tally = (id: Shelf) => (id === "mine" ? mine().length : id === "updates" ? updates().length : offers().filter((offer) => offer.category === id).length);
  const opened = () => everyOffer().find((offer) => offer.id === props.offer);
  const choose = (id: Shelf) => { text.set(""); shelf.set(id); };
  return (
    <>
      <PageBar title={t("main.store")} note={offline() && marketTime() ? t("market.stale", { date: new Date(marketTime()).toLocaleDateString() }) : t("home.count", { count: offers().length })}>
        <If when={!opened()}>
          <If when={searching() || at() !== "discover"}>
            <Choice
              colors={c()}
              label={t("market.order")}
              value={order()}
              options={[{ value: "official", title: t("market.byOfficial") }, { value: "added", title: t("market.byAdded") }, { value: "published", title: t("market.byPublished") }, { value: "size", title: t("market.bySize") }]}
              onChange={(next) => order.set(next as Order)}
            />
          </If>
          <Input
            autoCorrect={false}
            accessibilityLabel={t("market.hint")}
            placeholder={t("market.hint")}
            value={text()}
            onChange={({ value }) => text.set(value)}
            style={{ ...fieldStyle(c()), width: 220, height: 30, borderRadius: 9, paddingHorizontal: 10, borderWidth: 0, placeholderColor: c().sub }}
          />
        </If>
      </PageBar>
      <Each of={opened() ? [opened()!.id] : []} key={(id) => id}>
        {(id) => <If when={everyOffer().find((offer) => offer.id === id())}>{(offer) => <Page offer={offer()} look={props.look} open={props.open} />}</If>}
      </Each>
      {/* 看详情时只是藏起来，回来还在原来的位置 */}
      <View style={{ flex: 1, flexDirection: "row", display: opened() ? "none" : "flex" }}>
        <Scroll style={{ width: 172, flexGrow: 0 }}>
          <View role="radiogroup" accessibilityLabel={t("market.category")} style={{ paddingLeft: 14, paddingBottom: 20, gap: 1 }}>
            <Each of={["discover", "mine", ...(updates().length ? ["updates" as const] : []), ...kinds()] as Shelf[]} key={(id) => id}>
              {(id) => (
                <>
                  <If when={id() === kinds()[0]}><Text role="header" style={{ marginTop: 14, marginBottom: 4, paddingHorizontal: 10, fontSize: 11, fontWeight: 600, color: c().sub }}>{t("market.category")}</Text></If>
                  <Side id={id()} on={!searching() && at() === id()} count={id() === "discover" ? undefined : tally(id())} press={() => choose(id())} />
                </>
              )}
            </Each>
          </View>
        </Scroll>
        <Each of={[searching() ? "search" : at()]} key={(id) => id}>
          {(id) => (
            <Scroll style={{ flex: 1 }}>
              <View style={{ paddingLeft: 24, paddingRight: 28, paddingTop: 4, paddingBottom: 32, gap: 24 }}>
                <If when={offers().length} else={
                  <Empty colors={c()} symbol="wifi.slash" title={t("market.never")} note={t("store.neverNote")}>
                    <Pill colors={c()} strong title={t("market.retry")} onPress={() => void checkMarket()} />
                  </Empty>
                }>
                  <If when={id() === "discover"} else={
                    <View style={{ gap: 10 }}>
                      <Head title={id() === "search" ? t("store.search") : nameOf(id() as Shelf)} note={found().length ? t("store.total", { count: found().length, size: sizeText(found().reduce((sum, offer) => sum + offer.size, 0)) }) : ""}>
                        <If when={id() === "updates" && updates().some((offer) => !offer.extra.length)}>
                          <Pill colors={c()} strong title={t("market.updateAll")} onPress={() => void updateAll().catch((error) => notify(reasonOf(error), true))} />
                        </If>
                        <If when={isKind(id() as Shelf) && missing().length > 1}>
                          <Pill colors={c()} title={t("store.installAll")} label={`${t("store.installAll")}，${t("store.missing", { count: missing().length, category: nameOf(id() as Shelf) })}`} onPress={() => void install(missing())} />
                        </If>
                      </Head>
                      <If when={found().length} else={
                        <Empty colors={c()} symbol={id() === "mine" ? "shippingbox" : "magnifyingglass"} title={t(id() === "mine" ? "store.noMine" : "market.empty")} note={t(id() === "mine" ? "store.noMineNote" : "store.emptyNote")} />
                      }>
                        <Rows list={found()} look={props.look} open={props.open} />
                      </If>
                    </View>
                  }>
                    <Discover kinds={kinds()} choose={choose} look={props.look} open={props.open} />
                  </If>
                </If>
              </View>
            </Scroll>
          )}
        </Each>
      </View>
    </>
  );
}

/** 左边的一项。 */
function Side(props: { id: Shelf; on: boolean; count?: number; press: () => void }) {
  const c = pageColors;
  return (
    <View
      role="radio"
      accessibilityLabel={nameOf(props.id)}
      accessibilityState={{ checked: props.on }}
      onPress={props.press}
      hoverStyle={props.on ? undefined : { backgroundColor: alpha(c().text, 0.05) }}
      style={{ minHeight: 30, paddingVertical: 5, paddingHorizontal: 10, gap: 9, borderRadius: 8, flexDirection: "row", alignItems: "center", backgroundColor: props.on ? c().selected : "transparent" }}
    >
      <View style={{ width: 16, alignItems: "center" }}><Symbol name={SYMBOLS[props.id]} size={12} color={isKind(props.id) ? c().sub : accent()} /></View>
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 2, fontWeight: props.on ? 600 : 400, color: c().text }}>{nameOf(props.id)}</Text>
      <If when={props.count !== undefined}><Text style={{ fontSize: 11, color: c().sub }}>{String(props.count)}</Text></If>
    </View>
  );
}

function Head(props: { title: string; note?: string; children?: JSX.Element }) {
  return (
    <View style={{ minHeight: 28, gap: 12, flexDirection: "row", alignItems: "center" }}>
      <Text role="header" style={{ fontSize: 17, fontWeight: 700, color: pageColors().text }}>{props.title}</Text>
      <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: pageColors().sub }}>{props.note ?? ""}</Text>
      {props.children}
    </View>
  );
}

const Rows = (props: Goes & { list: Offer[] }) => (
  <View style={{ marginHorizontal: -10, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", columnGap: 16, rowGap: 2 }}>
    <Each of={props.list} key={(offer) => offer.id}>{(offer) => <OfferRow offer={offer()} look={props.look} open={props.open} />}</Each>
  </View>
);

/** 发现：今天推荐一个，常用的，搭好的几组，新上架的，再按类别每类几个。 */
function Discover(props: Goes & { kinds: CategoryId[]; choose: (id: Shelf) => void }) {
  const today = Date.now();
  const pick = () => featured(offers(), today);
  const sets = computed(() => shelves(listedPicks(), offers()));
  const fresh = () => sortOffers(offers().filter((offer) => offer.added > today - 30 * 86_400_000), "added").slice(0, FEW);
  /** 没装的在前面。 */
  const few = (id: CategoryId) => findOffers("", id, "official").sort((a, b) => Number(a.installed) - Number(b.installed)).slice(0, FEW);
  return (
    <>
      <If when={pick()}>{(offer) => <Pick offer={offer()} look={props.look} open={props.open} />}</If>
      <If when={sets()[0]}>
        {(set) => (
          <View style={{ gap: 12 }}>
            <Head title={set().title} note={set().note}><SetGet offers={set().offers} name={set().title} /></Head>
            <View style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", columnGap: 12, rowGap: 12 }}>
              <Each of={set().offers} key={(offer) => offer.id}>{(offer) => <Everyday offer={offer()} look={props.look} open={props.open} />}</Each>
            </View>
          </View>
        )}
      </If>
      <If when={sets().length > 1}>
        <View style={{ gap: 12 }}>
          <Head title={t("store.sets")} />
          <View style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", columnGap: 12, rowGap: 12 }}>
            <Each of={sets().slice(1)} key={(set) => set.title}>{(set) => <Together set={set()} look={props.look} />}</Each>
          </View>
        </View>
      </If>
      <If when={fresh().length}>
        <View style={{ gap: 8 }}><Head title={t("store.fresh")} /><Rows list={fresh()} look={props.look} open={props.open} /></View>
      </If>
      <Each of={props.kinds} key={(id) => id}>
        {(id) => {
          const all = () => offers().filter((offer) => offer.category === id()).length;
          return (
            <View style={{ gap: 8 }}>
              <Head title={nameOf(id())}>
                <If when={all() > FEW}>
                  <View role="button" accessibilityLabel={`${nameOf(id())}，${t("store.all", { count: all() })}`} onPress={() => props.choose(id())} hoverStyle={{ opacity: 0.7 }} style={{ height: 28, justifyContent: "center" }}>
                    <Text style={{ fontSize: 13, fontWeight: 500, color: accent() }}>{t("store.all", { count: all() })}</Text>
                  </View>
                </If>
              </Head>
              <Rows list={few(id())} look={props.look} open={props.open} />
            </View>
          );
        }}
      </Each>
    </>
  );
}

/** 一组里还没装的，一次全装。 */
function SetGet(props: { offers: Offer[]; name: string }) {
  const left = () => props.offers.filter((offer) => !offer.installed);
  const size = () => sizeText(left().reduce((sum, offer) => sum + offer.size, 0));
  return (
    <If when={left().length} else={<Text style={{ fontSize: 12, color: pageColors().sub }}>{t("store.setDone")}</Text>}>
      <Pill
        colors={pageColors()}
        disabled={left().some((offer) => isBusy(offer.id))}
        title={t("store.setInstall", { count: left().length, size: size() })}
        label={`${props.name}，${t("store.setInstall", { count: left().length, size: size() })}`}
        onPress={() => void install(left())}
      />
    </If>
  );
}

/** 常用的一个：图标大一点，一眼认出来。 */
function Everyday(props: Goes & { offer: Offer }) {
  const c = pageColors;
  return (
    <View role="group" accessibilityLabel={props.offer.name} style={{ height: 196, borderRadius: 16, backgroundColor: c().water, boxShadow: edge() }}>
      <View role="button" accessibilityLabel={`${t("store.more")}，${props.offer.name}`} onPress={() => props.look(props.offer.id)} hoverStyle={{ opacity: 0.8 }} style={{ flex: 1, paddingHorizontal: 14, paddingTop: 16, gap: 10 }}>
        <Badge size={52} color={props.offer} />
        <View style={{ gap: 3 }}>
          <Text style={{ fontSize: 14, fontWeight: 600, numberOfLines: 1, color: c().text }}>{props.offer.name}</Text>
          <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 3, color: c().sub }}>{props.offer.summary}</Text>
        </View>
      </View>
      <View style={{ paddingHorizontal: 14, paddingBottom: 12, flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 11, fontVariant: ["tabular-nums"], color: c().sub }}>{props.offer.size ? sizeText(props.offer.size) : ""}</Text>
        <Get offer={props.offer} open={props.open} />
      </View>
    </View>
  );
}

/** 为一件事搭好的一组。 */
function Together(props: { set: ReturnType<typeof shelves>[number]; look: (offer: string) => void }) {
  const c = pageColors;
  return (
    <View role="group" accessibilityLabel={props.set.title} style={{ padding: 16, gap: 14, borderRadius: 16, backgroundColor: c().water, boxShadow: edge() }}>
      <View style={{ gap: 10, flexDirection: "row", alignItems: "flex-start" }}>
        <View style={{ width: 20, height: 20, alignItems: "center", justifyContent: "center" }}><Symbol name={props.set.symbol || "square.stack"} size={15} color={accent()} /></View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text role="header" style={{ fontSize: 14, fontWeight: 600, color: c().text }}>{props.set.title}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: c().sub }}>{props.set.note}</Text>
        </View>
      </View>
      <View style={{ gap: 4, flexDirection: "row" }}>
        <Each of={props.set.offers} key={(offer) => offer.id}>
          {(offer) => (
            <View role="button" accessibilityLabel={offer().installed ? `${offer().name}，${t("store.has")}` : offer().name} onPress={() => props.look(offer().id)} hoverStyle={{ backgroundColor: c().selected }} style={{ flex: 1, minWidth: 0, paddingVertical: 7, gap: 6, borderRadius: 10, alignItems: "center" }}>
              <Badge size={36} color={offer()} />
              <Text style={{ fontSize: 11, numberOfLines: 1, color: c().sub }}>{offer().name}</Text>
            </View>
          )}
        </Each>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}><SetGet offers={props.set.offers} name={props.set.title} /></View>
    </View>
  );
}

/** 今天推荐的：铺这个工具自己的颜色，右边是装好以后在搜索框里的样子。 */
function Pick(props: Goes & { offer: Offer }) {
  const [light, deep] = [() => shadesOf(props.offer)[0], () => shadesOf(props.offer)[1]];
  return (
    <View role="group" accessibilityLabel={`${t("store.today")}，${props.offer.name}`} style={{ height: 212, borderRadius: 20, overflow: "hidden", flexDirection: "row", backgroundColor: deep(), backgroundImage: `linear-gradient(110deg, ${deep()} 45%, ${light()})` }}>
      <View style={{ flex: 1, paddingLeft: 24, paddingRight: 16, justifyContent: "center", gap: 6 }}>
        <Text style={{ fontSize: 12, fontWeight: 600, color: "#FFFFFF" }}>{t("store.today")}</Text>
        <Text role="header" style={{ fontSize: 24, fontWeight: 700, numberOfLines: 1, color: "#FFFFFF" }}>{props.offer.name}</Text>
        <Text style={{ fontSize: 13, lineHeight: 19, numberOfLines: 3, color: "#FFFFFF" }}>{props.offer.summary}</Text>
        <View style={{ marginTop: 10, gap: 8, flexDirection: "row" }}>
          <Plain title={t(isBusy(props.offer.id) ? "market.loading" : "store.install")} label={`${t("store.install")}，${props.offer.name}`} ink={deep()} press={() => void install([props.offer])} />
          <Plain title={t("store.more")} label={`${t("store.more")}，${props.offer.name}`} press={() => props.look(props.offer.id)} />
          <If when={props.offer.size}><Text style={{ marginLeft: 4, alignSelf: "center", fontSize: 12, color: "#FFFFFF" }}>{sizeText(props.offer.size)}</Text></If>
        </View>
      </View>
      <View accessible={false} style={{ width: "46%", justifyContent: "center", paddingRight: 24, pointerEvents: "none" }}><Finds offer={props.offer} rows={3} /></View>
    </View>
  );
}
/** 放在彩色底上的按钮：有 `ink` 的是实心白。 */
const Plain = (props: { title: string; label: string; ink?: string; press: () => void }) => (
  <View role="button" accessibilityLabel={props.label} onPress={props.press} hoverStyle={{ opacity: 0.86 }} activeStyle={{ opacity: 0.65 }} style={{ height: 30, paddingHorizontal: 18, borderRadius: 15, justifyContent: "center", backgroundColor: props.ink ? "#FFFFFF" : "rgba(0, 0, 0, 0.22)" }}>
    <Text style={{ fontSize: 13, fontWeight: 600, color: props.ink ?? "#FFFFFF" }}>{props.title}</Text>
  </View>
);

/** 一小块搜索面板：打它的名字，出来这几条命令。 */
function Finds(props: { offer: Offer; rows: number }) {
  const c = colors;
  const all = () => props.offer.actions ?? [];
  return (
    <View style={{ borderRadius: 14, overflow: "hidden", padding: 8, gap: 2, backgroundColor: c().panel, boxShadow: `0 0 0 1px ${alpha(c().text, 0.08)}, 0 10px 28px rgba(0, 0, 0, 0.16)` }}>
      <View style={{ height: 32, paddingHorizontal: 8, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <Symbol name="magnifyingglass" size={12} color={c().sub} />
        <Text style={{ flex: 1, fontSize: 14, numberOfLines: 1, color: c().text }}>{props.offer.name}</Text>
      </View>
      <Each of={all().slice(0, props.rows)} key="index">
        {(one) => (
          <View style={{ height: 34, paddingHorizontal: 8, gap: 10, flexDirection: "row", alignItems: "center" }}>
            <Badge size={22} color={props.offer} icon={one().icon ?? offerIcon(props.offer)} />
            <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: c().text }}>{one().title}</Text>
            <If when={one().keys}>{(keys) => <Keys keys={keys()} colors={c()} />}</If>
          </View>
        )}
      </Each>
      <If when={all().length > props.rows}>
        <Text style={{ paddingHorizontal: 8, paddingVertical: 6, fontSize: 12, color: c().sub }}>{t("store.others", { count: all().length - props.rows })}</Text>
      </If>
    </View>
  );
}

/** 装、更新、去设置，看现在是哪种情况。 */
function Get(props: { offer: Offer; open: (tool: string) => void; strong?: boolean }) {
  const says = () => t(props.offer.update ? "market.update" : props.offer.installed ? "store.manage" : "store.install");
  return (
    <If when={!whyNot(props.offer)} else={<Text style={{ maxWidth: props.strong ? 180 : 96, fontSize: props.strong ? 13 : 12, textAlign: "center", color: pageColors().sub }}>{whyNot(props.offer)}</Text>}>
    <Pill
      colors={pageColors()}
      strong={props.offer.update || (props.strong === true && !props.offer.installed)}
      disabled={isBusy(props.offer.id)}
      title={isBusy(props.offer.id) ? t("market.loading") : says()}
      label={`${says()}，${props.offer.name}`}
      onPress={() => (!props.offer.installed || props.offer.update ? void install([props.offer]) : props.open(props.offer.id))}
    />
    </If>
  );
}

/** 装以前想知道的几样：能做几件事，要几项权限，联不联网，一直开着吗。 */
function factsOf(offer: Offer): { symbol: string; text: string }[] {
  const wants = offer.permissions;
  return [
    ...(offer.update ? [{ symbol: "arrow.up.circle", text: t("market.newVersion", { version: offer.version }) }] : []),
    ...(offer.actions?.length ? [{ symbol: "command", text: t("store.commands", { count: offer.actions.length }) }] : []),
    ...(wants ? [{ symbol: "hand.raised", text: wants.length ? t("store.permissions", { count: wants.length }) : t("store.noPermissions") }] : []),
    ...(wants?.some((one) => one.name.startsWith("network")) ? [{ symbol: "globe", text: t("store.online") }] : []),
    ...(runsWhen(offer) === "never" ? [] : [{ symbol: "clock", text: t(`store.${runsWhen(offer)}`) }]),
  ];
}

/** 一行一个工具。点名字看它自己的页，右边直接装。 */
export function OfferRow(props: Goes & { offer: Offer }) {
  const c = pageColors;
  return (
    <View role="group" accessibilityLabel={props.offer.name} hoverStyle={{ backgroundColor: c().water }} style={{ minHeight: 72, paddingRight: 10, borderRadius: 14, flexDirection: "row", alignItems: "center" }}>
      <View role="button" accessibilityLabel={`${t("store.more")}，${props.offer.name}`} onPress={() => props.look(props.offer.id)} style={{ flex: 1, paddingLeft: 10, paddingVertical: 10, gap: 12, flexDirection: "row", alignItems: "center" }}>
        <Badge size={44} color={props.offer} />
        <View style={{ flex: 1, paddingRight: 14, gap: 2 }}>
          <Text style={{ fontSize: 14, fontWeight: 600, numberOfLines: 1, color: c().text }}>{props.offer.name}</Text>
          <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 2, color: c().sub }}>{props.offer.summary}</Text>
          <If when={!props.offer.official}><Text style={{ fontSize: 11, numberOfLines: 1, color: c().sub }}>{props.offer.repo}</Text></If>
          <View style={{ marginTop: 4, flexDirection: "row", flexWrap: "wrap", columnGap: 10, rowGap: 3 }}>
            <Each of={factsOf(props.offer)} key={(one) => one.symbol}>
              {(one) => (
                <View style={{ gap: 4, flexDirection: "row", alignItems: "center" }}>
                  <Symbol name={one().symbol} size={9} color={c().sub} />
                  <Text style={{ fontSize: 11, color: c().sub }}>{one().text}</Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </View>
      <View style={{ alignItems: "center", gap: 5 }}>
        <Get offer={props.offer} open={props.open} />
        <If when={props.offer.size}><Text style={{ fontSize: 11, fontVariant: ["tabular-nums"], color: c().sub }}>{sizeText(props.offer.size)}</Text></If>
      </View>
    </View>
  );
}

const PLACES: Record<Place, string> = { window: "macwindow", menuBar: "menubar.rectangle", widget: "square.grid.2x2", results: "text.cursor", sync: "arrow.triangle.2.circlepath" };

/** 命令先列几条，点了全列出来。 */
const SOME = 8;
function Commands(props: { offer: Offer }) {
  const c = pageColors;
  const all = () => props.offer.actions ?? [];
  const open = signal(false);
  return (
    <View style={{ gap: 10 }}>
      <Head title={t("store.does")} note={t("store.commands", { count: all().length })}>
        <If when={all().length > SOME}><Pill colors={c()} title={open() ? t("store.fewer") : t("store.all", { count: all().length })} onPress={() => open.set(!open())} /></If>
      </Head>
      <View style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", columnGap: 16, rowGap: 2 }}>
        <Each of={open() ? all() : all().slice(0, SOME)} key="index">
          {(one) => (
            <View style={{ minHeight: 34, gap: 10, flexDirection: "row", alignItems: "center" }}>
              <Badge size={22} color={props.offer} icon={one().icon} />
              <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: c().text }}>{one().title}</Text>
              <If when={one().keys}>{(keys) => <Keys keys={keys()} colors={c()} />}</If>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

/** 一套样子：拿它自己的颜色画一小块。 */
function Swatch(props: { look: NonNullable<Offer["looks"]>[number] }) {
  const paint = () => props.look.light ?? props.look.dark!;
  return (
    <View accessible accessibilityLabel={props.look.name} style={{ width: 108, gap: 6 }}>
      <View style={{ height: 62, borderRadius: 11, padding: 10, gap: 6, backgroundColor: paint().panel, boxShadow: edge() }}>
        <View style={{ width: 34, height: 6, borderRadius: 3, backgroundColor: paint().text }} />
        <View style={{ height: 14, borderRadius: 5, backgroundColor: paint().selected, justifyContent: "center", paddingHorizontal: 5 }}><View style={{ width: 26, height: 4, borderRadius: 2, backgroundColor: paint().sub }} /></View>
        <View style={{ width: 18, height: 6, borderRadius: 3, backgroundColor: paint().accent }} />
      </View>
      <Text style={{ fontSize: 12, textAlign: "center", numberOfLines: 1, color: pageColors().sub }}>{props.look.name}</Text>
    </View>
  );
}

const Link = (props: { title: string; to: string }) => (
  <View role="link" accessibilityLabel={props.title} onPress={() => void openUrl(props.to)} hoverStyle={{ opacity: 0.7 }} style={{ height: 32, justifyContent: "center" }}>
    <Text style={{ fontSize: 12, fontWeight: 500, color: accent() }}>{props.title}</Text>
  </View>
);
const day = (at: number) => new Date(at).toLocaleDateString();
/** 这一版改了什么，点开看以前的。 */
function Changes(props: { offer: Offer }) {
  const c = pageColors;
  const past = () => (props.offer.history ?? []).filter((one) => one.version !== props.offer.version);
  const open = signal(false);
  return (
    <View style={{ gap: 10 }}>
      <Head title={t("store.changes")} note={`${props.offer.version}，${day(props.offer.published)}`}>
        <If when={past().length}><Pill colors={c()} title={t(open() ? "store.fewer" : "store.past")} onPress={() => open.set(!open())} /></If>
      </Head>
      <Text style={{ maxWidth: 560, fontSize: 13, lineHeight: 20, color: props.offer.notes ? c().text : c().sub }}>{props.offer.notes || t("store.noNotes")}</Text>
      <Each of={open() ? past() : []} key={(one) => one.version}>
        {(one) => (
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 12, fontWeight: 600, color: c().text }}>{`${one().version}，${day(one().published)}`}</Text>
            <Text style={{ maxWidth: 560, fontSize: 12, lineHeight: 18, color: c().sub }}>{one().notes || t("store.noNotes")}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** 一个工具自己的页。 */
function Page(props: Goes & { offer: Offer }) {
  const c = pageColors;
  const shade = () => shadesOf(props.offer)[0];
  const similar = () => findOffers("", props.offer.category, "official").filter((offer) => offer.id !== props.offer.id).sort((a, b) => Number(a.installed) - Number(b.installed)).slice(0, FEW);
  /** 装着的，现在占多少。 */
  const used = resource(() => (props.offer.installed ? props.offer.id : ""), (id) => (id ? Tools.footprint().then((all) => (all as Record<string, { data: number; memory: number }>)[id]).catch(() => undefined) : undefined));
  const facts = () => [
    [t("store.fact.maker"), props.offer.official ? t("card.official") : props.offer.repo],
    [t("store.fact.category"), t(`category.${props.offer.category}`)],
    [t("store.fact.version"), props.offer.version],
    [t("store.fact.size"), props.offer.size ? sizeText(props.offer.size) : ""],
    [t("store.fact.updated"), props.offer.published ? day(props.offer.published) : ""],
    [t("store.fact.added"), props.offer.added ? day(props.offer.added) : ""],
    [t("store.fact.systems"), systemsOf(props.offer)],
    [t("store.fact.languages"), (props.offer.languages ?? []).map(languageName).join(t("install.and"))],
    [t("store.fact.running"), t(`store.${runsWhen(props.offer)}`)],
    [t("store.fact.data"), used() ? sizeText(used()!.data) : ""],
    [t("store.fact.memory"), used()?.memory ? sizeText(used()!.memory) : ""],
  ].filter(([, value]) => value) as [string, string][];
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 28, paddingTop: 12, paddingBottom: 24, gap: 20, flexDirection: "row", alignItems: "center", backgroundImage: `linear-gradient(${alpha(shade(), 0)}, ${alpha(shade(), 0.18)} 50%, ${alpha(shade(), 0)})` }}>
        <Badge size={88} color={props.offer} />
        <View style={{ flex: 1, gap: 5 }}>
          <Text role="header" style={{ fontSize: 26, fontWeight: 700, color: c().text }}>{props.offer.name}</Text>
          <Text style={{ fontSize: 14, lineHeight: 20, color: c().text }}>{props.offer.summary}</Text>
        </View>
        <Get offer={props.offer} open={props.open} strong />
      </View>
      <If when={props.offer.pictures?.length}>
        <Scroll horizontal style={{ marginTop: 12 }}>
          <View style={{ paddingHorizontal: 28, gap: 14, flexDirection: "row" }}>
            <Each of={props.offer.pictures!} key={(src) => src}>
              {(src, i) => <Image src={src()} accessibilityLabel={t("store.picture", { name: props.offer.name, count: i() + 1 })} style={{ width: 440, height: 286, borderRadius: 14, objectFit: "cover", backgroundColor: c().water, boxShadow: edge() }} />}
            </Each>
          </View>
        </Scroll>
      </If>
      <View style={{ paddingHorizontal: 28, paddingTop: 24, paddingBottom: 36, gap: 28 }}>
        <View style={{ gap: 32, flexDirection: "row", alignItems: "flex-start" }}>
          <View style={{ flex: 1, gap: 28 }}>
            <If when={props.offer.about || props.offer.foreign}>
              <View style={{ gap: 10 }}>
                <Head title={t("store.about")} />
                <If when={props.offer.foreign}>{(tag) => <Text style={{ fontSize: 12, color: c().sub }}>{t("store.foreign", { name: languageName(tag()) })}</Text>}</If>
                <Each of={(props.offer.about ?? "").split(/\n\s*\n/).filter(Boolean)} key="index">{(part) => <Text style={{ maxWidth: 560, fontSize: 14, lineHeight: 22, color: c().text }}>{part()}</Text>}</Each>
              </View>
            </If>
            <If when={props.offer.has?.length}>
              <View style={{ gap: 10 }}>
                <Head title={t("store.where")} />
                <View style={{ gap: 12 }}>
                  <Each of={props.offer.has!} key={(one) => one}>
                    {(one) => (
                      <View style={{ gap: 12, flexDirection: "row", alignItems: "flex-start" }}>
                        <View style={{ width: 30, height: 30, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: c().selected }}><Symbol name={PLACES[one()]} size={13} color={accent()} /></View>
                        <View style={{ flex: 1, gap: 1 }}>
                          <Text style={{ fontSize: 13, fontWeight: 500, color: c().text }}>{t(`store.place.${one()}`)}</Text>
                          <Text style={{ fontSize: 12, lineHeight: 17, color: c().sub }}>{t(`store.placeNote.${one()}`)}</Text>
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            </If>
            <If when={props.offer.actions?.length}><Commands offer={props.offer} /></If>
            <If when={props.offer.looks?.length}>
              <View style={{ gap: 10 }}>
                <Head title={t("store.looks")} note={t("store.looksNote")} />
                <View style={{ gap: 14, flexDirection: "row", flexWrap: "wrap" }}><Each of={props.offer.looks!} key={(one) => one.id}>{(one) => <Swatch look={one()} />}</Each></View>
              </View>
            </If>
            <If when={props.offer.published}><Changes offer={props.offer} /></If>
            <If when={props.offer.permissions}>
              {(permissions) => (
                <View style={{ gap: 10 }}>
                  <Head title={t("store.needs")} />
                  <If when={permissions().length} else={<Text style={{ fontSize: 13, color: c().sub }}>{t("store.needsNothing")}</Text>}>
                    <Group colors={c()}>
                      <Each of={permissions()} key={(one) => one.name}>
                        {(one) => (
                          <Line colors={c()} title={permissionName(one().name)} note={one().why}>
                            <Text style={{ fontSize: 12, color: c().sub }}>{t(one().sensitive ? "install.asksLater" : "install.agrees")}</Text>
                          </Line>
                        )}
                      </Each>
                    </Group>
                  </If>
                </View>
              )}
            </If>
          </View>
          <View style={{ width: 272, gap: 24 }}>
            <If when={props.offer.actions?.length}>
              <View style={{ gap: 10 }}>
                <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: c().text }}>{t("store.find")}</Text>
                <Finds offer={props.offer} rows={6} />
              </View>
            </If>
            <View style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 14, backgroundColor: c().water, boxShadow: edge() }}>
              <Each of={facts()} key={([name]) => name}>
                {(fact) => (
                  <View accessible accessibilityLabel={`${fact()[0]}，${fact()[1]}`} style={{ minHeight: 32, paddingVertical: 6, gap: 12, flexDirection: "row", alignItems: "center" }}>
                    <Text style={{ fontSize: 12, color: c().sub }}>{fact()[0]}</Text>
                    <Text style={{ flex: 1, fontSize: 12, textAlign: "right", color: c().text }}>{fact()[1]}</Text>
                  </View>
                )}
              </Each>
              <If when={props.offer.repo}>
                {(repo) => (
                  <View style={{ gap: 18, flexDirection: "row" }}>
                    <Link title={t("store.source")} to={`https://github.com/${repo()}`} />
                    <Link title={t("store.report")} to={`https://github.com/${repo()}/issues`} />
                  </View>
                )}
              </If>
            </View>
          </View>
        </View>
        <If when={similar().length}>
          <View style={{ gap: 8 }}><Head title={t("store.similar")} /><Rows list={similar()} look={props.look} open={props.open} /></View>
        </If>
      </View>
    </Scroll>
  );
}
