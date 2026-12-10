// SPDX-License-Identifier: LGPL-2.1-or-later
// Copyright (C) 2004 VLC authors and VideoLAN
// Authors: Laurent Aimar <fenrir@via.ecp.fr>
// VLC 3.0.22: https://github.com/videolan/vlc/blob/3.0.22/modules/audio_filter/equalizer_presets.h

// 对应 VLC 的 ISO 频段顺序。只取频段增益，不使用 VLC 的固定前级增益。
export const equalizerPresets = [
  { key: "flat", bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { key: "pop", bands: [-1.6, 4.8, 7.2, 8, 5.6, 0, -2.4, -2.4, -1.6, -1.6] },
  { key: "dance", bands: [9.6, 7.2, 2.4, 0, 0, -5.6, -7.2, -7.2, 0, 0] },
  { key: "rock", bands: [8, 4.8, -5.6, -8, -3.2, 4, 8.8, 11.2, 11.2, 11.2] },
  { key: "classical", bands: [0, 0, 0, 0, 0, 0, -7.2, -7.2, -7.2, -9.6] },
  { key: "club", bands: [0, 0, 8, 5.6, 5.6, 5.6, 3.2, 0, 0, 0] },
  { key: "softrock", bands: [4, 4, 2.4, 0, -4, -5.6, -3.2, 0, 2.4, 8.8] },
  { key: "fullbass", bands: [-8, 9.6, 9.6, 5.6, 1.6, -4, -8, -10.4, -11.2, -11.2] },
] as const;
