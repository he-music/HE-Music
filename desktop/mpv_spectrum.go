package main

import (
	"encoding/binary"
	"math"
	"unsafe"
)

const (
	mpvFormatInt64     = 4
	mpvFormatNode      = 6
	mpvFormatMap       = 8
	mpvFormatByteArr   = 9
	mpvSpectrumFFTSize = 512
	mpvSpectrumBands   = mpvSpectrumFFTSize / 2
)

type mpvSpectrumFrame struct {
	bands      []float64
	sampleRate int
}

type mpvByteArray struct {
	data unsafe.Pointer
	size uintptr
}

// mpvPcmTapFrame copies the custom pcm-tap-frame node before mpv frees it.
type mpvPcmTapFrame struct {
	SampleRate int
	Channels   int
	PTS        int64
	Samples    []float32
}

func copyMpvPcmTapFrame(node *mpvNode) (mpvPcmTapFrame, bool) {
	if node == nil || node.format != mpvFormatMap || node.data == nil {
		return mpvPcmTapFrame{}, false
	}
	fields := (*mpvNodeList)(node.data)
	if fields.count < 0 || fields.count > 16 || fields.values == nil || fields.keys == nil {
		return mpvPcmTapFrame{}, false
	}
	var frame mpvPcmTapFrame
	var havePTS bool
	values, keys := unsafe.Slice(fields.values, fields.count), unsafe.Slice(fields.keys, fields.count)
	for i, keyPtr := range keys {
		key := mpvString(keyPtr)
		switch key {
		case "sample_rate", "channels", "pts_ns":
			if values[i].format != mpvFormatInt64 {
				return mpvPcmTapFrame{}, false
			}
			value := *(*int64)(unsafe.Pointer(&values[i].data))
			switch key {
			case "sample_rate":
				frame.SampleRate = int(value)
			case "channels":
				frame.Channels = int(value)
			case "pts_ns":
				frame.PTS = value
				havePTS = true
			}
		case "samples":
			frame.Samples = copyMpvPcmTapSamples(values[i])
			if frame.Samples == nil {
				return mpvPcmTapFrame{}, false
			}
		}
	}
	if !havePTS || !frame.valid() {
		return mpvPcmTapFrame{}, false
	}
	return frame, true
}

func copyMpvPcmTapSamples(node mpvNode) []float32 {
	if node.format != mpvFormatByteArr || node.data == nil {
		return nil
	}
	bytes := *(*mpvByteArray)(node.data)
	if bytes.size == 0 || bytes.size%4 != 0 || bytes.size > 4096*64*4 || bytes.data == nil {
		return nil
	}
	raw := unsafe.Slice((*byte)(bytes.data), bytes.size)
	samples := make([]float32, len(raw)/4)
	for i := range samples {
		samples[i] = math.Float32frombits(binary.LittleEndian.Uint32(raw[i*4:]))
	}
	return samples
}

func (frame mpvPcmTapFrame) valid() bool {
	return frame.SampleRate > 0 && frame.Channels > 0 && len(frame.Samples) >= frame.Channels &&
		len(frame.Samples)%frame.Channels == 0 && len(frame.Samples)/frame.Channels <= 4096
}

func mpvSpectrum(samples []float32, channels int) []float64 {
	const n = mpvSpectrumFFTSize
	if channels <= 0 || len(samples)/channels < n {
		return nil
	}
	// 使用最新的采样帧，与 Web Audio 的 FFT 窗口长度一致。
	samples = samples[len(samples)-n*channels:]
	var re, im [n]float64
	for i := range re {
		for channel := range channels {
			sample := float64(samples[i*channels+channel])
			if !math.IsNaN(sample) && !math.IsInf(sample, 0) {
				re[i] += sample / float64(channels)
			}
		}
		// AnalyserNode 同样对 FFT 输入使用周期 Blackman 窗。
		angle := 2 * math.Pi * float64(i) / n
		re[i] *= 0.42 - 0.5*math.Cos(angle) + 0.08*math.Cos(2*angle)
	}
	mpvFFT(re[:], im[:])
	out := make([]float64, mpvSpectrumBands)
	for i := range out {
		out[i] = math.Hypot(re[i], im[i]) / n
	}
	return out
}

func mpvFFT(re, im []float64) {
	n := len(re)
	for i, j := 1, 0; i < n; i++ {
		bit := n >> 1
		for j&bit != 0 {
			j ^= bit
			bit >>= 1
		}
		j ^= bit
		if i < j {
			re[i], re[j] = re[j], re[i]
		}
	}
	for length := 2; length <= n; length <<= 1 {
		angle := -2 * math.Pi / float64(length)
		wr, wi := math.Cos(angle), math.Sin(angle)
		for start := 0; start < n; start += length {
			cr, ci := 1.0, 0.0
			for i := 0; i < length/2; i++ {
				left, right := start+i, start+i+length/2
				tr := cr*re[right] - ci*im[right]
				ti := cr*im[right] + ci*re[right]
				re[right], im[right] = re[left]-tr, im[left]-ti
				re[left], im[left] = re[left]+tr, im[left]+ti
				cr, ci = cr*wr-ci*wi, cr*wi+ci*wr
			}
		}
	}
}
