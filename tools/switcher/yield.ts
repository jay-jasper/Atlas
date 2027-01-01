// 全屏时把换窗口的键让给谁。默认的一份在清单里，这里只有它们的名字：没装的应用，系统说不出叫什么。
export const NAMES: Record<string, string> = {
  "com.microsoft.rdc.macos": "Windows App",
  "com.apple.ScreenSharing": "Screen Sharing",
  "com.apple.RemoteDesktop": "Apple Remote Desktop",
  "com.parallels.desktop.console": "Parallels Desktop",
  "com.vmware.fusion": "VMware Fusion",
  "com.utmapp.UTM": "UTM",
  "org.virtualbox.app.VirtualBoxVM": "VirtualBox",
  "com.omnissa.horizon.client.mac": "Omnissa Horizon",
  "com.vmware.horizon": "VMware Horizon",
  "com.citrix.receiver.icaviewer.mac": "Citrix Viewer",
  "com.teamviewer.TeamViewer": "TeamViewer",
  "com.philandro.anydesk": "AnyDesk",
  "com.carriez.rustdesk": "RustDesk",
  "com.p5sys.jump.mac.viewer.web": "Jump Desktop",
  "com.lemonmojo.RoyalTSX.App": "Royal TSX",
  "com.realvnc.vncviewer": "RealVNC Viewer",
  "com.nomachine.nxplayer": "NoMachine",
  "com.moonlight-stream.Moonlight": "Moonlight",
  "tv.parsec.www": "Parsec",
  "com.youqu.todesk.mac": "ToDesk",
  "com.oray.sunlogin.macclient": "向日葵",
  "mstsc.exe": "Remote Desktop Connection",
  "msrdc.exe": "Windows App",
  "vmconnect.exe": "Hyper-V",
  "vmware.exe": "VMware Workstation",
  "vmware-view.exe": "Omnissa Horizon",
  "virtualboxvm.exe": "VirtualBox",
  "wfica32.exe": "Citrix Workspace",
  "teamviewer.exe": "TeamViewer",
  "anydesk.exe": "AnyDesk",
  "rustdesk.exe": "RustDesk",
  "vncviewer.exe": "VNC Viewer",
  "moonlight.exe": "Moonlight",
  "parsecd.exe": "Parsec",
  "todesk.exe": "ToDesk",
  "sunloginclient.exe": "向日葵",
  "awesun.exe": "向日葵",
};
export interface Chosen { id: string; name: string; icon: string | null }
/** 装了的排前面。认不出名字的（`name` 还是编号）就是没装。 */
export function split(ids: string[], known: Chosen[]): { here: Chosen[]; missing: Chosen[] } {
  const all = ids.map((id) => { const app = known.find((one) => one.id === id); return app && app.name !== id ? { app, here: true } : { app: { id, name: NAMES[id] ?? id, icon: null }, here: false }; });
  return { here: all.filter((one) => one.here).map((one) => one.app), missing: all.filter((one) => !one.here).map((one) => one.app) };
}
