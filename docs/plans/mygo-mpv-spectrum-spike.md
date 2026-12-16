# mpv 频谱：取样与性能可行性验证

## 结论

暂不接入 mpv 频谱。当前发行版 libmpv 没有可直接消费的频带数据；不为此另开一路解码、替换音频输出、读取系统混音或用响度模拟频谱。均衡器与现有 Web 频谱保持不变。

## 验证结果

- macOS arm64 加载了 `resources/darwin-arm64/mpv/libmpv.2.dylib`，二进制 SHA-256 与 `scripts/mpv/bundles.lock.json` 中的 `v0.42.0-4` 一致。测试通过 libmpv Client API 播放生成的 48 kHz PCM WAV，使用 `ao=null`，未经过真实音频设备。
- 正向对照：`@probe:lavfi=[ebur128=metadata=1]` 可以通过 `af-metadata/probe` 读到 `lavfi.r128.*` 响度字段；移除滤镜后，属性不可用。这说明滤镜元数据通道可读，但响度不提供分频能量。
- 加载 `aspectralstats`、`astats`、`asplit`、`ametadata`、`showfreqs`、`ladspa`、`lv2` 均得到 `No such filter`。`afftfilt` 可以加载，播放进度仍前进，但 `af-metadata/probe` 没有返回任何频带数据。
- 固定版本的[构建配方](https://github.com/he-music/mpv-bundles/blob/v0.42.0-4/scripts/mpv/build.py) 对各平台使用同一份 FFmpeg 滤镜白名单。Windows 和 Linux 未实测；本次也未测 CPU、WebView 绘制或真实音频输出，不能据此评价频谱的性能。

## 重新评估的条件

只有找到无需二次解码、不替换输出且不阻塞音频处理的取样方式，再做原型。原生端仅发布最新一帧聚合频带（先试 32 个频带、20 Hz），不传 PCM；暂停或频谱不可见时停止采样、发送和绘制。对比同一音源开关频谱后的原生与 WebView CPU、主线程帧耗时，并检查切歌、跳播和停用是否有迟到帧或声音异常。

若继续改进频谱体验，可以独立处理现有 `src/components/Player/PlayerComponents/PlayerSpectrum.vue` 的绘制开销：当前每帧复制数组、重设 Canvas 尺寸，且 `show` 只改变透明度。优化应单独验证，不以 mpv 接入为前提。
