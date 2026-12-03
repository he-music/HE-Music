# mygo 桌面入口与原生探针

正常入口为 `main.go`，平台服务位于 `platform.go`。Web 与 mygo 共用
`src/platform` 的 `PlatformAdapter`：系统平台、能力声明、窗口控制、可退订的最大化事件和
HTTP(S) 外链。`mygo.bindings.ts` 由固定版本 CLI 生成并纳入源码；`mygo.config.ts` 的 bindings
路径保持一致。修改服务后执行 `pnpm generate:desktop`，不要手改生成客户端。

mygo 采用系统原生标题栏，托盘初始化成功且应用壳就绪后沿用关闭提示及隐藏/退出偏好；
托盘不可用或壳卸载后原生关闭放行，显式退出绕过提示。
托盘菜单图标复用 Electron 的图片并嵌入程序，按菜单状态选择播放／收藏／模式／锁定图标。macOS／Windows 使用原生模板着色，Linux 使用明暗及禁用图片并随原生主题更新；Linux 面板是否显示图标由桌面环境决定。图标在托盘生命周期内按样式缓存，菜单重建复用句柄。
Electron 宿主、旧 IPC 与专用构建依赖已移除。认证中 mygo 的 `DeviceInfo.app_type` 为 `mygo`，Web 为 `web`；已有 device_id 和 `client_type: "electron_vue"` 保持兼容。历史 Electron 数据导入格式与导出助手继续维护；协议字段不代表加载旧宿主。原生能力通过 Go 服务和生成客户端访问。

点击设置齿轮中的「迷你播放器」直接打开小窗，也可在托盘菜单打开或关闭小窗，无需先显示隐藏的主窗口。小窗支持播放／暂停、切歌，以及登录后的在线歌曲收藏。点击封面可返回主窗口；点击图钉可切换置顶。在「全局设置 → 播放」可开启「打开迷你播放器时最小化主窗口」（默认关闭）。启用后，等小窗显示再最小化主窗口，关闭小窗时恢复由它最小化且未隐藏的主窗口。关闭小窗不影响播放。

mygo OAuth 使用后端轮询模式：`POST /v1/auth/session` 不传 `redirect_uri`，打开返回的授权 URL 后，按 `check_interval` 查询 `GET /v1/auth/status`；`pending` 继续等待，`success` 时仅调用一次 `GET /v1/auth/result` 领取结果，`failed`／`expired` 停止。每次尝试独立持有 state、过期时间和取消信号；关闭、重试或卸载会取消定时器和请求，迟到响应不能登录。兼容后端 protobuf JSON 中以字符串编码的绝对过期时间。Web 保留 `redirect_uri` 回跳流程。

授权期间显示等待动画与“取消授权”，暂停密码／扫码登录并阻止重复发起。取消后恢复原登录方式；失败或过期时恢复选项，成功时完成登录并关闭弹窗。

mygo 的本机 OAuth 回调服务、事件、绑定及专用探针已移除；登录不监听本机端口。HTTP 播放控制、媒体网关等其他本机服务独立保留。

## macOS 应用图标

macOS 沿用 main 分支 Electron 包使用的 `public/icons/icon.icns`，其中的透明留白保证图标与系统应用的视觉尺寸一致。其普通文件副本 `resources/darwin/HE-Music.icns` 仅进入 macOS 包，通过 `macos.infoPlist.CFBundleIconFile` 引用；更新源 ICNS 时同步复制该文件。Windows／Linux 继续使用全局 PNG。固定 SDK 的 `macos.icon` 只接受资产目录，不用于引用 ICNS。

## 固定 SDK 与 Windows 透明修正

应用与官方 CLI 通过 Go Modules 获取，版本由 `go.mod` 固定，模块内容由 `go.sum` 校验。原 Windows 透明窗口和细边框修正已合入 mygo 0.9.0；仓库不保留 vendor、本地 SDK 补丁或额外源码摘要。

Windows 11 的歌词面板在显示前显式禁用 DWM 原生圆角和描边，保留窗口缩放及锁定穿透逻辑；Windows 10 沿用 SDK 的窗口策略。实测以 Windows 11 25H2 实体机本地桌面为准，先将鼠标移出歌词验证没有外框，再确认悬停控件、拖动缩放和锁定穿透正常；VMware／远程桌面结果仅作对照。

