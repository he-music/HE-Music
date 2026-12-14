package main

import (
	"context"
	"math"
	"strconv"
	"strings"
	"unsafe"
)

type MpvEqualizerBand struct {
	Type      string  `json:"type"`
	Frequency float64 `json:"frequency"`
	Gain      float64 `json:"gain"`
	Q         float64 `json:"q"`
}

func (a *mpvAPI) supportsEqualizer(handle uintptr) bool {
	var node mpvNode
	if a.getProperty(handle, "ffmpeg-version", 6, unsafe.Pointer(&node)) < 0 {
		return false
	}
	defer a.freeNodeContents(&node)
	// 本项目的 FFmpeg 9.1 随包版本开始提供均衡器和限幅滤镜。
	return node.format == 1 && strings.HasPrefix(mpvString((*byte)(node.data)), "9.1")
}

// 均衡器属于播放器实例，切歌不需要重新挂载滤镜。
func (p *MpvPlayback) SetEqualizer(ctx context.Context, lifecycle uint64, bands []MpvEqualizerBand, preampDb float64) error {
	graph, err := mpvEqualizerGraph(bands, preampDb)
	if err != nil {
		return err
	}
	return p.withLifecycle(ctx, lifecycle, func(s *mpvSession) error {
		if !s.snapshot.SupportsEqualizer {
			return mpvFail("engine", "equalizer unavailable")
		}
		return mpvResult("af", s.api.setPropertyString(s.handle, "af", graph))
	})
}

func mpvEqualizerGraph(bands []MpvEqualizerBand, preampDb float64) (string, error) {
	if len(bands) > 32 || !(math.Abs(preampDb) <= 40) {
		return "", mpvFail("engine", "invalid equalizer settings")
	}
	decimal := func(value float64) string { return strconv.FormatFloat(value, 'f', -1, 64) }
	filters := make([]string, 0, len(bands)+2)
	if preampDb != 0 {
		filters = append(filters, "volume="+decimal(preampDb)+"dB")
	}
	for _, band := range bands {
		var filter string
		switch band.Type {
		case "PK":
			filter = "equalizer"
		case "LSC":
			filter = "bass"
		case "HSC":
			filter = "treble"
		default:
			return "", mpvFail("engine", "invalid equalizer band type")
		}
		if !(band.Frequency >= 1 && band.Frequency <= 24000 && math.Abs(band.Gain) <= 30 && band.Q >= 0.05 && band.Q <= 30) {
			return "", mpvFail("engine", "invalid equalizer band values")
		}
		if band.Gain != 0 {
			filters = append(filters, filter+"=f="+decimal(band.Frequency)+":g="+decimal(band.Gain)+":t=q:w="+decimal(band.Q))
		}
	}
	if len(filters) == 0 {
		return "", nil
	}
	filters = append(filters, "alimiter=limit=0.98:level=false:latency=true")
	return "lavfi=[" + strings.Join(filters, ",") + "]", nil
}
