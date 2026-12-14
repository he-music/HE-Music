package main

import (
	"context"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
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

type mpvEqualizerSettings struct {
	bands  []MpvEqualizerBand
	preamp float64
	graph  string
}

type mpvEqualizer struct {
	// installed 是 mpv 在 seek 后会重新读取的 af，bands 和 preamp 是运行中的实际值。
	installed string
	bands     []MpvEqualizerBand
	preamp    float64
	target    mpvEqualizerSettings
	timer     *time.Timer
}

func (a *mpvEqualizer) sameLayout(b mpvEqualizerSettings) bool {
	return slices.EqualFunc(a.bands, b.bands, func(x, y MpvEqualizerBand) bool {
		return x.Type == y.Type && x.Frequency == y.Frequency && x.Q == y.Q
	})
}

// 均衡器属于播放器实例，切歌不需要重新挂载滤镜。
func (p *MpvPlayback) SetEqualizer(ctx context.Context, lifecycle uint64, bands []MpvEqualizerBand, preampDb float64) error {
	graph, err := mpvEqualizerGraph(bands, preampDb)
	if err != nil {
		return err
	}
	next := mpvEqualizerSettings{slices.Clone(bands), preampDb, graph}
	return p.withLifecycle(ctx, lifecycle, func(s *mpvSession) error {
		if !s.snapshot.SupportsEqualizer {
			return mpvFail("engine", "equalizer unavailable")
		}
		eq := s.equalizer
		if eq == nil || graph == "" || !eq.sameLayout(next) || !s.loaded || s.seeking {
			return s.installEqualizerLocked(next)
		}
		// 拖动时只替换目标，不重启计时器，也不清空已有滤镜和限幅器的历史采样。
		eq.target = next
		if eq.timer == nil {
			s.scheduleEqualizerLocked(eq)
		}
		return nil
	})
}

func (s *mpvSession) installEqualizerLocked(next mpvEqualizerSettings) error {
	if err := mpvResult("af", s.api.setPropertyString(s.handle, "af", next.graph)); err != nil {
		return err
	}
	s.clearEqualizerLocked()
	if next.graph != "" {
		s.equalizer = &mpvEqualizer{
			installed: next.graph, bands: slices.Clone(next.bands), preamp: next.preamp, target: next,
		}
	}
	return nil
}

func (s *mpvSession) clearEqualizerLocked() {
	if eq := s.equalizer; eq != nil && eq.timer != nil {
		eq.timer.Stop()
	}
	s.equalizer = nil
}

// seek 和换源会按 af 的初值重新创建 lavfi，原位指令不会自动保留。
func (s *mpvSession) persistEqualizerLocked() error {
	if eq := s.equalizer; eq != nil && (eq.timer != nil || eq.installed != eq.target.graph) {
		return s.installEqualizerLocked(eq.target)
	}
	return nil
}

func (s *mpvSession) scheduleEqualizerLocked(eq *mpvEqualizer) {
	eq.timer = time.AfterFunc(20*time.Millisecond, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.equalizer != eq || s.handle == 0 || s.runContext.Err() != nil {
			return
		}
		eq.timer = nil
		if !s.loaded || s.seeking || s.stepEqualizerLocked(eq) != nil {
			// lavfi 尚未初始化或正被重置时，直接落到最新目标，不能留下半组参数。
			if err := s.installEqualizerLocked(eq.target); err != nil {
				s.failLocked(err)
			}
			return
		}
		if eq.preamp != eq.target.preamp || !slices.Equal(eq.bands, eq.target.bands) {
			s.scheduleEqualizerLocked(eq)
		}
	})
}

func (s *mpvSession) stepEqualizerLocked(eq *mpvEqualizer) error {
	// libmpv 按音频帧消费命令。限制每步变化，避免短时间内发完一整段斜坡。
	step := func(value, target float64) float64 {
		return min(value+0.4, max(value-0.4, target))
	}
	if eq.preamp != eq.target.preamp {
		value := step(eq.preamp, eq.target.preamp)
		if err := s.api.run(s.handle, "af-command", "heeq", "volume", mpvEQDecimal(value)+"dB", "volume@pre"); err != nil {
			return err
		}
		eq.preamp = value
	}
	for i, band := range eq.bands {
		target := eq.target.bands[i].Gain
		if band.Gain == target {
			continue
		}
		value := step(band.Gain, target)
		if err := s.api.run(s.handle, "af-command", "heeq", "gain", mpvEQDecimal(value), mpvEQFilter(i, band.Type)); err != nil {
			return err
		}
		eq.bands[i].Gain = value
	}
	return nil
}

func mpvEQDecimal(value float64) string { return strconv.FormatFloat(value, 'f', -1, 64) }

func mpvEQFilter(index int, kind string) string {
	var name string
	switch kind {
	case "PK":
		name = "equalizer"
	case "LSC":
		name = "bass"
	case "HSC":
		name = "treble"
	default:
		return ""
	}
	return name + "@b" + strconv.Itoa(index)
}

func mpvEqualizerGraph(bands []MpvEqualizerBand, preampDb float64) (string, error) {
	if len(bands) > 32 || !(math.Abs(preampDb) <= 40) {
		return "", mpvFail("engine", "invalid equalizer settings")
	}
	if len(bands) == 0 && preampDb == 0 {
		return "", nil
	}
	filters := make([]string, 0, len(bands)+2)
	filters = append(filters, "volume@pre="+mpvEQDecimal(preampDb)+"dB:precision=double")
	for i, band := range bands {
		filter := mpvEQFilter(i, band.Type)
		if filter == "" {
			return "", mpvFail("engine", "invalid equalizer band type")
		}
		if !(band.Frequency >= 1 && band.Frequency <= 24000 && math.Abs(band.Gain) <= 30 && band.Q >= 0.05 && band.Q <= 30) {
			return "", mpvFail("engine", "invalid equalizer band values")
		}
		// 0 dB 频段仍保留原位控制点；双精度避免在末端限幅之前削波。
		filters = append(filters, filter+"=f="+mpvEQDecimal(band.Frequency)+
			":g="+mpvEQDecimal(band.Gain)+":t=q:w="+mpvEQDecimal(band.Q)+":precision=f64")
	}
	filters = append(filters, "alimiter=limit=0.98:level=false:latency=true")
	return "@heeq:lavfi=[" + strings.Join(filters, ",") + "]", nil
}