开发、绑定生成和打包通过 `scripts/mygo.mjs` 准备 libmpv（仅 build/dev）并运行 `go tool mygo`；使用 `GOWORK=off` 与 `-mod=readonly`，避免构建过程修改依赖声明。首次构建需要联网下载 Go 模块，之后复用 Go 模块缓存。`go mod verify` 可检查缓存内容。

升级 mygo 时运行 `go get github.com/egoist/mygo@v<版本>`，同步修改 `package.json` 中的 `mygo-cli`、`mygo-runtime`，执行 `pnpm install`、`go mod tidy`、`pnpm generate:desktop` 和 `pnpm check:ci`，审查依赖及生成绑定差异。新版仍需平台实机验收，尤其是 Windows 桌面歌词的透明、边框、缩放和锁定穿透；WebView2 安装引导继续暂停。

macOS 通过公开的 `Updater.SetSource` 接口优先读取当前进程架构的更新清单；仅当该清单返回 HTTP 404 时，回退到 `update-darwin-universal.json`。网络错误、其他 HTTP 错误或清单解析失败不触发回退。请求保留系统代理、超时和临时错误重试，清单解析、更新包签名校验及安装仍由官方更新器负责；不修改 vendor 或 SDK 源码。

## Linux 正常启动与图形兼容模式

首次启动默认使用正常模式。Linux mygo 应用提供 **设置 → 外观 → 图形兼容模式**：启用后保存到本机用户数据目录，彻底退出应用再启动即可生效；之后直接双击程序或从应用菜单启动会继续沿用。关闭开关并重启可恢复正常模式。页面会显示本次进程正在使用的模式，保存失败时保留原选择。

图形偏好由原生启动流程在加载 GTK／WebKit 之前读取，独立存放在 `PathUserData/linux-graphics.json`，不随可移植业务备份导入其他机器；恢复设置／清除全部数据时会重置。这里只提供手动选择，不自动检测或回退。显示正常时保持关闭，保留通常更低的 CPU 开销。

受影响机器如果在正常模式下出现歌词拖影、黑屏或 EGL／驱动相关显示问题，而软件 GL 模式显示正常，则使用兼容模式。诊断便携包中先从托盘完全退出旧进程，再运行：

```sh
./Start-Diagnostic.sh software-gl
```

从仓库运行诊断脚本时，需要明确提供程序路径，例如已安装的 DEB：

```sh
sh scripts/diagnostics/mygo-linux.sh software-gl /opt/he-music/he-music
```

兼容模式在启动前请求软件 GL 和 Skia CPU 绘制，并使用共享内存传输保留合成；不能使用旧版通过关闭合成实现的 `cpu` 模式。兼容模式可能增加 CPU 占用，影响续航或动画帧率，其效果取决于系统图形栈。

Ubuntu WebKit 2.50.4 的 NVIDIA 屏蔽检查会在选择传输方式前禁用合成，仅设置 `WEBKIT_DISABLE_DMABUF_RENDERER=0` 不足以绕过。兼容模式同时设置 `WEBKIT_FORCE_DMABUF_RENDERER=1` 和 `WEBKIT_DMABUF_RENDERER_FORCE_SHM=1`：允许合成后仅使用共享内存，不导入 GPU DMA 缓冲，也不强制更换当前 GLX 提供者。关闭兼容模式后清除这两项进程参数。

诊断脚本的 `normal`／`software-gl` 会显式覆盖本次启动，并清除或设置对应图形开关；不会更改设置页保存的选择。环境开关仅影响本次程序及其子进程，不改变终端父进程或系统配置。模式之间切换需要从托盘彻底退出已有实例；关闭后从普通应用菜单启动会恢复已保存的选择。

Ubuntu 22／X11／x86-64 的 NVIDIA 实机对照已确认：驱动异常时，普通模式拖影、旧兼容模式正常；重装 NVIDIA 驱动后，旧包与新包的普通模式、旧兼容模式均出现拖影；共享内存合成 v6 的兼容模式已由用户确认正常。因此本次不再把新旧包现象归因于 mygo SDK 升级。该验收仅覆盖 v6 兼容模式，普通模式仍需单独验证。Go 层显式启用歌词合成，两种启动模式都保留这项要求。图形兼容模式不代替 GStreamer 运行依赖，播放卡顿应独立检查。

