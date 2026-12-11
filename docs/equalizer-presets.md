# 均衡器预设来源

HE-Music 采用 [VideoLAN VLC 3.0.22 的十段均衡器预设表][vlc-presets]中的 Flat、Pop、Dance、Rock、Classical、Club、Soft Rock 和 Full Bass。各频段增益按上游表录入，接近零的浮点残差按 0 dB 处理。这些是播放器提供的音色预设，不是行业统一的音色标准。

- 使用 VLC 可选的 ISO 频段：31.25、62.5、125、250、500、1000、2000、4000、8000、16000 Hz；不复制 VLC 默认频段、固定前级或滤波算法。
- 旧版已保存的频段增益不会被覆盖。若与新版同名预设不符，会显示为「自定义」；重新选择预设才会应用 VLC 的参数。

增益表保留上游署名，许可见 [LGPL-2.1-or-later](../LICENSES/LGPL-2.1-or-later.txt)。

## AutoEq 耳机校准

- 在 [AutoEq](https://autoeq.app/) 选择耳机和「EqualizerAPO ParametricEq」，下载 .txt 文件并在均衡器的「耳机校准」中导入。「Custom Parametric Eq」也导出相同格式，适合需要自选滤波器的情况。支持 AutoEq 使用的 PK、LSC、HSC 以及前级，不执行 Equalizer APO 的其它指令。
- 耳机校准与十段 EQ 互斥；每种模式分别保留参数。导入不会改变均衡器总开关。桌面 mpv 和回退到直连音源时，不应用校准，但保留配置。
- 峰值滤波使用原生 Biquad；低架和高架用 RBJ 双二阶系数保留导出的 Q。播放和曲线使用同一组滤波参数，依照实际采样率忽略奈奎斯特频率及以上的滤波器；未建立 Web Audio 播放图时以 48 kHz 预览。频响图不包含前级、ReplayGain 和限幅。

## Web Audio 实现

- 参考 [WAM Graphic Equalizer][wam-eq] 的原生滤波器串联、参数与绘图分离、对数频率轴设计。不引入 WAM SDK，不复制其七段混合类型。十段统一使用 peaking，便于独立提升或削减每段；频段相隔约一倍频程，选用 Q = √2，低频时约为一倍频程的增益带宽。高频的数字频响会随采样率变化，奈奎斯特频率及以上的频段不会应用增益。
- 曲线使用同配置的原生 BiquadFilterNode 对每段调用 `getFrequencyResponse()`，并把各段响应相加为 dB 总曲线。显示滤波器在参数稳定后的响应，不计前级、ReplayGain 或限制器。滤波器和前级变化用 AudioParam 平滑过渡；仅在响应或绘图依赖变化时更新曲线。
- 信号顺序为手动前级（默认 0 dB）→ 十段 EQ → 频谱 → ReplayGain → 用户音量 → 输出限制器。不存在按预设自动降音量或自动补偿增益。输出限制器保留约 5 ms 前瞻，仅在峰值超限时启用衰减；左右声道联动，采样峰值上限为 −1 dBFS，不是真峰值（dBTP）。不支持 AudioWorklet 时保留播放与频谱，不启用未受保护的 EQ。
- EQ 关闭时只移除频段增益和手动前级，Web Audio 输出峰值保护仍保留。跳播时丢弃限制器缓冲和滤波器历史；切歌释放原图。`audioManager.getGainReduction()` 提供约一秒窗口内的峰值衰减和有声采样中衰减超过 3 dB 的占比，供验证，不用于调整响度。

[vlc-presets]: https://github.com/videolan/vlc/blob/3.0.22/modules/audio_filter/equalizer_presets.h
[wam-eq]: https://github.com/webaudiomodules/wam-examples/tree/master/packages/graphicEqualizer
