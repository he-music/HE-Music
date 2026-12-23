package main

import (
	"math"
	"testing"
)

func TestMpvSpectrumReturnsNormalizedBands(t *testing.T) {
	const n = 256
	samples := make([]float32, n)
	for i := range samples {
		samples[i] = float32(math.Sin(2 * math.Pi * float64(i) / 16))
	}
	bands := mpvSpectrum(samples, 1, mpvSpectrumBands)
	if len(bands) != 256 {
		t.Fatalf("bands = %d, want 256 to match Web Audio frequencyBinCount", len(bands))
	}
	peak := 0.0
	for _, value := range bands {
		if value > peak {
			peak = value
		}
		if value < 0 || value > 1 {
			t.Fatalf("band = %v, want normalized [0, 1]", value)
		}
	}
	if peak != 1 {
		t.Fatalf("peak = %v, want 1", peak)
	}
}

func TestMpvSpectrumUnavailableTapIsIgnored(t *testing.T) {
	if frame, ok := copyMpvPcmTapFrame(nil); ok || frame.Samples != nil {
		t.Fatalf("nil tap frame should be unavailable: %#v, %v", frame, ok)
	}
	if bands := mpvSpectrum(nil, 2, mpvSpectrumBands); bands != nil {
		t.Fatalf("empty samples should not produce bands: %v", bands)
	}
}
