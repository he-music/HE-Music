// SPDX-License-Identifier: LGPL-2.1-or-later
// Copyright (C) 2004 VLC authors and VideoLAN
// Authors: Laurent Aimar <fenrir@via.ecp.fr>
// 历史预设来源（保留署名）：https://github.com/videolan/vlc/blob/3.0.22/modules/audio_filter/equalizer_presets.h

type EqualizerPreset = {
  readonly key: string;
  readonly bands: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
};

// 按 HE-Music 的 ISO 十段频率排列，以 macOS Music 1.7.2 为起点并调校。
export const equalizerPresets = [
  { key: "flat", bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { key: "fullbass", bands: [5.5, 4.25, 3.5, 2.5, 1.25, 0, 0, 0, 0, 0] },
  { key: "deepBass", bands: [5.5, 7, 7.5, 4, 0.75, 0, 0, 0, 0, 0] },
  { key: "vocal", bands: [-1.5, -3, -3, 1.5, 3.75, 3.75, 3, 1.5, 0, -1.5] },
  { key: "pop", bands: [-1.5, 0, 0, 2, 4, 4, 2, 0, -1, -1.5] },
  { key: "rock", bands: [4, 4.5, 3, 1.5, -0.5, -1, 0.5, 2.5, 3.5, 4.5] },
  { key: "electronic", bands: [4.25, 3.75, 1.25, 0, -2.25, 2.25, 0.75, 1.25, 4, 4.75] },
  { key: "dance", bands: [3.5, 6.5, 5, 0, 2, 3.75, 5.25, 4.5, 3.5, 1.5] },
  { key: "classical", bands: [3.75, 4.25, 3, 2.5, -1.5, -1.5, 0, 2.25, 3.25, 3.75] },
] as const satisfies readonly EqualizerPreset[];
