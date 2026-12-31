// 找标签页的判断：tmux、WezTerm、kitty 各给一段编的回答。
import Foundation

func checkTerminals() {
    let panes = "/dev/ttys001\t%1\twork\t1\t1\n/dev/ttys002\t%2\twork\t1\t0\n/dev/ttys003\t%3\tmy box\t1\t1\n"
    expect("tmux 的一格", Terminals.pane(panes, tty: "/dev/ttys002") == Terminals.Pane(id: "%2", session: "work", shown: false))
    expect("tmux 里没有", Terminals.pane(panes, tty: "/dev/ttys00") == nil)
    let clients = "/dev/ttys010\t10\twork\t100\n/dev/ttys011\t11\twork\t200\n/dev/ttys012\t12\tother\t300\n"
    expect("最近用过的窗口", Terminals.client(clients, session: "work")?.pid == 11)
    expect("没有窗口连着", Terminals.client(clients, session: "my box") == nil)
    expect("WezTerm", Terminals.weztermPane([["pane_id": 4, "tty_name": "/dev/ttys001"], ["pane_id": 5, "tty_name": "/dev/ttys002"]], tty: "/dev/ttys002") == 5)
    expect("WezTerm 没说是哪个", Terminals.weztermPane([["pane_id": 4]], tty: "") == nil)
    expect("kitty", Terminals.kittyWindow([["tabs": [["windows": [["id": 1, "pid": 50], ["id": 2, "pid": 60]]]]]], above: [99, 60, 1]) == 2)
    let wanted = { (data: [String: Any]) in try? Terminals.Wanted(Job(1, ["data": data])) }
    expect("别的电脑上的不连", wanted(["pid": 9, "kitty": "tcp:example.com:1", "tmux": "a"]).map { $0.kitty + $0.tmux } == "")
    expect("这台电脑上的", wanted(["pid": 9, "kitty": "unix:/tmp/k", "tmux": "/tmp/a b"]).map { $0.kitty + $0.tmux } == "unix:/tmp/k/tmp/a b")
    expect("没有编号", wanted([:]) == nil && wanted(["pid": 1]) == nil)
}
