package main

import (
	"math"
	"testing"
)

func TestMpvSpectrumMatchesBlackmanMagnitudeScale(t *testing.T) {
	const n, bin = 512, 16 // 48 kHz 时对应 1.5 kHz。
	for _, gain := range []float64{0.08, 0.008} {
		samples := make([]float32, 2*n)
		for i := range n {
			samples[i+n] = float32(gain * math.Sin(2*math.Pi*bin*float64(i)/n))
		}
		bands := mpvSpectrum(samples, 1)
		if len(bands) != n/2 {
			t.Fatalf("bands = %d, want %d to match Web Audio frequencyBinCount", len(bands), n/2)
		}
		want := gain * 0.42 / 2 // Blackman 窗的相干增益为 0.42，正弦能量分布于正负频率。
		if math.Abs(bands[bin]-want) > 1e-8 {
			t.Fatalf("gain %.3f: bin %d = %.9f, want %.9f", gain, bin, bands[bin], want)
		}
		for i, magnitude := range bands {
			if i != bin && magnitude >= bands[bin] {
				t.Fatalf("bin %d = %.9f, should be below peak bin %d", i, magnitude, bin)
			}
		}
	}
}

func TestMpvSpectrumUnavailableTapIsIgnored(t *testing.T) {
	if frame, ok := copyMpvPcmTapFrame(nil); ok || frame.Samples != nil {
		t.Fatalf("nil tap frame should be unavailable: %#v, %v", frame, ok)
	}
	if bands := mpvSpectrum(nil, 2); bands != nil {
		t.Fatalf("empty samples should not produce bands: %v", bands)
	}
}
