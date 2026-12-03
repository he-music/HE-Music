# HE-Music 沉浸皮肤制作指南

用这份指南为 HE-Music 制作一套可在主题配置中切换的沉浸皮肤。沉浸皮肤装扮主界面与底部播放栏，不替换展开后的播放器皮肤或歌词效果。「冰湖晚霞」可参考静态配色与底图，「潮汐标本」可参考动态场景和播放反馈。 [静态预设](../src/theme/skins/iceLake.ts) · [动态预设](../src/theme/skins/tidalSpecimen.ts)

## 接入一套皮肤

1. 选一个稳定、唯一的小写连字符 ID，例如 `night-aurora`。`none` 表示关闭皮肤。ID 会随设置保存，已发布的 ID 应继续保留。
2. 将场景素材放到 `src/assets/skins/`，例如 `night-aurora.webp`。可以用插画、摄影或独立的分层素材，不限定写实风景。预留安静的文字区域，并在桌面和窄屏保留主体。用清晰度和体积共同决定 WebP 尺寸及压缩程度。
3. 在 `src/theme/skins/` 增加一份 TypeScript 预设。沿用「冰湖晚霞」的 `id`、`labelKey`、`mode`、`cssVariables` 和 `themeOverrides`。`mode` 可选 `dark` 或 `light`。再将预设加入 `immersiveSkins`，设置选项、皮肤 ID 类型和持久化校验会从注册表派生。 [预设范例](../src/theme/skins/iceLake.ts) · [注册表](../src/theme/skins/index.ts) · [持久化校验](../src/platform/rendererSettings.ts)
4. 在 `src/theme/skins/` 增加一份同名 SCSS，把变量定义放在 `:root[data-skin="night-aurora"] body` 下。选择器中的 ID 应与预设一致。主窗口会自动载入这个目录第一层的 `*.scss` 文件。 [样式范例](../src/theme/skins/iceLake.scss) · [主窗口入口](../src/bootstrap/mainWindow.ts)
5. 在中英文语言文件的 `setting.general` 下添加同一个名称键，例如 `theme_skin_night_aurora`。将预设的 `labelKey` 写成完整路径 `setting.general.theme_skin_night_aurora`。启动后，通过右上角 **设置 → 主题配置 → 沉浸皮肤** 选择新皮肤。 [简体中文](../src/i18n/locales/zh-CN.json) · [English](../src/i18n/locales/en.json)

新皮肤的色值、底图、材质和交互高亮集中在自己的 `.ts` 和 `.scss`。主窗口提供一个共用场景，不在顶栏、侧栏、内容区和播放栏各画一份。动态皮肤可以用渐变打底，再叠独立的装饰层。共享界面调整默认覆盖全部沉浸皮肤。 [共享样式](../src/style/immersiveSkin.scss)

在 [皮肤缩略图](../src/components/Modal/Setting/SkinPreview.vue) 的 `skinScenes` 中复用底图或提供静态构图。预览卡片不需要同时运行各套场景的动效。

## 变量怎么填

TypeScript 预设里的 `--skin-primary-rgb`、`--skin-base-rgb` 和 `--skin-panel-rgb` 使用逗号分隔的 RGB 通道，例如 `255, 209, 151`。`--skin-text` 和 `--skin-secondary` 使用完整 CSS 颜色。让 `themeOverrides.common` 从同一组常量取值，例如 `primaryColor` 对应主色，`bodyColor` 对应底色，`cardColor` 和 `modalColor` 对应面板色。Naive UI 的配色字段使用可解析的具体色值，例如由通道拼成的 `rgb(255, 209, 151)`。 [实现参考](../src/theme/skins/iceLake.ts)

制作 SCSS 时，可复制现有皮肤的变量区作为起点，替换下表中和新风景相关的值。保留变量名和格式即可复用组件规则。 [完整变量范例](../src/theme/skins/iceLake.scss)