若新包在兼容模式下仍出现桌面歌词拖影，先用 `scripts/diagnostics/mygo-linux.sh software-gl <程序路径>` 启动，再打开桌面歌词。`Linux WebKitGTK lyrics` 日志记录 mygo／GTK／WebKit 版本、实际显示后端、C 库读取到的六项图形开关及进程兼容模式状态；合成策略未生效时同时记录请求值和实际值。设置页的模式状态和交叉编译通过不能替代目标机器的渲染验收。

如果 C 环境参数正确但合成策略仍读回 `actual=2`，可在同一图形会话的终端运行 `python3 scripts/diagnostics/linux-egl.py`。脚本会在独立子进程中对照原四参数软件 GL、共享内存合成和 Mesa EGL，记录 WebKit 所需 EGL 扩展、GTK GL 上下文、实际加载的 WebKit 库及策略读回，生成 `linux-egl-report.json`；不会修改系统驱动、持久环境或播放器设置。

Linux 桌面歌词锁定通过 GTK 输入区域实现：锁定时歌词主体允许鼠标穿透，鼠标移到解锁按钮时可点击该按钮；解锁后恢复窗口交互。托盘仍提供外部解锁入口。原生输入适配的 X11 图形测试需在隔离显示上显式运行：

```sh
DISPLAY=:97 GDK_BACKEND=x11 HE_MUSIC_GTK_INPUT_TEST=1 CGO_ENABLED=0 \
  go test ./desktop -run '^TestLinuxLyricsInputShapePointerDelivery$' -count=1 -v
```

测试使用 GTK 3、X11 和 XTest 运行库；默认测试不会创建图形窗口。自动输入验证来自 Ubuntu 22 arm64 的 Xvfb；用户已确认其 Ubuntu 22 X11 x86-64 实体机鼠标穿透可用，Wayland 仍需分别验收。

## macOS WKWebView 集成探针

`nativeprobe.go` 只有显式 `-tags=nativeprobe` 构建才替代生产入口，且运行必须设置
`HE_MUSIC_NATIVE_PROBE=1` 和绝对输出目录 `HE_MUSIC_NATIVE_PROBE_OUTPUT`。普通构建完全
排除此文件，没有运行时探针开关或任意 JS 注入接口。

隔离边界修正：固定 SDK 的 `App.SetPath(PathUserData, ...)` 只覆盖 Go 应用路径；Darwin 建窗未配置独立 `WKWebsiteDataStore`。历史记录中的“临时 profile”仅能证明该应用目录及新页面 origin，删除它不能证明清理了 WK 默认数据存储。未检查真实 Storage，也没有证据证明用户数据被读取或泄漏；不得为核对而读取或清空默认存储。

设置文件三轮业务前探针均失败，picker 0/0，文件功能仍未验收。后续一轮 startup-only 私有 WK 诊断完成了配置标记核验，但准备门控和最终 surface 仍失败。document 报告 hidden，自有 RAF 为 0，而 timer、Vue 和 DOM 有推进；准备失败已清理观察器，尚不能确认因果根因。

文件身份策略、新控制器和有限阶段记录已通过静态审查。当前诊断产物的一次新静态 A1 已完成构建、签名及完整输入冻结，并获独立复核通过：前后 1845 项输入范围、2177 个节点无新增、删除或变化，签名前后的程序载荷绑定比较通过。该产物尚未运行，早先输入冻结缺失及两轮 include 校验阻断的失败记录仍保留。

此前一次获批 fresh 实跑确认了应用回调和终止，但 Go 诊断因 deadline 超时，未封存联合 Ready 成功记录或返回诊断 DTO；三个 false 是默认未完成值，不能当作已执行的 surface 检查失败。外层另有 Vite 清理未确认故障，父后置观察到原进程和组已消失，未补发信号或覆盖原失败。新版句柄和诊断解析候选的 38 项纯测试及 A0 复核通过，Swift 身份候选又完成两次静态编译与 30 项纯 fixture 执行并获独立复核；尚未接入实际运行。这两项运行时 P1、WK 根因及设置文件业务验收仍未解决，下一步先准备新的运行方案。详细身份、边界和历史失败见迁移日志。

