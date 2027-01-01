# 第三方声明

各依赖的许可证见 `app/ext/atlas-native/Cargo.lock`、`app/ai/Cargo.lock`、`app/work/Cargo.lock` 和 `tools/Cargo.lock` 列出的包。

## 读照片日期（`app/work`）

用 [kamadak-exif](https://github.com/kamadak/exif-rs)，Copyright (c) KAMADA Ken'ichi，BSD 2-Clause 许可证；它带的 [mutate_once](https://github.com/kamadak/mutate_once-rs) 是同一个作者、同一种许可证。

## 去噪（`app/work`，Windows）

用 [nnnoiseless](https://github.com/jneem/nnnoiseless)，它是 RNNoise 的 Rust 写法，降噪模型也在它的包里，BSD 3-Clause 许可证：

> Copyright (c) 2020, Joe Neeman
> Copyright (c) 2017, Mozilla
> Copyright (c) 2007-2017, Jean-Marc Valin
> Copyright (c) 2005-2017, Xiph.Org Foundation
> Copyright (c) 2003-2004, Mark Borgerding
>
> Redistribution and use in source and binary forms, with or without
> modification, are permitted provided that the following conditions
> are met:
>
> - Redistributions of source code must retain the above copyright
> notice, this list of conditions and the following disclaimer.
>
> - Redistributions in binary form must reproduce the above copyright
> notice, this list of conditions and the following disclaimer in the
> documentation and/or other materials provided with the distribution.
>
> - Neither the name of the Xiph.Org Foundation nor the names of its
> contributors may be used to endorse or promote products derived from
> this software without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
> ``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
> LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
> A PARTICULAR PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL THE FOUNDATION
> OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
> LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
> DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
> THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
> OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## 主界面

主界面的分页和菜单栏面板参考了 [Puar](https://github.com/ctop007/Puar)（MIT 许可证）的做法，没有用它的代码和图片。

## 键盘音（`tools/keysound`）

录音来自 [kbsim](https://github.com/tplai/kbsim)，Copyright (c) Thomas Lai，MIT 许可证。全文在 `tools/keysound/assets/sounds/LICENSE.md`。

## 切换桌面（`tools/spaces`）

合成程序坞轻扫的事件写法来自 [InstantSpaceSwitcher](https://github.com/jurplel/InstantSpaceSwitcher)，Copyright (c) 2026 jurplel，MIT 许可证：

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## 鼠标（`tools/mouse`）

侧键轻扫的事件写法和应用名单来自 [LinearMouse](https://github.com/linearmouse/linearmouse)，指针速度参考了它的做法。Copyright (c) 2021-2026 LinearMouse，MIT 许可证，全文见“切换桌面”一节。

## 放假和调休（`tools/calendar`）

数据来自 [holiday-cn](https://github.com/NateScarlet/holiday-cn)，Copyright (c) 2019 NateScarlet，MIT 许可证，全文见“切换桌面”一节。

## 汇率

欧洲央行每个工作日公布的参考汇率，界面上写明来源和日期。