| 区域 | 变量 | 调整重点 |
| --- | --- | --- |
| 底图与列表 | `--skin-scene`、`--skin-scene-scrim`、`--skin-list-scrim` | `--skin-scene` 填写一层背景，例如 `url("@/assets/skins/night-aurora.webp") 60% center / cover no-repeat`。用一张底图和一层全窗口遮罩保持画面连续，列表可以增加局部遮罩。 |
| 设置、置顶区域与边缘 | `--skin-glass-light`、`--skin-glass-deep`、`--skin-settings-surface`、`--skin-blur`、`--skin-edge`、`--skin-row-edge`、`--skin-edge-tint-rgb` | 前三项用于设置弹窗，模糊用于置顶区域。边缘色用少量风景色，最后一项使用逗号分隔的 RGB 通道。 |
| 卡片与浮层 | `--skin-card-surface`、`--skin-sticky-surface` | 前者用于搜索弹层、歌曲信息、综合搜索实体和评论等卡片。弹层的色层叠在预设的面板底色上。后者用于置顶表头等滚动区域。 |
| 列表对比与反馈 | `--skin-row-scrim-rgb`、`--skin-row-edge-opacity`、`--skin-row-center-opacity`、`--skin-row-hover-opacity`、`--skin-row-playing-edge-opacity`、`--skin-row-playing-center-opacity`、`--skin-hover`、`--skin-selected` | 行遮罩的 RGB 通道用空格分隔，不透明度在 `0` 到 `1` 之间。可单独加深悬停和播放行，避免背景亮处吞掉歌手、专辑与时长。 |
| 播放控件 | `--skin-accent`、`--skin-ink`、`--skin-rail`、`--skin-play-shine`、`--skin-focus` | 渐变集中在播放按钮和已播放进度。检查按钮图标和键盘焦点的辨识度。 |
| 音质标签 | `--skin-chip`、`--skin-master-background`、`--skin-master-text` | `SQ`、`HQ` 等沿用低调的普通标签。`MASTER` 用较深的底色与细边作轻量区分，视觉优先级低于歌名。 |
| 关于页 Markdown | `--skin-markdown-code`、`--skin-markdown-inline-code` | 正文沿用外层卡片底色，代码块、表格交替行和行内代码有各自的层次。 |

保留现有 SCSS 对 `prefers-reduced-transparency` 和 `prefers-contrast` 的处理思路，为新配色提供更实的材质和更清楚的边缘。共享规则已提供减少动态效果时的处理。

## 动态皮肤：分清三层动效

- **环境动效**：没歌、暂停、浏览页面时仍有自己的节奏。不必让画面每处都动，可以让主角、伴游和边缘装饰各走不同路线。除了看主体，也检查画面左右是否失衡、窄屏裁切后有没有留下自己的看点。参考「潮汐标本」的 [分层主景](../src/components/Theme/TidalSpecimenEffects.vue) 与 [展舱装饰](../src/components/Theme/TidalCabinetMotion.vue)。
- **操作反馈**：动作来自控件本身。按下、拖动、反向拖动都要立即响应，不等动画播完。例：底栏的 [粒子拖尾](../src/components/Theme/TidalProgressParticles.vue) 锚定现有 [进度滑块](../src/components/Player/PlayerComponents/PlayerSlider.vue)，粗粒集中在前端，小粒向后方稀疏，只在轨道上方缓慢升起，不盖住轨道、不抢指针事件。
- **跨区域反馈**：切歌时可以让底栏和场景演同一个短动作，例如封面与标本同时翻折。以实际歌曲标识的变化为触发，不监听播放进度、歌词行或整份歌曲对象。快速切歌时取消上一段未完成的特效；不重播环境层的入场。

设计时先把颜色暂时拿掉：如果还能通过剪影、层次和节奏辨认出这套装扮，特效才不只是加亮或换色。让文字所在区域保持安静，不用全屏扫光把主角、陪衬和交互反馈混在一起。

## 动效性能与验证