工具链应使用 Go 1.27.3、Node 24 LTS、pnpm 10.28.1，并确保 Go 的 bin 在子进程 PATH 首位。
本机已验证的命令示例：

```sh
PATH=/Users/wangjian/.govm/go/bin:$PATH GOFLAGS=-tags=nativeprobe \
  HE_MUSIC_NATIVE_PROBE=1 HE_MUSIC_NATIVE_PROBE_OUTPUT=/tmp/hemusic-nativeprobe-packaged \
  mise exec node@24.22.1 -- pnpm run build:desktop:mac

HE_MUSIC_NATIVE_PROBE=1 HE_MUSIC_NATIVE_PROBE_OUTPUT=/tmp/hemusic-nativeprobe-packaged \
  build/mygo/darwin-arm64/HE-Music.app/Contents/MacOS/HE-Music

PATH=/Users/wangjian/.govm/go/bin:$PATH GOFLAGS=-tags=nativeprobe \
  HE_MUSIC_NATIVE_PROBE=1 HE_MUSIC_NATIVE_PROBE_OUTPUT=/tmp/hemusic-nativeprobe-dev \
  mise exec node@24.22.1 -- pnpm run dev:desktop
```

探针在独立 origin 加载共享页面；打包时使用唯一的 mygo host，开发时用临时 loopback
端口反代实际 Vite 开发入口。Go 用户数据目录也是临时目录。基础页面检查返回 Vue 根、布局、字体
和图标资源、设置页路由、错误计数、窗口状态和事件接收/退订布尔值；只截取自己的窗口，
不提取存储、账号或令牌，不填写或提交登录。应用自己打开的登录或用户协议弹窗可能出现在
截图中，这不代表登录通过。
开发模式另执行下述 M4 合成媒体与歌词矩阵，打包模式明确跳过该媒体入口。

总超时 45 秒，页面条件轮询上限 20 秒；结束时关闭自己的窗口、loopback 代理并删除临时
Go 数据目录，开发 CLI 随应用退出清理 Vite。输出为 `result.json` 和成功捕获的
`wkwebview.png`。必须检查本次 JSON 的 `passed: true`，并确认没有 `timedOut` 或
`runFailed`；进程退出码和之前遗留的 PNG 不能单独作为通过证据。Vite 首次依赖预构建可能
触发整页刷新，使正在执行的 Eval 中断；保留失败记录，服务器缓存就绪后再独立运行。

探针会覆盖标准路径的本地构建产物。验收结束后不带 `GOFLAGS` 运行正常
`pnpm run build:desktop:mac` 恢复生产产物，并检查二进制构建参数没有 nativeprobe 标签。
Windows 需要按迁移清单单独实测；macOS 的合成检查不代替 WebView2、真实认证或媒体播放验收。

## OAuth 轮询与登录交互检查

OAuth 的状态轮询、一次性结果领取、等待提示、取消、重试和迟到响应处理由前端测试覆盖：

```sh
pnpm exec vitest run src/platform/auth.test.ts src/platform/oauthFlow.test.ts src/components/Modal/Login/Login.lifecycle.test.ts
```

`nativeprobe_requests.go` 只被动观察应用原有的 providers/platforms 公开请求，记录类别、HTTP 状态、CORS 是否可读和 provider 数量，不记录请求头、令牌、完整 URL 或响应正文。其结果位于页面探针的 `page.publicRequests`，仅辅助诊断，不代替真实 OAuth 登录或全部后端兼容性验收。

普通生产构建排除所有 nativeprobe 探针文件；官方生成客户端所需的 `MYGO_GENERATE` 优先分支保留。探针完成后仍需恢复普通生产包，并分别记录未验证的真实账号授权、Windows 与媒体场景。

## M4 合成媒体与播放器内歌词

`nativeprobe_media.go` 同属 `nativeprobe` 标签，仅开发模式通过 Vite 导入
`src/nativeprobe/media.ts`，复用已挂载的 FullPlayer 和实际 Player/AudioManager 单例。
该 TS 没有生产入口 import，普通 bundle 不包含测试入口。临时 loopback 服务提供 16 秒、
8 kHz 单声道 PCM 静音 WAV 并支持 Range；仅替换合成歌曲地址和歌词输入、封面取色与历史
副作用，finally 还原方法、设置和 store，结束时关闭临时服务。

