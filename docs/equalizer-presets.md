# 均衡器预设来源

HE-Music 提供平直、低音增强、重低音、人声增强、流行、摇滚、电子、舞曲和古典九个图形 EQ 预设。重低音重点加强 62.5–250 Hz，高频滑块维持 0 dB；其余预设以 macOS Music 1.7.2 的滑块读数为起点，并按 HE-Music 的十段频率调校。这些是音色预设，不是行业标准，也不复刻 Apple 的 DSP 或频响。

- Web Audio 与桌面 mpv 共用这张增益表，沿用 31.25、62.5、125、250、500、1000、2000、4000、8000、16000 Hz 十个中心频率和 Q = √2 的峰值滤波器。预设只修改频段增益，不修改手动前级；两条输出链的限幅实现不同，不保证输出一致。
- 「自定义」始终可见。第一次选中时沿用当前增益和前级，之后切回会恢复上次自定义的增益和前级；单纯切换内置预设不会覆盖它。升级不会覆盖已保存的调音；若原预设已移除，或名称对应的增益与保存值不符，则自动显示为「自定义」。平直仍为十段 0 dB。

历史预设取自 [VideoLAN VLC 3.0.22][vlc-presets]；代码保留其署名，许可见 [LGPL-2.1-or-later](../LICENSES/LGPL-2.1-or-later.txt)。新版增益不来自 VLC。

## AutoEq 耳机校准

- 在 [AutoEq](https://autoeq.app/) 选择耳机和「EqualizerAPO ParametricEq」，下载 .txt 文件并在均衡器的「耳机校准」中导入。「Custom Parametric Eq」也导出相同格式，适合需要自选滤波器的情况。支持 AutoEq 使用的 PK、LSC、HSC 以及前级，不执行 Equalizer APO 的其它指令。
- 耳机校准与十段 EQ 互斥；每种模式分别保留参数。导入不会改变均衡器总开关。Web Audio 和桌面 mpv 均可应用校准；回退到绕过处理图的直连播放时不应用校准，但保留配置。
- 在 Web Audio 中，峰值滤波使用原生 Biquad；低架和高架用 RBJ 双二阶系数保留导出的 Q。播放和曲线使用同一组滤波参数，依照实际采样率忽略奈奎斯特频率及以上的滤波器；采样率未知时以 48 kHz 预览。频响图不包含前级、ReplayGain 和限幅。

## Web Audio 实现

- 参考 [WAM Graphic Equalizer][wam-eq] 的原生滤波器串联、参数与绘图分离、对数频率轴设计。不引入 WAM SDK，不复制其七段混合类型。十段统一使用 peaking，便于独立提升或削减每段；频段相隔约一倍频程，选用 Q = √2，低频时约为一倍频程的增益带宽。高频的数字频响会随采样率变化，奈奎斯特频率及以上的频段不会应用增益。
- 曲线使用同配置的原生 BiquadFilterNode 对每段调用 `getFrequencyResponse()`，并把各段响应相加为 dB 总曲线。显示滤波器在参数稳定后的响应，不计前级、ReplayGain 或限制器。滤波器和前级变化用 AudioParam 平滑过渡；仅在响应或绘图依赖变化时更新曲线。
- 信号顺序为手动前级（默认 0 dB）→ 十段 EQ → 频谱 → ReplayGain → 用户音量 → 输出限制器。不存在按预设自动降音量或自动补偿增益。输出限制器保留约 5 ms 前瞻，仅在峰值超限时启用衰减；左右声道联动，采样峰值上限为 −1 dBFS，不是真峰值（dBTP）。不支持 AudioWorklet 时保留播放与频谱，不启用未受保护的 EQ。
- EQ 关闭时只移除频段增益和手动前级，Web Audio 输出峰值保护仍保留。跳播时丢弃限制器缓冲和滤波器历史；切歌释放原图。`audioManager.getGainReduction()` 提供约一秒窗口内的峰值衰减和有声采样中衰减超过 3 dB 的占比，供验证，不用于调整响度。

[vlc-presets]: https://github.com/videolan/vlc/blob/3.0.22/modules/audio_filter/equalizer_presets.h
[wam-eq]: https://github.com/webaudiomodules/wam-examples/tree/master/packages/graphicEqualizer