- **按需加载并停工**：复杂装饰按需加载，未选中的皮肤不挂载装饰层。展开播放器遮住主场景时，背景装饰不运行；窗口隐藏时暂停循环并取消切歌特效，恢复可见后续播循环，不补播后台发生的切歌。粒子等操作反馈只在相关区域可见时运行。
- **限制帧级开销**：优先复用固定数量的粒子与分层素材，只让变换和透明度动起来。不要逐帧新增 DOM 或响应式数据，也不要每帧重绘大面积模糊、阴影或滤镜。使用 SVG 局部变换时，用浏览器性能录制确认是否产生频繁重绘；不要仅凭使用了 `transform` 就认为动画已合成。
- **隔离播放数据**：进度与拖动态留在实际使用它们的滑块；背景层只读播放状态、当前歌曲标识和可见状态。不复制一份进度计算，也不把时钟、歌词或频谱传给布局。
- **验证两个方向**：用同一尺寸和同一页面录制修改前后，分别观察无歌待机、播放、拖动、快速切歌、打开全屏播放器、切到后台和切回。在开发工具的 Performance 面板看 Paint、Raster 和长帧，并用 Vue 更新计数确认进度、歌词、频谱不带动背景重渲染。还要确认播放和切歌的必要反馈没有丢失。没有实测的平台，不写性能提升结论。

## 验收清单

- [ ] 在桌面和窄屏实际打开皮肤。检查同一张底图在顶栏、侧栏、内容区与播放栏之间是否连续。确认歌名、歌手、专辑、时长和音质标签在底图亮处仍清晰。普通文字以至少 `4.5:1` 的对比度为目标，按背景、遮罩与行状态实际叠加后的颜色检查。
- [ ] 检查默认搜索面板、搜索建议和综合搜索的匹配卡片。搜索弹层应盖住下方内容，里面的选项能点击。
- [ ] 检查歌曲详情顶部信息、视频加载层、普通视频评论和沉浸观看评论抽屉。检查「关于」中新版及历史更新日志的正文、链接、表格和代码块。
- [ ] 刷新后仍选中该皮肤。关闭后恢复原来的明暗模式或自定义背景，切回其他预设时也使用对应配色。
- [ ] 对动态预设，确认无歌时环境动效可见，拖动时反馈跟手，隐藏窗口后不继续运行；开启系统「减少动态效果」后仍能看到静态造型和正常进度。跨区域特效不影响展开后的播放器样式。
- [ ] 执行 `pnpm build:web`，确认底图能随生产构建加载。涉及 mygo 前端时执行 `pnpm build:desktop:frontend`，并记录实际验证的平台和场景。

## 可复制的生成提示词

将方括号中的内容替换为这次的新皮肤需求。只给出主题和强调色也可以，其余由实现者沿用这份指南。

```text
阅读 docs/immersive-skin-guide.md 和 src/theme/skins/ 下的冰湖晚霞预设，在 HE-Music 仓库中实现一套可切换的沉浸皮肤。

中文名 [深夜极光]
英文名 [Midnight Aurora]
皮肤 ID [night-aurora]
明暗模式 [dark]
底图构思 [写实雪山和深蓝夜空，青绿色极光位于画面上半部，雪山轮廓在窄屏裁切后仍可辨认]
强调色 [幽绿到青蓝，播放按钮和已播放进度使用渐变，当前歌曲用淡色高亮，MASTER 保持克制]
素材 [生成原创 WebP 底图，或使用我提供的素材路径]
动效 [可选：无操作时的场景变化、底栏操作反馈、切歌时的短暂联动；没有动效则保留静态方案]

按指南新增皮肤 TypeScript 预设、SCSS、底图和中英文名称，并加入皮肤注册表。把配色和材质参数留在皮肤预设中，沿用现有布局、路由和共享组件样式。

按验收清单检查桌面和窄屏效果、搜索弹层、视频评论、关于页 Markdown 和主题切换。最后给出启用入口、变更路径、预览及实际完成的验证。
```