检查加载、程序调用 play、暂停、seek 和迟到取源后的切歌；普通、AMLL、Monet 的实际文本与
DOM 随时钟、偏移、暂停 seek 和歌词更新，以及半屏歌词布局、纯歌词模式、原生隐藏后的
RAF 和卸载清理。输出 `media-<effect>.png`（纯歌词）、`media-<effect>-half.png` 和 JSON；
必须逐项检查媒体 `passed`、`runtime`/`postCleanupRuntime` 和 `cleanup`，不能凭进程退出或
截图存在判定通过。

这不是用户手势、可闻输出、真实后端歌曲 URL/歌词接口或真实账号验收；歌词输入为合成
普通 LRC，逐字歌词和真实编码格式仍需用户播放。打包 JSON 的 `mediaIntegration.passed=false`
及 `developmentOnlySkipped=true` 表示未测媒体，总 `passed` 仅覆盖该模式实际执行的页面和
回调检查，不能代表打包播放器通过。

AMLL 暂停时保留 core 原有动画循环，弹簧及暂停节流改进按用户安排留待其后续升级。
探针对该效果的暂停零 RAF 检查显式记录 `pausedEffectCleanupSkipped=true` 与
`pausedEffectPolicy=existing-core-animation`；这不等于暂停空转已优化。隐藏与卸载的 RAF
清理，以及页面错误计数仍须通过原有检查。

开发合成探针可在临时窗口安装可清理的输入隔离，只计受信事件类型、固定阶段和数量，
不记录按键、输入值或任意文本，也不代表用户手势验收。截图前仅处理已识别的初始登录/协议
提示，关闭协议提示不表示同意、不写同意记录；晚到的登录提示仅在观察到匿名 401 后，通过
已知取消控件关闭，并记录前后状态。未知弹窗仍使探针失败，modal 与 drawer 遮挡门控保留。
播放队列状态单独保存、归零并还原，隔离监听和被动请求观察均须清理。所有原生运行与构建、
绑定生成和源码写入严格串行；本轮隔离修正仅执行一次原生运行并保留原失败证据。

## 托盘与关闭生命周期

`DesktopLifecycle` 只管理显式绑定的主窗口和所属页面。前端先订阅定向关闭请求、托盘动作，
再调用 `ready`；关闭提示显示并完成 `nextTick` 后立即 `acknowledgeClose`，确认后才
`resolveClose`，不得等待用户选择才 ack。5 秒超时仅针对未确认接收，已显示提示可一直等待。
卸载时先 `teardown` 再退订。`syncConfig` 仅同步关闭偏好和语言，`syncPlayback` 仅同步播放
状态及当前曲目可播放性，不传播放进度或歌词时钟。

独立生命周期探针使用以下命令，不运行原来的媒体矩阵：

```sh
GOFLAGS='-tags=nativeprobe,lifecycleprobe' HE_MUSIC_NATIVE_PROBE=1 \
  HE_MUSIC_NATIVE_PROBE_OUTPUT=<绝对新目录> pnpm run dev:desktop
```

该探针有 45 秒总超时、独立 origin 和临时 Go 数据目录。必须核对本轮 `result.json` 的
`passed`、失败阶段、诊断和要求的文件；不能由退出码推断成功。托盘安装通过实际 Bounds
检查，菜单对象回调由程序调用，不能写成已验证系统托盘鼠标点击或 Dock 鼠标点击。普通包
排除所有探针。本轮不进行 Windows 运行测试，功能迁移完成后统一依清单验证。

## 全局快捷键独立探针

```sh
GOFLAGS='-tags=nativeprobe,shortcutprobe' HE_MUSIC_NATIVE_PROBE=1 \
  HE_MUSIC_NATIVE_PROBE_OUTPUT=<绝对新目录> pnpm run dev:desktop
```

仅在隔离 origin 的临时配置中注册 `Ctrl+Alt+Shift+F19`，验证真实 provider 的注册、本服务
查询、录制暂停/恢复、禁用和退出注销；不读取正常应用的快捷键配置，不注销其他服务的组合。
回调链使用程序发送的定向事件，`nativeKeyPressTested=false`，不得宣称已验证操作系统按键
触发。普通构建排除 probe；运行与构建、绑定生成、源码写入严格串行。Windows 当前完全不测。
